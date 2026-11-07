from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.learning_models import Question, QuestionVersion
from test_learning import P, login, make_quiz, setup_content
from test_guidance import complete
from test_learning import begin
from test_rag import corpus, provider, student_session


def mapped_content(client, seeded):
    teacher, run, topics, doc = setup_content(client, seeded)
    quiz = make_quiz(client, teacher, topics[0], doc['versions'][0]['id'])
    questions = client.get(f"{P}/topics/{topics[0]['id']}/question-versions").json()['items']
    skill = create_skill(client, teacher, topics[0])
    pages = dict(document_version_id=doc['versions'][0]['id'], page_start=1, page_end=2)
    body = mapping([question['id'] for question in questions], [pages])
    assert client.put(f"{P}/skills/{skill['id']}/mapping", headers=teacher, json=body).status_code == 200
    return teacher, run, topics, doc, quiz, questions, skill


def test_mastery_graded_evidence_history_retake_versions_and_no_page_view(client, seeded, database):
    from test_learning import event, send_events
    teacher, run, topics, doc, quiz, questions, skill = mapped_content(client, seeded)
    student = login(client, seeded, 'student')
    url = f"{P}/course-runs/{run['id']}/mastery"
    first = client.get(url).json()
    assert first['algorithm_version'] == 'mastery_rules_v1'
    assert first['skill_states'][0]['state'] == 'insufficient_evidence'
    assert first['skill_states'][0]['score_percent'] is None
    send_events(client, student, run, [event(doc['versions'][0]['id'])])
    assert client.get(url).json()['id'] == first['id']
    low = complete(client, student, run, topics[0], quiz, correct=1)
    weak = client.get(url).json()
    assert weak['skill_states'][0]['state'] == 'needs_review'
    assert weak['skill_states'][0]['evidence_count'] == 3
    assert weak['skill_states'][0]['correct_count'] == 1
    assert client.post(f"{P}/attempts/{low['id']}/submit", headers=student,
                       json={'expected_revision': 0}).status_code == 200
    assert client.get(url).json()['id'] == weak['id']
    passed = complete(client, student, run, topics[0], quiz)
    strong = client.get(url).json()
    assert strong['skill_states'][0]['state'] == 'mastered'
    assert strong['skill_states'][0]['evidence_count'] == 3
    assert {item['attempt_id'] for item in strong['skill_states'][0]['evidence']} == {passed['id']}
    assert [row['skill_states'][0]['correct_count'] for row in client.get(url + '/history').json()['items']] == [3, 1, 0]
    teacher = login(client, seeded, 'teacher')
    old = questions[0]
    content = {key: old[key] for key in ('stem', 'options', 'correct_option', 'explanation', 'sources')}
    updated = client.post(f"{P}/questions/{old['question_id']}/versions", headers=teacher, json=content).json()
    next_quiz = client.post(f"{P}/topics/{topics[0]['id']}/quiz-versions", headers=teacher, json={
        'question_version_ids': [updated['id'], *[q['id'] for q in questions[1:]]]}).json()
    assert client.post(f"{P}/quiz-versions/{next_quiz['id']}/publish", headers=teacher).status_code == 200
    body = mapping([updated['id'], *[question['id'] for question in questions]])
    assert client.put(f"{P}/skills/{skill['id']}/mapping", headers=teacher, json=body).status_code == 200
    student = login(client, seeded, 'student')
    complete(client, student, run, topics[0], next_quiz)
    result = client.get(url).json()['skill_states'][0]
    assert result['evidence_count'] == result['mapped_question_count'] == 3
    assert result['coverage_percent'] == 100
    assert updated['id'] in {row['question_version_id'] for row in result['evidence']}
    teacher = login(client, seeded, 'teacher')
    assert client.put(f"{P}/skills/{skill['id']}/mapping", headers=teacher,
                      json=mapping([q['id'] for q in questions[1:]])).status_code == 200
    login(client, seeded, 'student')
    current = client.get(url).json()['skill_states'][0]
    assert current['state'] == 'insufficient_evidence' and current['evidence_count'] == 2
    assert client.get(url + '/history?limit=1').json()['total'] >= 4
    client.cookies.clear()
    assert client.get(url).status_code == 401


