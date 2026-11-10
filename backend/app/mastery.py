"""mastery_rules_v1: latest graded evidence per logical question, never page views."""
import hashlib
import json
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.courses import Limit, Offset
from app.db import get_db
from app.learning_models import QuestionVersion, QuizAttempt, QuizItem
from app.models import Course
from app.paths import lock_enrollment
from app.quizzes import student_enrollment
from app.security import AuthContext, get_auth, utcnow
from app.skill_models import MasterySnapshot, Skill, SkillQuestion, SkillPractice

router = APIRouter(tags=['mastery'])
ALGORITHM = 'mastery_rules_v1'
MIN_QUESTIONS = 3
PASS_PERCENT = 80


def mastery_output(row):
    return {**row.snapshot, 'id': row.id, 'revision': row.revision, 'generated_at': row.generated_at,
            'algorithm_version': row.algorithm_version}


def ensure_mastery(db, run, enrollment):
    skills = db.scalars(select(Skill).where(Skill.course_id == run.course_id).order_by(Skill.code, Skill.id)).all()
    if not skills:
        return dict(id=None, revision=0, algorithm_version=ALGORITHM, generated_at=None,
                    skill_states=[], data_origin=run.data_origin)
    mappings = db.execute(select(SkillQuestion, QuestionVersion.question_id).join(QuestionVersion).where(
        SkillQuestion.skill_id.in_([skill.id for skill in skills]))).all()
    by_version = {}
    available = {skill.id: set() for skill in skills}
    for mapping, question_id in mappings:
        by_version.setdefault(mapping.question_version_id, []).append(mapping.skill_id)
        available[mapping.skill_id].add(question_id)
    evidence = {skill.id: {} for skill in skills}
    if by_version:
        rows = db.execute(select(QuizAttempt, QuizItem, QuestionVersion).join(
            QuizItem, QuizItem.quiz_version_id == QuizAttempt.quiz_version_id).join(
            QuestionVersion, QuestionVersion.id == QuizItem.question_version_id).where(
            QuizAttempt.enrollment_id == enrollment.id, QuizAttempt.status == 'completed',
            QuizAttempt.graded_at.is_not(None), QuestionVersion.id.in_(by_version)).order_by(
            QuizAttempt.graded_at.desc(), QuizAttempt.id.desc(), QuizItem.id))
        for attempt, item, version in rows:
            for skill_id in by_version[version.id]:
                if version.question_id in evidence[skill_id]:
                    continue
                evidence[skill_id][version.question_id] = dict(
                    question_id=str(version.question_id), question_version_id=str(version.id),
                    attempt_id=str(attempt.id), quiz_version_id=str(attempt.quiz_version_id), quiz_item_id=str(item.id),
                    graded_at=attempt.graded_at.isoformat(),
                    correct=attempt.answers.get(str(item.id)) == version.correct_option)
    for practice in db.scalars(select(SkillPractice).where(SkillPractice.enrollment_id == enrollment.id,
            SkillPractice.graded_at.is_not(None)).order_by(SkillPractice.graded_at.desc(), SkillPractice.id.desc())):
        for key in practice.question_ids:
            version = db.get(QuestionVersion, UUID(key))
            for skill_id in by_version.get(version.id, []):
                old = evidence[skill_id].get(version.question_id)
                if old and old['graded_at'] >= practice.graded_at.isoformat():
                    continue
                evidence[skill_id][version.question_id] = dict(question_id=str(version.question_id),
                    question_version_id=key, practice_id=str(practice.id), graded_at=practice.graded_at.isoformat(),
                    correct=practice.answers.get(key) == version.correct_option)
    states = []
    for skill in skills:
        values = sorted(evidence[skill.id].values(), key=lambda item: item['question_id'])
        count, correct = len(values), sum(item['correct'] for item in values)
        score = 100 * correct / count if count >= MIN_QUESTIONS else None
        state = 'insufficient_evidence' if score is None else 'mastered' if score >= PASS_PERCENT else 'needs_review'
        states.append(dict(skill_id=str(skill.id), topic_id=str(skill.topic_id), code=skill.code, title=skill.title,
            state=state, score_percent=score, evidence_count=count, correct_count=correct,
            mapped_question_count=len(available[skill.id]), min_questions=MIN_QUESTIONS,
            evidence_quality='sufficient' if count >= MIN_QUESTIONS else 'insufficient',
            coverage_percent=round(100 * count / len(available[skill.id]), 1) if available[skill.id] else None,
            evidence=values))
    snapshot = dict(skill_states=states, data_origin=run.data_origin, pass_percent=PASS_PERCENT,
                    evidence_schema_version=2, evidence_policy='latest_graded_logical_question_quiz_or_practice',
                    content_revision=db.get(Course, run.course_id).content_revision)
    digest = hashlib.sha256(json.dumps({'algorithm': ALGORITHM, **snapshot}, sort_keys=True).encode()).hexdigest()
    cached = db.scalar(select(MasterySnapshot).where(MasterySnapshot.enrollment_id == enrollment.id,
                                                   MasterySnapshot.input_hash == digest))
    if cached:
        return mastery_output(cached)
    revision = (db.scalar(select(func.max(MasterySnapshot.revision)).where(
        MasterySnapshot.enrollment_id == enrollment.id)) or 0) + 1
    row = MasterySnapshot(enrollment_id=enrollment.id, revision=revision, input_hash=digest,
                         algorithm_version=ALGORITHM, snapshot=snapshot, generated_at=utcnow())
    db.add(row)
    db.flush()
    return mastery_output(row)


@router.get('/course-runs/{run_id}/mastery')
def read_mastery(run_id: UUID, context: AuthContext = Depends(get_auth), db: Session = Depends(get_db)):
    run, enrollment = student_enrollment(db, run_id, context)
    lock_enrollment(db, run, enrollment)
    run, enrollment = student_enrollment(db, run_id, context)
    result = ensure_mastery(db, run, enrollment)
    db.commit()
    return result


@router.get('/course-runs/{run_id}/mastery/history')
def mastery_history(run_id: UUID, limit: Limit = 20, offset: Offset = 0,
                    context: AuthContext = Depends(get_auth), db: Session = Depends(get_db)):
    _, enrollment = student_enrollment(db, run_id, context)
    query = select(MasterySnapshot).where(MasterySnapshot.enrollment_id == enrollment.id)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    items = db.scalars(query.order_by(MasterySnapshot.revision.desc()).limit(limit).offset(offset))
    return dict(items=[mastery_output(row) for row in items], total=total, limit=limit, offset=offset)
