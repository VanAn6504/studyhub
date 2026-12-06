"""Phase D: frozen response parity and measured report work on PostgreSQL _test."""
from collections import Counter
from copy import deepcopy
from datetime import datetime, timezone
from time import perf_counter
from types import SimpleNamespace
from uuid import uuid4

import pytest
from sqlalchemy import event, func, select, text
from sqlalchemy.orm import Session

from app.activity import report
from app.guidance_models import LearningPath
from app.learning_models import LearningEvent, QuizAttempt, QuizItem, QuizVersion
from app.models import Course, CourseRun, Enrollment, User
from app.skill_models import Skill, SkillQuestion, MasterySnapshot
from report_batching_reference import legacy_report
from test_query_batching import path_data


def report_data(engine, size, topics=5, with_skills=False):
    with Session(engine) as db:
        run_id, first_enrollment = path_data(db, topics)
        run = db.get(CourseRun, run_id)
        teacher = db.get(User, db.get(Course, run.course_id).owner_teacher_id)
        # Limit fixtures to this course, rather than any seeded quiz.
        from app.models import Topic
        quizzes = db.scalars(select(QuizVersion).join(Topic).where(Topic.course_id == run.course_id, QuizVersion.status == 'published')).all()
        first = db.get(Enrollment, first_enrollment)
        source = db.scalar(select(LearningEvent.document_version_id).limit(1))
        from app.learning_models import TopicMaterial
        source = source or db.scalar(select(TopicMaterial.document_version_id).join(Topic).where(Topic.course_id == run.course_id).limit(1))
        if with_skills:
            skill = Skill(course_id=run.course_id, topic_id=quizzes[0].topic_id, code='REPORT_SKILL', title='Report skill')
            db.add(skill); db.flush()
            for item in db.scalars(select(QuizItem).where(QuizItem.quiz_version_id == quizzes[0].id)):
                db.add(SkillQuestion(skill_id=skill.id, question_version_id=item.question_version_id))
        enrollments = [first]
        for n in range(1, size):
            user = User(email=f'report-{n:04}@example.test', display_name=f'Report {n}', password_hash=teacher.password_hash, role='student')
            db.add(user); db.flush()
            enrollment = Enrollment(course_run_id=run_id, student_id=user.id, status='inactive' if n % 9 == 0 else 'active')
            db.add(enrollment); db.flush(); enrollments.append(enrollment)
            for index, quiz in enumerate(quizzes):
                if n % 7 == 0: continue  # A truly unassessed student remains separate from low score.
                items = db.scalars(select(QuizItem).where(QuizItem.quiz_version_id == quiz.id).order_by(QuizItem.order_index)).all()
                for retake in range(2):
                    db.add(QuizAttempt(enrollment_id=enrollment.id, quiz_version_id=quiz.id, status='completed',
                        answers={str(item.id): 'A' if retake else 'B' for item in items}, correct_count=3 if retake else 0,
                        total_questions=3, graded_at=datetime(2026, 11, 3 + retake, tzinfo=timezone.utc)))
            if n % 3 == 0:
                db.add(QuizAttempt(enrollment_id=enrollment.id, quiz_version_id=quizzes[0].id, status='in_progress', answers={}))
        for enrollment in enrollments:
            for kind in ['page_view', 'page_view', 'document_open']:
                db.add(LearningEvent(enrollment_id=enrollment.id, client_event_id=uuid4(), viewer_session_id=uuid4(),
                    type=kind, document_version_id=source, pdf_page=1 if kind == 'page_view' else None, data_origin='real',
                    occurred_at=datetime(2026,11,4,tzinfo=timezone.utc), received_at=datetime(2026,11,4,tzinfo=timezone.utc)))
        db.commit()
        return run_id, teacher.id


