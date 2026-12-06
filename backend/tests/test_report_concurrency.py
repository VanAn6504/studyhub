"""Report/read-write isolation, authorization and rollback on dedicated PostgreSQL."""
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from time import perf_counter, sleep
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select, text
from sqlalchemy.orm import Session

from app.guidance_models import LearningPath
from app.learning_models import QuizAttempt
from app.models import Course, Enrollment, User
from test_learning import P, begin, event as learning_event, login, make_quiz, setup_content


@pytest.mark.parametrize('mutation', ['submit', 'events', 'publish', 'mapping', 'revoke'])
def test_report_serializes_with_writers_without_changing_lock_order(client, seeded, database, monkeypatch, mutation, record_property):
    from app import paths
    from app.db import get_engine
    from app.main import app
    headers, run, topics, document = setup_content(client, seeded)
    quiz = make_quiz(client, headers, topics[0], document['versions'][0]['id'])
    teacher_cookies = dict(client.cookies)
    student_headers = login(client, seeded, 'student')
    attempt = begin(client, student_headers, run, topics[0], quiz).json()
    student_cookies = dict(client.cookies)
    with Session(database) as db:
        enrollment = db.scalar(select(Enrollment).where(Enrollment.course_run_id == UUID(run['id'])))
        enrollment_id = enrollment.id
    entered, release, writer_lock = Event(), Event(), Event()
    original = paths.ensure_path
    first = True
    def gated(*args, **kwargs):
        nonlocal first
        if first:
            first = False
            entered.set()
            assert release.wait(10), 'Test gate must be released; no indefinite lock hold'
        return original(*args, **kwargs)
    monkeypatch.setattr(paths, 'ensure_path', gated)
    observed = {}
    def before(conn, cursor, sql, params, context, many):
        if entered.is_set() and not release.is_set() and 'FOR UPDATE' in sql and 'courses' in sql:
            observed['pid'] = conn.connection.driver_connection.info.backend_pid
            writer_lock.set()
    engine = get_engine()
    event.listen(engine, 'before_cursor_execute', before)
    def read():
        with TestClient(app) as other:
            other.cookies.update(teacher_cookies)
            return other.get(f"{P}/course-runs/{run['id']}/report")
    def write():
        with TestClient(app) as other:
            if mutation in ['submit', 'events']:
                other.cookies.update(student_cookies)
                if mutation == 'submit': return other.post(f"{P}/attempts/{attempt['id']}/submit", headers=student_headers, json={'expected_revision':0})
                body = learning_event(document['versions'][0]['id'])
                return other.post(f"{P}/course-runs/{run['id']}/events", headers=student_headers, json={'schema_version':'learning_event_v1','events':[body,body]})
            other.cookies.update(teacher_cookies)
            if mutation == 'publish': return other.patch(f"{P}/documents/{document['id']}", headers=headers, json={'status':'archived'})
            if mutation == 'mapping': return other.put(f"{P}/topics/{topics[0]['id']}/materials", headers=headers, json={'items':[{'document_version_id':document['versions'][0]['id'],'page_start':2,'page_end':3,'order_index':1}]})
            return other.patch(f'{P}/enrollments/{enrollment_id}',headers=headers,json={'status':'inactive'})
    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            reader = executor.submit(read)
            assert entered.wait(10)
            started = perf_counter()
            writer = executor.submit(write)
            try:
                assert writer_lock.wait(5)
                waiting = False
                deadline = perf_counter()+4
                while perf_counter()<deadline:
                    with database.connect() as db:
                        waiting = db.scalar(text("SELECT wait_event_type='Lock' FROM pg_stat_activity WHERE pid=:pid"), {'pid':observed['pid']})
                    if waiting: break
                    sleep(.02)
                assert waiting is True, 'Prove the writer waits on a PostgreSQL lock, not merely thread scheduling'
                assert not writer.done()
            finally:
                release.set()
            response = reader.result(timeout=15)
            changed = writer.result(timeout=15)
            assert response.status_code == 200, response.text
            assert changed.status_code == 200, changed.text
            record_property('writer_elapsed_ms_with_test_gate', (perf_counter()-started)*1000)
        client.cookies.update(teacher_cookies)
        refreshed = client.get(f"{P}/course-runs/{run['id']}/report")
        assert refreshed.status_code == 200
        row = refreshed.json()['items'][0]
        if mutation == 'submit':
            assert row['latest_results'][0]['id'] == attempt['id']
            client.cookies.clear(); client.cookies.update(student_cookies)
            retry = client.post(f"{P}/attempts/{attempt['id']}/submit",headers=student_headers,json={'expected_revision':0})
            assert retry.status_code == 200 and retry.json()['id'] == attempt['id']
            with Session(database) as db: assert len(db.scalars(select(QuizAttempt)).all()) == 1
        elif mutation == 'events': assert row['page_views'] == 1
        elif mutation == 'publish': assert all(not step['materials'] for step in row['learning_path']['steps'])
        elif mutation == 'mapping':
            materials = [m for step in row['learning_path']['steps'] for m in step['materials']]
            assert materials and all(m['page_start']==2 and m['page_end']==3 for m in materials)
        else:
            assert row['enrollment_status'] == 'inactive'
            client.cookies.clear();client.cookies.update(student_cookies)
            assert client.get(f"{P}/course-runs/{run['id']}/learning-path").status_code == 404
    finally:
        release.set()
        event.remove(engine, 'before_cursor_execute', before)


