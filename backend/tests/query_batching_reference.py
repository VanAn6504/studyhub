"""Frozen pre-phase-B query implementations: parity oracle, not application code."""
import hashlib
import json
from uuid import UUID
from typing import Annotated,Literal
from fastapi import Depends,Query
from app.db import get_db
from sqlalchemy import case,func,select
from sqlalchemy.orm import Session
from app.catalog import availability,active_count,fold
from app.models import Course,CourseRun,Enrollment,Topic,TopicPrerequisite,User
from app.learning_models import Document,DocumentVersion,QuizAttempt,QuizItem,QuizVersion,TopicMaterial
from app.guidance_models import LearningPath
from app.paths import path_output
from app.security import utcnow
from app.website_models import Category,CoursePublication
from app.website_schemas import PublicCourse,PublicRun

def legacy_public_output(db, publication, course, teacher):
    category = db.get(Category, publication.category_code) if publication.category_code else None
    runs = []
    for run in db.scalars(select(CourseRun).where(CourseRun.course_id == course.id, CourseRun.listed.is_(True), CourseRun.data_origin == 'real', CourseRun.status.in_(['active', 'closed'])).order_by(CourseRun.course_run_start_date, CourseRun.id)):
        count = active_count(db, run.id)
        runs.append(PublicRun(id=run.id, code=run.code, instructor_name=teacher.display_name, start_date=run.course_run_start_date, timezone=run.timezone, status=run.status, enrollment_mode=run.enrollment_mode, opens_at=run.opens_at, closes_at=run.closes_at, capacity=run.capacity, seats_remaining=max(0, run.capacity-count) if run.capacity else None, availability=availability(run, count), admissions_revision=run.admissions_revision))
    return PublicCourse(**publication.snapshot, slug=publication.slug, code=course.code, category_name=category.name if category else None, instructor_name=teacher.display_name, published_at=publication.published_at, runs=runs)

def legacy_ensure_topic_path(db, run, enrollment):
    course = db.get(Course, run.course_id)
    topics = db.scalars(select(Topic).where(Topic.course_id == course.id).order_by(Topic.order_index, Topic.id)).all()
    states, attempts = {}, []
    for topic in topics:
        quiz = db.scalar(select(QuizVersion).where(QuizVersion.topic_id == topic.id, QuizVersion.status == 'published'))
        count = db.scalar(select(func.count()).select_from(QuizItem).where(QuizItem.quiz_version_id == quiz.id)) if quiz else 0
        available = bool(quiz and count >= quiz.min_questions)
        attempt = db.scalar(select(QuizAttempt).where(QuizAttempt.enrollment_id == enrollment.id,
            QuizAttempt.quiz_version_id == quiz.id, QuizAttempt.status == 'completed')
            .order_by(QuizAttempt.graded_at.desc(), QuizAttempt.id.desc()).limit(1)) if available else None
        state, score, reason = 'not_available', None, 'quiz_unavailable'
        if available:
            state, reason = 'not_assessed', 'no_current_assessment'
            if attempt:
                score = 100 * attempt.correct_count / attempt.total_questions
                state = 'mastered' if (attempt.total_questions >= quiz.min_questions and
                    100 * attempt.correct_count >= quiz.pass_percent * attempt.total_questions) else 'weak'
                reason = 'quiz_passed' if state == 'mastered' else 'low_quiz_score'
                attempts.append(str(attempt.id))
            elif db.scalar(select(QuizAttempt.id).join(QuizVersion).where(
                    QuizAttempt.enrollment_id == enrollment.id, QuizVersion.topic_id == topic.id,
                    QuizAttempt.status == 'completed').limit(1)):
                reason = 'content_changed'
        states[str(topic.id)] = dict(topic_id=str(topic.id), topic_code=topic.code, title=topic.title,
            order_index=topic.order_index, state=state, score_percent=score, reason=reason,
            attempt_id=str(attempt.id) if attempt else None, quiz_version_id=str(quiz.id) if available else None)
    inputs = {'rules_version': 'path_rules_v1', 'content_revision': course.content_revision, 'input_attempt_ids': sorted(attempts),
              'topic_reasons': {key: item['reason'] for key, item in states.items()}}
    digest = hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()
    old = db.scalar(select(LearningPath).where(LearningPath.enrollment_id == enrollment.id, LearningPath.input_hash == digest))
    if old:
        return path_output(old)
    prereqs = {key: [] for key in states}
    for edge in db.scalars(select(TopicPrerequisite).where(TopicPrerequisite.course_id == course.id)):
        prereqs[str(edge.topic_id)].append(str(edge.prerequisite_topic_id))
    for values in prereqs.values():
        values.sort(key=lambda key: states[key]['order_index'])
    steps, visited, warnings = [], set(), []

    def visit(key, prerequisite=False):
        if key in visited:
            return
        visited.add(key)
        item = states[key]
        if item['state'] == 'mastered':
            return
        if item['state'] == 'not_available':
            if prerequisite:
                warnings.append({'topic_id': key, 'reason': 'prerequisite_unavailable'})
            return
        for dependency in prereqs[key]:
            visit(dependency, True)
        materials = db.execute(select(TopicMaterial, DocumentVersion, Document)
            .join(DocumentVersion, DocumentVersion.id == TopicMaterial.document_version_id)
            .join(Document, Document.id == DocumentVersion.document_id)
            .where(TopicMaterial.topic_id == UUID(key), Document.status == 'published', DocumentVersion.status == 'ready')
            .order_by(TopicMaterial.order_index)).all()
        steps.append({**item, 'position': len(steps) + 1, 'state_at_generation': item['state'],
            'reason': 'unassessed_prerequisite' if prerequisite and item['state'] == 'not_assessed' else item['reason'],
            'prerequisite_topic_ids': prereqs[key], 'materials': [dict(document_version_id=str(v.id),
                title=d.title, document_code=d.code, page_start=m.page_start, page_end=m.page_end) for m, v, d in materials],
            'actions': ['read_material', 'take_quiz'] if materials else ['take_quiz']})

    weak = sorted((key for key, item in states.items() if item['state'] == 'weak'),
                  key=lambda key: (states[key]['score_percent'], states[key]['order_index']))
    for key in weak:
        visit(key)
    for key, item in states.items():
        if item['state'] == 'not_assessed':
            visit(key)
    revision = (db.scalar(select(func.max(LearningPath.revision)).where(LearningPath.enrollment_id == enrollment.id)) or 0) + 1
    row = LearningPath(enrollment_id=enrollment.id, revision=revision, input_hash=digest, generated_at=utcnow(),
        snapshot={**inputs, 'topic_states': list(states.values()), 'steps': steps, 'warnings': warnings,
                  'unavailable_topics': [item for item in states.values() if item['state'] == 'not_available'],
                  'data_origin': run.data_origin})
    db.add(row)
    db.flush()
    return path_output(row)


