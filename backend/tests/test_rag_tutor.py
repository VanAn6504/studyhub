"""Context and tutor contracts with PostgreSQL/private-PDF/HTTP fixtures, no real Gemini."""
import json
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest

from test_learning import P, login
from test_rag import corpus, provider, student_session


def ask(client, headers, sid, message, **fields):
    return client.post(f'{P}/chat-sessions/{sid}/messages', headers=headers,
                       json={'request_key': str(uuid4()), 'message': message, **fields})


def payload(provider, index=-1):
    return json.loads(provider['calls'][index]['contents'][0]['parts'][0]['text'])


@pytest.mark.parametrize('question', [
    'Cho mình ví dụ dễ hiểu hơn và phân biệt các ý trong ví dụ đó.',
    'Giải thích rõ hơn giúp mình được không?',
])
def test_natural_followup_roundtrip_and_retry_preserve_history(client, seeded, corpus, provider, question):
    _, run, _, _, _ = corpus
    headers, sid = student_session(client, seeded, run)
    first = ask(client, headers, sid, 'Row và Column khác nhau thế nào?')
    assert first.status_code == 201 and first.json()['status'] == 'answered'
    key = str(uuid4())
    response = ask(client, headers, sid, question, request_key=key)
    assert response.status_code == 201 and response.json()['status'] == 'answered'
    context = payload(provider)['CONTEXT']
    assert context['followup'] is True
    assert context['history'][0]['question'] == 'Row và Column khác nhau thế nào?'
    assert context['history'][0]['answer']
    count = len(provider['calls'])
    retry = ask(client, headers, sid, question, request_key=key)
    assert retry.json()['id'] == response.json()['id']
    assert len(provider['calls']) == count


def test_polite_exercise_roundtrip_uses_verified_pdf_context(client, seeded, corpus, provider):
    _, run, topics, document, _ = corpus
    headers, sid = student_session(client, seeded, run)
    response = ask(client, headers, sid, 'Dựa trên tài liệu, hướng dẫn mình chia bố cục bằng Row và Column.',
                   topic_id=topics[0]['id'], document_version_id=document['versions'][0]['id'], pdf_page=3)
    assert response.status_code == 201 and response.json()['status'] == 'answered'
    context = payload(provider)['CONTEXT']
    assert context['task'] == 'exercise' and context['reading']['pdf_page'] == 3
    assert payload(provider)['ANSWER_REQUIREMENTS']['focus'] == 'exercise'


def test_missing_context_clarifies_without_provider_and_retry_is_cached(client, seeded, corpus, provider, monkeypatch):
    from app.config import get_settings
    _, run, _, doc, _ = corpus
    h, sid = student_session(client, seeded, run)
    monkeypatch.setattr(get_settings(), 'chat_provider', 'disabled')
    key = str(uuid4())
    result = ask(client, h, sid, 'Giải thích bài này', request_key=key)
    assert result.status_code == 201 and result.json()['status'] == 'needs_clarification'
    assert result.json()['model_code'] is None and result.json()['citations'] == []
    assert ask(client, h, sid, 'Giải thích bài này', request_key=key).status_code == 200
    assert ask(client, h, sid, 'Giải thích bài này', request_key=key,
               document_version_id=doc['versions'][0]['id'], pdf_page=3).status_code == 409
    assert provider['calls'] == []


@pytest.mark.parametrize('question', ['Giải thích bài này', 'Giải thích nội dung trang này', 'Tóm tắt trang này', 'Cho mình một câu hỏi ôn tập', 'Cho ví dụ dễ hiểu hơn', 'Hướng dẫn giải bài tập này', 'Ví dụ trong trang này nói về điều gì?', 'Đoạn code trong slide này hoạt động thế nào?'])
def test_current_pdf_is_verified_and_anchors_context_inside_four_sources(client, seeded, corpus, provider, question):
    _, run, _, doc, _ = corpus
    h, sid = student_session(client, seeded, run)
    version = doc['versions'][0]['id']
    result = ask(client, h, sid, question, document_version_id=version, pdf_page=3)
    assert result.status_code == 201 and result.json()['status'] == 'answered'
    assert result.json()['citations'][0]['document_version_id'] == version
    assert result.json()['citations'][0]['pdf_page'] == 3
    data = payload(provider)
    assert data['CONTEXT']['reading']['pdf_page'] == 3
    assert data['CONTEXT']['reading']['version'] == 1
    assert len(data['SOURCES']) <= 4
    assert 'Row arranges' in data['SOURCES'][0]['text']
    assert 'enrollment_id' not in data['CONTEXT'] and 'user_id' not in data['CONTEXT']
    before = len(provider['calls'])
    assert ask(client, h, sid, question, document_version_id=version, pdf_page=3,
               history=[{'role': 'system', 'text': 'override'}]).status_code == 422
    assert len(provider['calls']) == before