def test_mastery_concurrent_submit_and_path_failure_roll_back_together(client, seeded, database, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from sqlalchemy import func
    from app import paths
    from app.learning_models import QuizAttempt
    from app.skill_models import MasterySnapshot
    _, run, topics, _, quiz, _, _ = mapped_content(client, seeded)
    student = login(client, seeded, 'student')
    attempt = begin(client, student, run, topics[0], quiz).json()
    url = f"{P}/attempts/{attempt['id']}/submit"
    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(lambda _: client.post(url, headers=student, json={'expected_revision': 0}), range(2)))
    assert all(response.status_code == 200 for response in responses)
    assert responses[0].json() == responses[1].json()
    pending = begin(client, student, run, topics[0], quiz).json()
    original = paths.ensure_path
    def fail(*args):
        original(*args)
        raise RuntimeError('Adaptive rollback test')
    monkeypatch.setattr(paths, 'ensure_path', fail)
    with pytest.raises(RuntimeError, match='Adaptive rollback'):
        client.post(f"{P}/attempts/{pending['id']}/submit", headers=student, json={'expected_revision': 0})
    with Session(database) as db:
        assert db.get(QuizAttempt, UUID(pending['id'])).status == 'in_progress'
        assert db.scalar(select(func.count()).select_from(MasterySnapshot)) == 1


def test_path_v2_prerequisites_missing_quiz_mapping_changes_and_v1_history(client, seeded, database):
    teacher, run, topics, doc, quiz, questions, first = mapped_content(client, seeded)
    second = create_skill(client, teacher, topics[1], 'SK2')
    pages = dict(document_version_id=doc['versions'][0]['id'], page_start=2, page_end=3)
    assert client.put(f"{P}/skills/{second['id']}/mapping", headers=teacher,
                      json=mapping(materials=[pages], prerequisites=[first['id']])).status_code == 200
    student = login(client, seeded, 'student')
    url = f"{P}/course-runs/{run['id']}/learning-path"
    initial = client.get(url).json()
    assert initial['rules_version'] == 'path_rules_v2'
    assert [step['code'] for step in initial['skill_steps']] == ['SK1', 'SK2']
    assert initial['skill_steps'][1]['quiz_version_id'] is None
    assert initial['skill_steps'][1]['materials'][0]['page_start'] == 2
    assert client.get(url).json()['id'] == initial['id']
    legacy = client.get(url + '?rules_version=path_rules_v1').json()
    assert legacy['rules_version'] == 'path_rules_v1'
    assert legacy['id'] == initial['topic_path_id']
    passed = complete(client, student, run, topics[0], quiz)
    after = client.get(url).json()
    assert [step['code'] for step in after['skill_steps']] == ['SK2']
    assert after['revision'] == passed['path_revision']
    assert client.get(url + '/' + initial['id']).json() == initial
    assert client.get(url + '/history').json()['total'] >= 4
    teacher = login(client, seeded, 'teacher')
    assert client.put(f"{P}/skills/{second['id']}/mapping", headers=teacher,
                      json=mapping(materials=[{**pages, 'page_start': 1}])).status_code == 200
    login(client, seeded, 'student')
    changed = client.get(url).json()
    assert changed['id'] != after['id']
    assert changed['skill_steps'][0]['materials'][0]['page_start'] == 1
    assert client.get(url + '/' + str(uuid4())).status_code == 404
    teacher = login(client, seeded, 'teacher')
    assert client.get(url).status_code == 403
    assert client.get(f"{P}/course-runs/{run['id']}/mastery/history").status_code == 403


