"""Three published, mapped, distinct logical questions; server grading and retry safety."""
from uuid import UUID
from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal
from sqlalchemy import select
from sqlalchemy.orm import Session
from app.db import get_db
from app.errors import ApiError
from app.security import AuthContext, get_auth, utcnow
from app.quizzes import student_enrollment, current_quiz, quiz_items
from app.paths import lock_enrollment
from app.skill_models import Skill, SkillPractice, SkillQuestion
from app.learning_models import QuestionVersion

router = APIRouter(tags=['skill practice'])


def select_practice_questions(questions, evidence):
    """Prioritize errors, unseen logical questions, then older correct evidence."""
    latest = {item['question_id']: item for item in evidence}
    positions = {q.id: index for index, q in enumerate(questions)}

    def priority(question):
        item = latest.get(str(question.question_id))
        if item is None:
            return (1, '', positions[question.id])
        return (2 if item['correct'] else 0, item['graded_at'], positions[question.id])

    return [str(q.id) for q in sorted(questions, key=priority)[:3]]

class Start(BaseModel):
    model_config = ConfigDict(extra='forbid')
    request_key: UUID
class Submit(BaseModel):
    model_config = ConfigDict(extra='forbid')
    answers: dict[UUID, Literal['A','B','C','D']] = Field(max_length=3)

def output(db, row):
    items = []
    for key in row.question_ids:
        q = db.get(QuestionVersion, UUID(key))
        item = dict(id=key, stem=q.stem, options=q.options)
        if row.graded_at:
            item.update(selected_option=row.answers.get(key), correct=row.answers.get(key) == q.correct_option,
                        explanation=q.explanation)
        items.append(item)
    return dict(id=row.id, skill_id=row.skill_id, graded_at=row.graded_at, items=items,
                correct_count=sum(x.get('correct', False) for x in items) if row.graded_at else None)

@router.post('/course-runs/{run_id}/skills/{skill_id}/practice')
def start(run_id: UUID, skill_id: UUID, body: Start, context: AuthContext=Depends(get_auth), db: Session=Depends(get_db)):
    run, enrollment = student_enrollment(db, run_id, context, writing=True)
    lock_enrollment(db, run, enrollment)
    run, enrollment = student_enrollment(db, run_id, context, writing=True)
    skill = db.get(Skill, skill_id)
    if not skill or skill.course_id != run.course_id:
        raise ApiError(404, 'SKILL_NOT_FOUND', 'Không tìm thấy kỹ năng.')
    row = db.scalar(select(SkillPractice).where(SkillPractice.enrollment_id == enrollment.id, SkillPractice.request_key == body.request_key))
    if row:
        if row.skill_id != skill_id:
            raise ApiError(409, 'PRACTICE_KEY_CONFLICT', 'Mã yêu cầu đã được dùng cho kỹ năng khác.')
        return output(db, row)
    quiz = current_quiz(db, skill.topic_id)
    mapped = set(db.scalars(select(SkillQuestion.question_version_id).where(SkillQuestion.skill_id == skill_id)))
    questions, seen = [], set()
    for _, q in quiz_items(db, quiz.id) if quiz else []:
        if q.id in mapped and q.question_id not in seen:
            seen.add(q.question_id)
            questions.append(q)
    if len(questions) < 3:
        raise ApiError(409, 'PRACTICE_NOT_AVAILABLE', 'Cần ít nhất 3 câu hỏi khác nhau gắn với kỹ năng trong quiz đang công bố.')
    from app.mastery import ensure_mastery
    mastery = ensure_mastery(db, run, enrollment)
    evidence = next(item['evidence'] for item in mastery['skill_states'] if item['skill_id'] == str(skill_id))
    row = SkillPractice(enrollment_id=enrollment.id, skill_id=skill_id, request_key=body.request_key,
                        question_ids=select_practice_questions(questions, evidence), answers={})
    db.add(row); db.flush()
    result = output(db, row)
    db.commit()
    return result

@router.post('/course-runs/{run_id}/skill-practices/{practice_id}/submit')
def submit(run_id: UUID, practice_id: UUID, body: Submit, context: AuthContext=Depends(get_auth), db: Session=Depends(get_db)):
    run, enrollment = student_enrollment(db, run_id, context, writing=True)
    lock_enrollment(db, run, enrollment)
    run, enrollment = student_enrollment(db, run_id, context, writing=True)
    row = db.get(SkillPractice, practice_id)
    if not row or row.enrollment_id != enrollment.id:
        raise ApiError(404, 'PRACTICE_NOT_FOUND', 'Không tìm thấy bài luyện tập.')
    if row.graded_at:
        return output(db, row)
    answers = {str(k): v for k,v in body.answers.items()}
    if set(answers) != set(row.question_ids):
        raise ApiError(422, 'PRACTICE_ANSWERS_INVALID', 'Hãy trả lời đủ 3 câu hỏi của bài luyện tập.')
    row.answers, row.graded_at = answers, utcnow()
    db.flush()
    from app.mastery import ensure_mastery
    from app.paths import ensure_path
    ensure_mastery(db, run, enrollment)
    ensure_path(db, run, enrollment)
    result = output(db, row)
    db.commit()
    return result