def test_report_failure_rolls_back_snapshots_and_preserves_attempts(client, seeded, database, monkeypatch):
    from app import paths
    from app.main import app
    headers, run, topics, document = setup_content(client, seeded)
    quiz = make_quiz(client, headers, topics[0], document['versions'][0]['id'])
    teacher_cookies = dict(client.cookies)
    student_headers = login(client, seeded, 'student')
    pending = begin(client, student_headers, run, topics[0], quiz).json()
    original = paths.ensure_path
    def broken(*args, **kwargs):
        original(*args, **kwargs)
        raise RuntimeError('Report fixture failure after snapshot flush')
    monkeypatch.setattr(paths,'ensure_path',broken)
    with TestClient(app,raise_server_exceptions=False) as other:
        other.cookies.update(teacher_cookies)
        assert other.get(f"{P}/course-runs/{run['id']}/report").status_code == 500
    with Session(database) as db:
        assert db.get(QuizAttempt,UUID(pending['id'])).status == 'in_progress'
        assert db.scalars(select(LearningPath)).all() == []
    monkeypatch.setattr(paths,'ensure_path',original)
    client.cookies.clear();client.cookies.update(teacher_cookies)
    first = client.get(f"{P}/course-runs/{run['id']}/report").json()
    second = client.get(f"{P}/course-runs/{run['id']}/report").json()
    assert first == second


def test_report_authorization_and_synthetic_provenance(client, seeded, database):
    headers, run, _, _ = setup_content(client,seeded)
    assert client.get(f"{P}/course-runs/{run['id']}/report").status_code == 200
    enrollment_id = client.get(f"{P}/course-runs/{run['id']}/enrollments").json()['items'][0]['id']
    assert client.patch(f'{P}/enrollments/{enrollment_id}', json={'status':'inactive'}).status_code == 403
    with Session(database) as db:
        from datetime import date
        from app.models import CourseRun
        teacher = User(email='other.report@example.test',display_name='Other teacher',role='teacher',password_hash=db.scalar(select(User.password_hash)))
        db.add(teacher);db.flush()
        course = Course(code='OTHER_REPORT',title='Other report',owner_teacher_id=teacher.id)
        db.add(course);db.flush()
        other = CourseRun(course_id=course.id,code='OTHER',course_run_start_date=date(2026,1,1))
        db.add(other);db.commit();other_id=other.id
        current=db.get(CourseRun,UUID(run['id']));current.data_origin='synthetic';db.commit()
    assert client.get(f'{P}/course-runs/{other_id}/report').status_code == 404
    assert client.get(f"{P}/course-runs/{run['id']}/report").json()['data_origin']=='synthetic'
    login(client,seeded,'student')
    assert client.get(f"{P}/course-runs/{run['id']}/report").status_code == 403
    client.cookies.clear()
    assert client.get(f"{P}/course-runs/{run['id']}/report").status_code == 401
