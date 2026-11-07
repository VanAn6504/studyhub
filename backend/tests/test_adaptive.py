from uuid import UUID, uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.learning_models import Question, QuestionVersion
from test_learning import P, login, make_quiz, setup_content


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
