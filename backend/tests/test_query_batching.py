"""Response/hash parity and bounded SELECT counts on an isolated PostgreSQL DB."""
from contextlib import contextmanager
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from app.catalog import catalog_courses, fold
from app.guidance_models import LearningPath
from app.learning_models import Document, DocumentVersion, Question, QuestionVersion, QuizAttempt, QuizItem, QuizVersion, TopicMaterial
from app.models import Course, CourseRun, Enrollment, Topic, TopicPrerequisite, User
from app.paths import ensure_topic_path
from app.website_models import Category, CoursePublication
from app.website_schemas import PublicationInput
from query_batching_reference import legacy_catalog_courses, legacy_ensure_topic_path


@contextmanager
def select_count(engine):
    statements = []
    def count(conn, cursor, sql, params, context, many):
        if sql.lstrip().upper().startswith('SELECT'):
            statements.append(sql)
    event.listen(engine, 'before_cursor_execute', count)
    try:
        yield statements
    finally:
        event.remove(engine, 'before_cursor_execute', count)


def actors(db):
    teacher = db.scalar(select(User).where(User.role == 'teacher'))
    student = db.scalar(select(User).where(User.role == 'student'))
    return teacher, student


@pytest.mark.parametrize('size', [1, 10, 50])
def test_catalog_select_budget_and_frozen_response_parity(database, seeded, size, record_property):
    now = datetime.now(timezone.utc)
    with Session(database) as db:
        teacher, student = actors(db)
        category = Category(code='batch-' + uuid4().hex, name='Batch category')
        db.add(category)
        for n in range(size):
            course = Course(code=f'BATCH{n:03}', title=f'Batch {n:03}', owner_teacher_id=teacher.id)
            db.add(course); db.flush()
            metadata = PublicationInput(title=course.title, category_code=category.code).model_dump()
            publication = CoursePublication(course_id=course.id, slug=f'batch-{n}', status='published',
                draft=metadata, snapshot=metadata, category_code=category.code,
                search_text=fold(course.title), sort_title=fold(course.title), published_at=now)
            db.add(publication)
            for variant in ['open', 'full', 'future', 'closed', 'invite', 'approval', 'synthetic', 'unlisted', 'draft']:
                run = CourseRun(course_id=course.id, code=variant, course_run_start_date=date(2026, 10, 1),
                    data_origin='synthetic' if variant == 'synthetic' else 'real',
                    status='closed' if variant == 'closed' else 'draft' if variant == 'draft' else 'active',
                    listed=variant != 'unlisted', enrollment_mode='invite_only' if variant == 'invite' else 'approval' if variant == 'approval' else 'open',
                    capacity=1 if variant == 'full' else 2,
                    opens_at=now + timedelta(days=10) if variant == 'future' else None)
                db.add(run); db.flush()
                db.add(Enrollment(course_run_id=run.id, student_id=student.id, status='active'))
        db.commit()
    with Session(database) as db, select_count(database) as old_queries:
        baseline = legacy_catalog_courses(q='batch', category='', level='', availability_filter='all', sort='title', limit=24, offset=0, db=db)
    expected = [item.model_dump(mode='json') for item in baseline['items']]
    with Session(database) as db, select_count(database) as queries:
        result = catalog_courses(q='batch', category='', level='', availability_filter='all', sort='title', limit=24, offset=0, db=db)
    assert result['total'] == size
    assert [item.model_dump(mode='json') for item in result['items']] == expected
    record_property('before_selects', len(old_queries))
    record_property('after_selects', len(queries))
    assert len(queries) <= 4, f'{size} courses: {len(queries)} SELECTs'
    assert len(result['items'][0].runs) == 6  # synthetic, draft and unlisted are excluded
    assert {r.availability for r in result['items'][0].runs} == {'accepting', 'full', 'not_started', 'closed', 'invite_only'}