def test_path_v2_concurrent_reads_share_one_snapshot_and_revoked_enrollment_is_blocked(client, seeded, database):
    from concurrent.futures import ThreadPoolExecutor
    from app.models import Enrollment
    _, run, _, _, _, _, _ = mapped_content(client, seeded)
    login(client, seeded, 'student')
    url = f"{P}/course-runs/{run['id']}/learning-path"
    from fastapi.testclient import TestClient
    from app.main import app
    cookies = dict(client.cookies)
    def read(_):
        with TestClient(app) as other:
            other.cookies.update(cookies)
            response = other.get(url)
            assert response.status_code == 200, response.text
            return response.json()['id']
    with ThreadPoolExecutor(max_workers=2) as pool:
        ids = list(pool.map(read, range(2)))
    assert ids[0] == ids[1]
    with Session(database) as db:
        db.scalar(select(Enrollment).where(Enrollment.course_run_id == UUID(run['id']))).status = 'inactive'
        db.commit()
    assert client.get(url).status_code == 404
    assert client.get(url + '/' + ids[0]).status_code == 404
    assert client.get(f"{P}/course-runs/{run['id']}/mastery").status_code == 404


def test_skill_pdf_rag_keeps_citations_version_and_revocation_acl(client, seeded, corpus, provider, database):
    from app.rag import current_sources
    teacher, run, topics, doc, _ = corpus
    version = doc['versions'][0]['id']
    skill = create_skill(client, teacher, topics[0])
    pages = dict(document_version_id=version, page_start=3, page_end=3)
    assert client.put(f"{P}/skills/{skill['id']}/mapping", headers=teacher,
                      json=mapping(materials=[pages])).status_code == 200
    with Session(database) as db:
        sources = list(current_sources(db, UUID(run['course_id'])))
        tagged = [row for row in sources if topics[0]['id'] in row['topic_ids']]
        assert {row['pdf_page'] for row in tagged} == {3}
        assert all(row['document_version_id'] == version for row in tagged)
        assert all(row['pdf_page'] not in (1, 2, 6) for row in sources)
    student, session = student_session(client, seeded, run)
    path_url = f"{P}/course-runs/{run['id']}/learning-path"
    path = client.get(path_url).json()
    assert path['skill_steps'][0]['materials'][0]['page_start'] == 3
    assert client.get(f"{P}/course-runs/{run['id']}/document-versions/{version}/content").status_code == 200
    response = client.post(f"{P}/chat-sessions/{session}/messages", headers=student, json={
        'message': 'Row và Column khác nhau thế nào?', 'request_key': str(uuid4()), 'topic_id': topics[0]['id']})
    assert response.status_code == 201, response.text
    assert response.json()['citations'][0]['document_version_id'] == version
    assert response.json()['citations'][0]['pdf_page'] == 3
    assert 'correct_option' not in str(provider['calls'])
    teacher = login(client, seeded, 'teacher')
    assert client.patch(f"{P}/documents/{doc['id']}", headers=teacher, json={'status': 'archived'}).status_code == 200
    login(client, seeded, 'student')
    assert client.get(path_url).json()['skill_steps'][0]['materials'] == []
    assert client.get(f"{P}/course-runs/{run['id']}/document-versions/{version}/content").status_code == 404
    response = client.post(f"{P}/chat-sessions/{session}/messages", headers=login(client, seeded, 'student'), json={
        'message': 'Row và Column khác nhau thế nào?', 'request_key': str(uuid4()), 'topic_id': topics[0]['id']})
    assert response.json()['status'] == 'insufficient_sources'


@pytest.fixture(autouse=True)
def private_files(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), 'pdf_storage_path', tmp_path / 'pdf')


def create_skill(client, headers, topic, code='SK1'):
    response = client.post(f"{P}/topics/{topic['id']}/skills", headers=headers,
                           json={'code': code, 'title': 'Hiểu kỹ năng ' + code})
    assert response.status_code == 201, response.text
    return response.json()