def measured(engine, function, run_id, teacher_id, persist=False, limit=100, offset=0):
    queries, categories = [], Counter()
    first_lock = None
    def before(conn, cursor, sql, params, context, many):
        if not sql.lstrip().upper().startswith('SELECT'): return
        queries.append(sql)
        if 'FOR UPDATE' in sql: categories['locks'] += 1
        elif 'learning_events' in sql: categories['events'] += 1
        elif 'question_versions' in sql and 'quiz_version_items' in sql: categories['items_or_evidence'] += 1
        else: categories['other'] += 1
    def after(conn, cursor, sql, params, context, many):
        nonlocal first_lock
        if first_lock is None and 'FOR UPDATE' in sql: first_lock = perf_counter()
    with engine.connect() as connection:
        outer = None if persist else connection.begin()
        with Session(bind=connection, join_transaction_mode='create_savepoint' if outer is not None else 'conditional_savepoint') as db:
            context = SimpleNamespace(user=db.get(User, teacher_id))
            event.listen(engine, 'before_cursor_execute', before)
            event.listen(engine, 'after_cursor_execute', after)
            started = perf_counter()
            try:
                value = function(run_id, limit=limit, offset=offset, context=context, db=db)
                ended = perf_counter()
            finally:
                event.remove(engine, 'before_cursor_execute', before)
                event.remove(engine, 'after_cursor_execute', after)
            hashes = sorted((str(row.enrollment_id), row.revision, row.input_hash) for row in db.scalars(select(LearningPath)))
            mastery = sorted((str(row.enrollment_id), row.revision, row.input_hash) for row in db.scalars(select(MasterySnapshot)))
        if outer is not None: outer.rollback()
    return deepcopy(value), {'selects': len(queries), 'categories': dict(categories),
        'elapsed_ms': (ended-started)*1000, 'lock_held_ms': (ended-first_lock)*1000 if first_lock else 0}, (hashes, mastery)


def normalized(value):
    value = deepcopy(value)
    for row in value['items']:
        row['learning_path'].pop('id', None)
        row['learning_path'].pop('generated_at', None)
    return value


@pytest.mark.parametrize('size', [10, 50, 100])
def test_report_parity_cold_warm_and_query_budget(database, seeded, size, record_property):
    run_id, teacher_id = report_data(database, size)
    before, cold_a, hashes_a = measured(database, legacy_report, run_id, teacher_id)
    after, cold_b, hashes_b = measured(database, report, run_id, teacher_id)
    assert normalized(before) == normalized(after)
    assert hashes_a == hashes_b
    assert after['total'] == size and len(after['items']) == size
    assert all(row['page_views'] == 2 for row in after['items'])
    # Warmup both implementations on the same saved snapshots before timing.
    measured(database, legacy_report, run_id, teacher_id, persist=True)
    measured(database, report, run_id, teacher_id, persist=True)
    samples = {'a': [], 'b': []}
    for _ in range(3):
        a, metric_a, _ = measured(database, legacy_report, run_id, teacher_id, persist=True)
        b, metric_b, _ = measured(database, report, run_id, teacher_id, persist=True)
        assert a == b  # Includes saved snapshot IDs, revisions, times and detailed historical results.
        samples['a'].append(metric_a); samples['b'].append(metric_b)
    record_property('cold_a', cold_a); record_property('cold_b', cold_b)
    record_property('warm_samples', samples)
    assert cold_b['categories']['locks'] == cold_a['categories']['locks']
    assert cold_b['categories']['events'] <= 1
    assert cold_b['selects'] < cold_a['selects']



def test_report_empty_page_and_stable_pagination(database, seeded):
    run_id, teacher_id = report_data(database, 10)
    for limit, offset in [(3, 0), (3, 3), (3, 20)]:
        a, _, _ = measured(database, legacy_report, run_id, teacher_id, persist=True, limit=limit, offset=offset)
        b, _, _ = measured(database, report, run_id, teacher_id, limit=limit, offset=offset)
        assert a == b


def test_report_reuses_v2_and_mastery_snapshots_exactly(database, seeded):
    run_id, teacher_id = report_data(database, 3, with_skills=True)
    a, _, hashes_a = measured(database, legacy_report, run_id, teacher_id, persist=True)
    b, _, hashes_b = measured(database, report, run_id, teacher_id, persist=True)
    assert a == b
    assert hashes_a == hashes_b
    assert all(row['learning_path']['rules_version'] == 'path_rules_v2' for row in b['items'])


def test_latest_attempt_plan_probe_on_test_db(database, seeded, record_property):
    run_id, _ = report_data(database, 100)
    with database.connect() as db:
        enrollment_id = db.scalar(select(Enrollment.id).join(QuizAttempt).where(Enrollment.course_run_id == run_id).group_by(Enrollment.id).order_by(func.count().desc()).limit(1))
        plan = db.execute(text("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) SELECT DISTINCT ON (quiz_version_id) id, quiz_version_id FROM quiz_attempts WHERE enrollment_id=:id AND status='completed' ORDER BY quiz_version_id, graded_at DESC, id DESC"), {'id':enrollment_id}).scalar_one()[0]
        def nodes(node):
            return [dict(kind=node['Node Type'], rows=node.get('Actual Rows'), cost=node.get('Total Cost'), index=node.get('Index Name'))] + [item for child in node.get('Plans',[]) for item in nodes(child)]
        assert plan['Plan']['Actual Rows'] > 0
        record_property('latest_attempt_plan_test_db', {'execution_ms':plan['Execution Time'], 'nodes':nodes(plan['Plan'])})