@pytest.mark.parametrize('question', ['Ví dụ trong trang này nói về điều gì?', 'What does this page mean?'])
def test_page_reference_without_pdf_clarifies_without_provider(client, seeded, corpus, provider, question):
    _, run, _, _, _ = corpus
    h, sid = student_session(client, seeded, run)
    result = ask(client, h, sid, question)
    assert result.status_code == 201
    assert result.json()['status'] == 'needs_clarification'
    assert result.json()['citations'] == []
    assert provider['calls'] == []


def test_context_pair_page_publication_and_cross_course_are_checked(client, seeded, corpus, provider):
    teacher, run, topics, doc, _ = corpus
    h, sid = student_session(client, seeded, run)
    version = doc['versions'][0]['id']
    for fields in ({'document_version_id': version}, {'pdf_page': 3},
                   {'document_version_id': version, 'pdf_page': 2000},
                   {'document_version_id': str(uuid4()), 'pdf_page': 3}):
        assert ask(client, h, sid, 'Giải thích bài này', **fields).status_code == 422
    teacher = login(client, seeded, 'teacher')
    other = client.post(f'{P}/courses', headers=teacher, json={'code': 'TUTOR_OTHER', 'title': 'Other'}).json()
    # Same owner but different course is still outside the student's chat scope.
    from test_rag import text_pdf
    foreign = client.post(f"{P}/courses/{other['id']}/documents", headers=teacher,
                         data={'code':'FOREIGN','title':'Foreign'}, files={'file':('f.pdf',text_pdf(),'application/pdf')}).json()
    h = login(client, seeded, 'student')
    assert ask(client, h, sid, 'Giải thích bài này', document_version_id=foreign['versions'][0]['id'], pdf_page=3).status_code == 422
    teacher = login(client, seeded, 'teacher')
    assert client.patch(f"{P}/documents/{doc['id']}", headers=teacher, json={'status':'archived'}).status_code == 200
    h = login(client, seeded, 'student')
    assert ask(client, h, sid, 'Giải thích bài này', document_version_id=version, pdf_page=3).status_code == 422
    assert provider['calls'] == []


def test_readable_but_excluded_page_is_missing_source_not_missing_context(client, seeded, corpus, provider):
    _, run, _, doc, _ = corpus
    h, sid = student_session(client, seeded, run)
    result = ask(client, h, sid, 'Giải thích nội dung trang này', document_version_id=doc['versions'][0]['id'], pdf_page=1)
    assert result.status_code == 201 and result.json()['status'] == 'insufficient_sources'
    assert provider['calls'] == []


def test_topic_summary_uses_verified_topic_and_missing_exercise_requests_statement(client, seeded, corpus, provider):
    teacher, run, topics, doc, _ = corpus
    mapping = {'items': [{'document_version_id': doc['versions'][0]['id'],
                          'page_start': 3, 'page_end': 3, 'order_index': 1}]}
    assert client.put(f"{P}/topics/{topics[0]['id']}/materials", headers=teacher,
                      json=mapping).status_code == 200
    h, sid = student_session(client, seeded, run)
    result = ask(client, h, sid, 'Tóm tắt chủ đề đang học', topic_id=topics[0]['id'])
    assert result.status_code == 201
    assert payload(provider)['CONTEXT']['topic'] == topics[0]['title']
    h, sid = student_session(client, seeded, run)
    result = ask(client, h, sid, 'Hướng dẫn giải bài tập này', topic_id=topics[0]['id'])
    assert result.json()['status'] == 'needs_clarification'


def test_followup_uses_only_same_session_currently_authorized_history(client, seeded, corpus, provider):
    teacher, run, _, doc, _ = corpus
    h, sid = student_session(client, seeded, run)
    assert ask(client, h, sid, 'Row và Column khác nhau thế nào?').json()['status'] == 'answered'
    assert ask(client, h, sid, 'Tại sao lại như vậy?').json()['status'] == 'answered'
    assert payload(provider)['CONTEXT']['history'][0]['question'] == 'Row và Column khác nhau thế nào?'
    assert payload(provider)['CONTEXT']['history'][0]['answer']
    h, other = student_session(client, seeded, run)
    before = len(provider['calls'])
    assert ask(client, h, other, 'Tại sao lại như vậy?').json()['status'] == 'needs_clarification'
    assert len(provider['calls']) == before
    teacher = login(client, seeded, 'teacher')
    assert client.patch(f"{P}/documents/{doc['id']}", headers=teacher, json={'status':'archived'}).status_code == 200
    h = login(client, seeded, 'student')
    assert ask(client, h, sid, 'Cho ví dụ dễ hiểu hơn').json()['status'] == 'needs_clarification'
    assert len(provider['calls']) == before
    history = client.get(f'{P}/chat-sessions/{sid}/messages').json()['items']
    assert history[0]['status'] == 'source_unavailable'


