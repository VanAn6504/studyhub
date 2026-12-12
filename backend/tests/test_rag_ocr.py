"""OCR draft/review API contracts on isolated PostgreSQL, OCR/provider fixtures."""
from sqlalchemy import select
from sqlalchemy.orm import Session
from uuid import UUID

from app import pdf_ocr
from app.rag_models import DocumentChunk
from test_learning import P, login
from test_rag import corpus, workflow_state


def prepared(client, corpus):
    h, _, _, doc, _ = corpus
    version = doc['versions'][0]['id']
    assert client.post(f'{P}/document-versions/{version}/rag/enable', headers=h).status_code == 202
    workflow_state(client, version)
    page = client.get(f'{P}/document-versions/{version}/rag/pages?limit=100').json()['items'][-1]
    return h, doc, version, page


def test_ocr_draft_does_not_modify_sources_until_explicit_review(client, corpus, database, monkeypatch):
    h, _, v, page = prepared(client, corpus)
    text = 'Dữ liệu có nhãn gồm đầu vào kèm đầu ra đã biết. Labeled dataset.'
    monkeypatch.setattr(pdf_ocr, 'page_draft', lambda path, number: dict(
        text=text, status='draft', languages=['vie', 'eng'], engine='tesseract', confidence=92, truncated=False))
    url = f'{P}/document-versions/{v}/rag/pages/{page["pdf_page"]}'
    before = client.get(f'{P}/document-versions/{v}/chunks?pdf_page={page["pdf_page"]}').json()
    draft = client.post(url + '/ocr', headers=h, json={'revision':page['revision']})
    assert draft.status_code == 200, draft.text
    assert draft.json()['text'] == text and draft.json()['document_version_id'] == v
    assert draft.json()['pdf_page'] == page['pdf_page'] and draft.json()['revision'] == page['revision']
    assert client.get(f'{P}/document-versions/{v}/chunks?pdf_page={page["pdf_page"]}').json() == before
    assert client.patch(url, headers=h, json={'revision':page['revision'], 'action':'allow',
        'transcription':text, 'transcription_origin':'ocr'}).status_code == 200
    workflow_state(client, v)
    with Session(database) as db:
        rows=list(db.scalars(select(DocumentChunk).where(DocumentChunk.document_version_id==UUID(v),
            DocumentChunk.pdf_page==page['pdf_page']).order_by(DocumentChunk.chunk_index)))
        new=rows[-1]
        assert new.text==text and new.extraction_method=='manual' and 'ocr_transcription' in new.flags
        assert new.review_status=='reviewed' and new.reviewed_by is not None and not new.auto_eligible
    assert client.post(url+'/ocr',headers=h,json={'revision':page['revision']}).status_code==409


def test_ocr_requires_owner_csrf_valid_page_and_current_source(client, seeded, corpus, database, monkeypatch):
    h, doc, v, page = prepared(client, corpus)
    calls=[]
    monkeypatch.setattr(pdf_ocr, 'page_draft', lambda *args: calls.append(args))
    url=f'{P}/document-versions/{v}/rag/pages/{page["pdf_page"]}/ocr'
    body={'revision':page['revision']}
    assert client.post(url,json=body).status_code==403
    student=login(client,seeded,'student')
    assert client.post(url,headers=student,json=body).status_code==403
    from app.models import User
    from app.security import hash_password
    with Session(database) as db:
        db.add(User(email='ocr-other@example.com',display_name='Other fixture teacher',role='teacher',
                    is_active=True,password_hash=hash_password('fixture-only-ocr-owner')))
        db.commit()
    other=client.post(f'{P}/auth/login',headers=student,
        json={'email':'ocr-other@example.com','password':'fixture-only-ocr-owner'})
    assert other.status_code==200
    assert client.post(url,headers={'Origin':'http://localhost:5173','X-CSRF-Token':other.json()['csrf_token']},json=body).status_code==404
    h=login(client,seeded,'teacher')
    assert client.post(f'{P}/document-versions/{v}/rag/pages/0/ocr',headers=h,json=body).status_code==422
    assert client.post(url,headers=h,json={'revision':'0'*64}).status_code==409
    assert client.post(url,headers=h,json={**body,'storage_key':'foreign.pdf'}).status_code==422
    assert client.patch(f'{P}/documents/{doc["id"]}',headers=h,json={'status':'archived'}).status_code==200
    assert client.post(url,headers=h,json=body).status_code==409
    assert calls==[]


def test_source_revoked_during_ocr_discards_draft(client, corpus, monkeypatch):
    h, doc, v, page = prepared(client, corpus)
    def revoked(path, number):
        assert client.patch(f'{P}/documents/{doc["id"]}',headers=h,json={'status':'archived'}).status_code==200
        return dict(text='Không được trả phiên chép này sau khi thu hồi nguồn.',status='draft')
    monkeypatch.setattr(pdf_ocr,'page_draft',revoked)
    result=client.post(f'{P}/document-versions/{v}/rag/pages/{page["pdf_page"]}/ocr',headers=h,
                       json={'revision':page['revision']})
    assert result.status_code==409 and 'Không được trả phiên chép' not in result.text


def test_page_changed_during_ocr_discards_result(client, corpus, monkeypatch):
    h, _, v, page = prepared(client, corpus)
    url=f'{P}/document-versions/{v}/rag/pages/{page["pdf_page"]}'
    def changed(path, number):
        assert client.patch(url,headers=h,json={'revision':page['revision'],'action':'exclude'}).status_code==200
        return dict(text='Không trả nháp OCR của bản trang trước khi thay đổi.',status='draft')
    monkeypatch.setattr(pdf_ocr,'page_draft',changed)
    result=client.post(url+'/ocr',headers=h,json={'revision':page['revision']})
    assert result.status_code==409 and 'Không trả nháp OCR' not in result.text


def test_engine_failure_keeps_page_and_chunks_unchanged(client, corpus, monkeypatch):
    from app.errors import ApiError
    h, _, v, page = prepared(client, corpus)
    url=f'{P}/document-versions/{v}/chunks?pdf_page={page["pdf_page"]}'
    before=client.get(url).json()
    def unavailable(*args):raise ApiError(503,'OCR_UNAVAILABLE','OCR fixture chưa sẵn sàng.')
    monkeypatch.setattr(pdf_ocr,'page_draft',unavailable)
    result=client.post(f'{P}/document-versions/{v}/rag/pages/{page["pdf_page"]}/ocr',headers=h,
                       json={'revision':page['revision']})
    assert result.status_code==503 and result.json()['error']['code']=='OCR_UNAVAILABLE'
    assert client.get(url).json()==before