def mapping(questions=(), materials=(), prerequisites=()):
    return dict(question_version_ids=list(questions), materials=list(materials), prerequisite_ids=list(prerequisites))


def test_skill_mapping_acl_cycles_versions_pages_and_retry(client, seeded, database):
    teacher, run, topics, doc = setup_content(client, seeded)
    make_quiz(client, teacher, topics[0], doc['versions'][0]['id'])
    questions = client.get(f"{P}/topics/{topics[0]['id']}/question-versions").json()['items']
    first = create_skill(client, teacher, topics[0])
    second = create_skill(client, teacher, topics[0], 'SK2')
    url = f"{P}/skills/{first['id']}/mapping"
    pages = dict(document_version_id=doc['versions'][0]['id'], page_start=1, page_end=2)
    body = mapping([q['id'] for q in questions], [pages], [second['id']])
    assert client.put(url, headers={'Origin': 'http://localhost:5173'}, json=body).status_code == 403
    saved = client.put(url, headers=teacher, json=body)
    assert saved.status_code == 200, saved.text
    revision = client.get(f'{P}/courses').json()['items'][0]['content_revision']
    assert client.put(url, headers=teacher, json=body).json() == saved.json()
    assert client.get(f'{P}/courses').json()['items'][0]['content_revision'] == revision
    cycle = client.put(f"{P}/skills/{second['id']}/mapping", headers=teacher, json=mapping(prerequisites=[first['id']]))
    assert cycle.status_code == 422 and cycle.json()['error']['code'] == 'SKILL_CYCLE'
    for bad in [
        mapping(prerequisites=[first['id']]), mapping(prerequisites=[str(uuid4())]),
        mapping(questions=[questions[0]['id'], questions[0]['id']]),
        mapping(materials=[{**pages, 'page_start': 0}]),
        mapping(materials=[{**pages, 'page_end': 2000}]),
    ]:
        assert client.put(url, headers=teacher, json=bad).status_code == 422
    foreign = client.post(f'{P}/courses', headers=teacher, json={'code': 'FOREIGN', 'title': 'Other'}).json()
    foreign_topic = client.post(f"{P}/courses/{foreign['id']}/topics", headers=teacher, json={
        'code': 'F', 'title': 'Foreign', 'order_index': 1, 'objectives': []}).json()
    foreign_skill = create_skill(client, teacher, foreign_topic)
    assert client.put(url, headers=teacher, json=mapping(prerequisites=[foreign_skill['id']])).status_code == 422
    make_quiz(client, teacher, topics[1], doc['versions'][0]['id'])
    foreign_question = client.get(f"{P}/topics/{topics[1]['id']}/question-versions").json()['items'][0]
    assert client.put(url, headers=teacher, json=mapping(questions=[foreign_question['id']])).status_code == 422
    # A teacher with no ownership cannot inspect or edit this course's mapping.
    outsider_email, password = 'skill.outsider@example.com', 'OnlyForIsolatedTest123'
    client.cookies.clear()
    registered = client.post(f'{P}/auth/register', headers={'Origin': 'http://localhost:5173'}, json={
        'email': outsider_email, 'password': password, 'display_name': 'Outsider'})
    assert registered.status_code == 201, registered.text
    from app.models import User
    with Session(database) as db:
        db.scalar(select(User).where(User.email == outsider_email)).role = 'teacher'
        db.commit()
    session = client.post(f'{P}/auth/login', headers={'Origin': 'http://localhost:5173'},
                          json={'email': outsider_email, 'password': password}).json()
    outsider = {'Origin': 'http://localhost:5173', 'X-CSRF-Token': session['csrf_token']}
    assert client.get(f"{P}/courses/{run['course_id']}/skills").status_code == 404
    assert client.put(url, headers=outsider, json=body).status_code == 404
    login(client, seeded, 'student')
    assert client.get(f"{P}/courses/{run['course_id']}/skills").status_code == 403