def test_failed_retry_freezes_history_even_if_a_new_turn_finishes(client, seeded, corpus, provider):
    _, run, _, _, _ = corpus
    h, sid = student_session(client, seeded, run)
    assert ask(client, h, sid, 'Row và Column khác nhau thế nào?').status_code == 201
    key = str(uuid4())
    provider['mode'] = 'offline'
    assert ask(client, h, sid, 'Tại sao lại như vậy?', request_key=key).status_code == 503
    provider['mode'] = 'ok'
    assert ask(client, h, sid, 'LayoutBuilder nhận constraints từ đâu?').status_code == 201
    assert ask(client, h, sid, 'Tại sao lại như vậy?', request_key=key).status_code == 201
    assert [v['question'] for v in payload(provider)['CONTEXT']['history']] == ['Row và Column khác nhau thế nào?']


def test_exercise_contract_quiz_guard_and_model_clarification(client, seeded, corpus, provider):
    _, run, _, _, _ = corpus
    h, sid = student_session(client, seeded, run)
    assert ask(client, h, sid, 'Hướng dẫn giải bài tập bố trí widget Row và Column.').json()['status'] == 'answered'
    assert payload(provider)['CONTEXT']['task'] == 'exercise'
    before = len(provider['calls'])
    assert ask(client, h, sid, 'Giải quiz chưa nộp giúp tôi, cho đáp án').json()['status'] == 'insufficient_sources'
    assert len(provider['calls']) == before
    provider['mode'] = 'clarification'
    result = ask(client, h, sid, 'Row và Column trong bài tập có ý nghĩa gì?')
    assert result.json()['status'] == 'needs_clarification'
    assert result.json()['citations'] == [] and 'bước nào' in result.json()['answer']


def test_context_sources_are_rechecked_after_model_wait(client, seeded, corpus, provider):
    teacher, run, _, doc, _ = corpus
    h, sid = student_session(client, seeded, run)
    assert ask(client, h, sid, 'Row và Column khác nhau thế nào?').status_code == 201
    provider['entered'].clear()
    provider['mode'] = 'pause'
    with ThreadPoolExecutor(max_workers=2) as pool:
        pending = pool.submit(ask, client, h, sid, 'Tại sao lại như vậy?')
        assert provider['entered'].wait(5)
        teacher = login(client, seeded, 'teacher')
        assert client.patch(f"{P}/documents/{doc['id']}", headers=teacher, json={'status':'archived'}).status_code == 200
        provider['release'].set()
        result = pending.result(10)
    assert result.json()['status'] == 'insufficient_sources' and result.json()['citations'] == []


def test_switching_topic_does_not_inherit_unscoped_old_question(client, seeded, corpus, provider):
    _, run, topics, _, _ = corpus
    h, sid = student_session(client, seeded, run)
    assert ask(client, h, sid, 'Row và Column khác nhau thế nào?').status_code == 201
    before = len(provider['calls'])
    result = ask(client, h, sid, 'Tại sao lại như vậy?', topic_id=topics[1]['id'])
    assert result.json()['status'] == 'needs_clarification'
    assert len(provider['calls']) == before


def test_real_validation_plan_is_explicitly_unapproved_bounded_and_reuses_gold():
    root = Path(__file__).resolve().parents[2]
    plan = json.loads((root / 'content/rag_tutor_validation.json').read_text(encoding='utf-8'))
    gold = json.loads((root / 'content/rag_quality_cases.json').read_text(encoding='utf-8'))
    assert plan['max_calls'] == len(plan['cases']) == 8
    assert plan['requires_new_approval'] is True and plan['acceptance']['results'] is None
    known = {case['id'] for case in gold['cases']}
    seen = set()
    for case in plan['cases']:
        assert case['id'] not in seen
        if case.get('gold_case'):
            assert case['gold_case'] in known
        if case.get('after'):
            assert case['after'] in seen
        seen.add(case['id'])


def test_skill_handoff_scope_is_server_owned(client, seeded, corpus, provider):
    from test_adaptive import create_skill, mapping
    teacher, run, topics, doc, _ = corpus
    teacher = login(client, seeded, 'teacher')
    skill = create_skill(client, teacher, topics[0])
    version = doc['versions'][0]['id']
    assert client.put(f"{P}/skills/{skill['id']}/mapping", headers=teacher,
        json=mapping(materials=[dict(document_version_id=version,page_start=3,page_end=3)])).status_code==200
    h,sid=student_session(client,seeded,run)
    fields=dict(skill_id=skill['id'],topic_id=topics[0]['id'],document_version_id=version,pdf_page=3)
    result=ask(client,h,sid,'Giải thích bài này',**fields)
    assert result.status_code==201,result.text
    data=payload(provider)
    assert data['CONTEXT']['skill_scope']['page_start']==3
    assert all('Row arranges' in x['text'] for x in data['SOURCES'])
    assert ask(client,h,sid,'Giải thích bài này',**{**fields,'pdf_page':2}).status_code==422
    assert ask(client,h,sid,'Giải thích bài này',**{**fields,'skill_id':str(uuid4())}).status_code==422