def legacy_catalog_courses(q: Annotated[str, Query(max_length=160)] = '', category: Annotated[str, Query(max_length=64)] = '', level: Literal['', 'unspecified', 'beginner', 'intermediate', 'advanced'] = '', availability_filter: Annotated[Literal['all', 'accepting'], Query(alias='availability')] = 'all', sort: Literal['relevance', 'newest', 'title'] = 'newest', limit: Annotated[int, Query(ge=1, le=24)] = 12, offset: Annotated[int, Query(ge=0, le=100000)] = 0, db: Session = Depends(get_db)):
    query = select(CoursePublication, Course, User).join(Course, Course.id == CoursePublication.course_id).join(User, User.id == Course.owner_teacher_id).where(CoursePublication.status == 'published', User.is_active.is_(True))
    normalized = fold(q)
    if normalized:
        escaped = normalized.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
        query = query.where(CoursePublication.search_text.like('%'+escaped+'%', escape='\\'))
    if category:
        query = query.where(CoursePublication.category_code == category)
    if level:
        query = query.where(CoursePublication.snapshot['level'].astext == level)
    if availability_filter == 'accepting':
        count = select(func.count()).select_from(Enrollment).where(Enrollment.course_run_id == CourseRun.id, Enrollment.status == 'active').correlate(CourseRun).scalar_subquery()
        now = utcnow()
        exists = select(CourseRun.id).where(CourseRun.course_id == Course.id, CourseRun.listed.is_(True), CourseRun.data_origin == 'real', CourseRun.status == 'active', CourseRun.enrollment_mode.in_(['open','approval']), (CourseRun.opens_at.is_(None) | (CourseRun.opens_at <= now)), (CourseRun.closes_at.is_(None) | (CourseRun.closes_at > now)), (CourseRun.capacity.is_(None) | (count < CourseRun.capacity))).exists()
        query = query.where(exists)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    order = [CoursePublication.published_at.desc(), Course.id]
    if sort == 'title':
        order = [CoursePublication.sort_title, Course.id]
    elif sort == 'relevance' and normalized:
        order = [case((func.lower(Course.code) == normalized, 0), (CoursePublication.sort_title == normalized, 1), else_=2), CoursePublication.sort_title, Course.id]
    rows = db.execute(query.order_by(*order).limit(limit).offset(offset))
    return dict(items=[legacy_public_output(db, p, c, u) for p, c, u in rows], total=total, limit=limit, offset=offset)