def path_data(db, size):
    teacher, student = actors(db)
    course = Course(code='PATHBATCH', title='Path batching', owner_teacher_id=teacher.id)
    db.add(course); db.flush()
    run = CourseRun(course_id=course.id, code='PATH', course_run_start_date=date(2026, 10, 1))
    db.add(run); db.flush()
    enrollment = Enrollment(course_run_id=run.id, student_id=student.id)
    db.add(enrollment); db.flush()
    doc = Document(course_id=course.id, code='BATCHPDF', title='Batch PDF', status='published')
    db.add(doc); db.flush()
    pdf = DocumentVersion(document_id=doc.id, version=1, storage_key=uuid4().hex + '.pdf',
        original_filename='batch.pdf', sha256='0'*64, page_count=2, byte_size=100)
    db.add(pdf); db.flush()
    previous = None
    for n in range(size):
        topic = Topic(course_id=course.id, code=f'T{n:03}', title=f'Topic {n}', order_index=n+1, objectives=[])
        db.add(topic); db.flush()
        db.add(TopicMaterial(topic_id=topic.id, order_index=1, document_version_id=pdf.id, page_start=1, page_end=2))
        if previous:
            db.add(TopicPrerequisite(course_id=course.id, topic_id=topic.id, prerequisite_topic_id=previous.id))
        quiz = QuizVersion(topic_id=topic.id, version=1, status='published', min_questions=3, pass_percent=70)
        db.add(quiz); db.flush()
        for q in range(3):
            question = Question(topic_id=topic.id, code=f'Q{q}')
            db.add(question); db.flush()
            version = QuestionVersion(question_id=question.id, version=1, stem='Batch question',
                options={'A':'One','B':'Two'}, correct_option='A', explanation='Test only', sources=[])
            db.add(version); db.flush()
            db.add(QuizItem(quiz_version_id=quiz.id, question_version_id=version.id, order_index=q+1))
        # Mix assessed, weak, unassessed and old-version-only evidence.
        if n % 4 in (0, 1, 3):
            assessed_quiz = quiz
            if n % 4 == 3:
                assessed_quiz = QuizVersion(topic_id=topic.id, version=2, status='retired')
                db.add(assessed_quiz); db.flush()
            db.add(QuizAttempt(enrollment_id=enrollment.id, quiz_version_id=assessed_quiz.id,
                status='completed', answers={}, correct_count=3 if n % 4 == 0 else 1, total_questions=3,
                graded_at=datetime(2026, 11, 1, tzinfo=timezone.utc)))
        if n == 0:
            for identity, correct in [(UUID(int=101), 3), (UUID(int=102), 1)]:
                db.add(QuizAttempt(id=identity, enrollment_id=enrollment.id, quiz_version_id=quiz.id,
                    status='completed', answers={}, correct_count=correct, total_questions=3,
                    graded_at=datetime(2026, 11, 2, tzinfo=timezone.utc)))
        previous = topic
    db.commit()
    return run.id, enrollment.id


@pytest.mark.parametrize('size', [0, 1, 10, 50])
def test_path_batch_budget_hash_snapshot_and_cache_parity(database, seeded, size, record_property):
    with Session(database) as db:
        run_id, enrollment_id = path_data(db, size)
    with Session(database) as db:
        run, enrollment = db.get(CourseRun, run_id), db.get(Enrollment, enrollment_id)
        # Savepoint removes only the reference snapshot, retaining identical test inputs.
        savepoint = db.begin_nested()
        with select_count(database) as old_queries:
            expected = deepcopy(legacy_ensure_topic_path(db, run, enrollment))
        digest = db.get(LearningPath, expected['id']).input_hash
        savepoint.rollback()
    with Session(database) as db:
        run, enrollment = db.get(CourseRun, run_id), db.get(Enrollment, enrollment_id)
        with select_count(database) as queries:
            actual = ensure_topic_path(db, run, enrollment)
        for key in ['id', 'generated_at']:
            expected.pop(key); actual.pop(key)
        assert actual == expected
        row = db.scalar(select(LearningPath).where(LearningPath.enrollment_id == enrollment_id))
        assert row.input_hash == digest
        record_property('before_selects', len(old_queries))
        record_property('after_selects', len(queries))
        assert len(queries) <= 10, f'{size} topics: {len(queries)} SELECTs, previously {len(old_queries)}'
        first_id, revision = row.id, row.revision
        db.commit()
    with Session(database) as db:
        run, enrollment = db.get(CourseRun, run_id), db.get(Enrollment, enrollment_id)
        with select_count(database) as cached_queries:
            cached = ensure_topic_path(db, run, enrollment)
        assert cached['id'] == first_id and cached['revision'] == revision
        assert len(cached_queries) <= 7
        record_property('cached_selects', len(cached_queries))


def test_existing_legacy_snapshot_is_reused_without_revision_change(database, seeded):
    with Session(database) as db:
        run_id, enrollment_id = path_data(db, 10)
        run, enrollment = db.get(CourseRun, run_id), db.get(Enrollment, enrollment_id)
        legacy = deepcopy(legacy_ensure_topic_path(db, run, enrollment))
        db.commit()
    with Session(database) as db:
        current = ensure_topic_path(db, db.get(CourseRun, run_id), db.get(Enrollment, enrollment_id))
        assert current == legacy  # includes the exact stored id, revision and generated_at
        snapshots = db.scalars(select(LearningPath).where(LearningPath.enrollment_id == enrollment_id)).all()
        assert len(snapshots) == 1
