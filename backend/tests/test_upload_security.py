"""Real ClamAV + isolated DB: harmless EICAR test marker, never actual malware."""
from io import BytesIO
from uuid import UUID
from zipfile import ZipFile

import pytest
from openpyxl import Workbook
from pypdf import PdfWriter
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.learning_models import Document, DocumentVersion, Question, QuestionVersion
from test_learning import P, login, pdf_bytes, setup_content


def marker():
    # Standard harmless antivirus test string, built only in memory for the test.
    return b'X5O!P%@AP[4\\PZX54(P^)7CC)7}$' + b'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'


def infected_pdf():
    writer = PdfWriter(); writer.add_blank_page(width=400,height=500)
    writer.add_attachment('test-marker.txt',marker())
    output=BytesIO();writer.write(output);return output.getvalue()


def infected_excel():
    output=BytesIO();Workbook().save(output)
    with ZipFile(output,'a') as archive: archive.writestr('test-marker.txt',marker())
    return output.getvalue()


def test_real_clamav_clean_and_test_marker(client):
    from app.malware import scan_upload
    from app.errors import ApiError
    receipt=scan_upload(BytesIO(pdf_bytes()),max_bytes=1024*1024,kind='test_pdf')
    assert receipt.scanner_version.startswith('ClamAV ') and receipt.byte_size>0
    with pytest.raises(ApiError) as error: scan_upload(BytesIO(marker()),max_bytes=1024,kind='test_marker')
    assert error.value.code=='UPLOAD_MALWARE_DETECTED'


@pytest.mark.parametrize('operation',['new','version','replace'])
def test_infected_pdf_cannot_create_version_delete_old_or_reach_rag(client,seeded,database,operation):
    headers,run,_,doc=setup_content(client,seeded)
    from app.config import get_settings
    storage=get_settings().pdf_storage_path
    before_files={p.name:p.read_bytes() for p in storage.iterdir() if p.is_file()}
    before=client.get(f'{P}/courses/{run["course_id"]}/documents').json()
    if operation=='new':
        response=client.post(f'{P}/courses/{run["course_id"]}/documents',headers=headers,data={'code':'BAD','title':'Bad fixture'},files={'file':('fixture.pdf',infected_pdf(),'application/pdf')})
    elif operation=='version':
        response=client.post(f'{P}/documents/{doc["id"]}/versions',headers=headers,files={'file':('fixture.pdf',infected_pdf(),'application/pdf')})
    else:
        response=client.put(f'{P}/documents/{doc["id"]}/file',headers=headers,data={'code':doc['code'],'title':doc['title']},files={'file':('fixture.pdf',infected_pdf(),'application/pdf')})
    assert response.status_code==422,response.text
    assert response.json()['error']['code']=='UPLOAD_MALWARE_DETECTED'
    assert client.get(f'{P}/courses/{run["course_id"]}/documents').json()==before
    assert {p.name:p.read_bytes() for p in storage.iterdir() if p.is_file()}==before_files
    with Session(database) as db:
        assert db.scalar(select(func.count()).select_from(DocumentVersion).where(DocumentVersion.document_id==UUID(doc['id'])))==1
        from app.rag_models import RagPreparation
        assert db.scalar(select(func.count()).select_from(RagPreparation))==0


@pytest.mark.parametrize('confirm',[False,True])
def test_infected_excel_is_blocked_before_preview_or_save(client,seeded,database,confirm):
    headers,run,_,_=setup_content(client,seeded)
    with Session(database) as db: before=db.scalar(select(func.count()).select_from(QuestionVersion))
    response=client.post(f'{P}/courses/{run["course_id"]}/question-import',headers=headers,data={'confirm':str(confirm).lower()},files={'file':('fixture.xlsx',infected_excel())})
    assert response.status_code==422,response.text
    assert response.json()['error']['code']=='UPLOAD_MALWARE_DETECTED'
    with Session(database) as db: assert db.scalar(select(func.count()).select_from(QuestionVersion))==before


def test_scan_failure_keeps_old_pdf_and_cannot_import(client,seeded,database,monkeypatch):
    from app.config import get_settings
    headers,run,_,doc=setup_content(client,seeded)
    before=client.get(f'{P}/courses/{run["course_id"]}/documents').json()
    # Port0 refuses locally; never redirect a real scan to a public service.
    monkeypatch.setattr(get_settings(),'malware_scanner_port',1)
    response=client.put(f'{P}/documents/{doc["id"]}/file',headers=headers,data={'code':doc['code'],'title':doc['title']},files={'file':('clean.pdf',pdf_bytes(),'application/pdf')})
    assert response.status_code==503 and response.json()['error']['code']=='UPLOAD_SCAN_UNAVAILABLE'
    assert client.get(f'{P}/courses/{run["course_id"]}/documents').json()==before
    response=client.post(f'{P}/courses/{run["course_id"]}/question-import',headers=headers,files={'file':('clean.json',b'{"questions":[]}')})
    assert response.status_code==503


def test_upload_acl_and_csrf_precede_scanner(client,seeded,monkeypatch):
    from app import malware
    headers,run,_,doc=setup_content(client,seeded)
    def forbidden(*args,**kwargs): pytest.fail('Unauthorized requests must not consume scanner resources')
    monkeypatch.setattr(malware,'scan_upload',forbidden)
    pdf=f'{P}/courses/{run["course_id"]}/documents'
    excel=f'{P}/courses/{run["course_id"]}/question-import'
    assert client.post(excel,files={'file':('fixture.xlsx',b'bad')}).status_code==403
    student=login(client,seeded,'student')
    assert client.post(pdf,headers=student,data={'code':'NO','title':'No'},files={'file':('fixture.pdf',pdf_bytes())}).status_code==403
    assert client.post(excel,headers=student,files={'file':('fixture.xlsx',b'bad')}).status_code==403
