"""Entry diagnostics isolated from official quizzes, mastery evidence and paths."""
import uuid
from datetime import datetime
from typing import Literal
from fastapi import APIRouter,Depends
from pydantic import BaseModel,Field,ConfigDict
from sqlalchemy import select,ForeignKey,DateTime,UniqueConstraint,func
from sqlalchemy.dialects.postgresql import UUID,JSONB
from sqlalchemy.orm import Mapped,mapped_column,Session
from app.models import Base,Topic
from app.db import get_db
from app.security import get_auth,require_teacher,AuthContext,utcnow
from app.courses import owner_run
from app.quizzes import student_enrollment,quiz_items,check_sources
from app.paths import lock_enrollment
from app.learning_models import QuizVersion,QuestionVersion
from app.errors import ApiError

router=APIRouter(tags=['entry assessment'])


def observed_entry_result(db,enrollment_id,cutoff):
    """Read-only early evidence, not an OULAD-compatible feature or outcome label."""
    row=db.scalar(select(EntryAttempt).join(EntryConfig).where(
        EntryAttempt.enrollment_id==enrollment_id,EntryAttempt.graded_at < cutoff,
        EntryConfig.created_at < cutoff).order_by(EntryAttempt.graded_at.desc(),EntryAttempt.id.desc()).limit(1))
    if row is None:
        return None
    config=db.get(EntryConfig,row.config_id)
    questions=list(db.scalars(select(QuestionVersion).where(
        QuestionVersion.id.in_([uuid.UUID(k) for k in config.question_ids]))))
    return dict(question_count=len(questions),
        correct_count=sum(row.answers.get(str(q.id))==q.correct_option for q in questions),
        graded_at=row.graded_at)


class EntryConfig(Base):
    __tablename__='entry_configs'
    id:Mapped[uuid.UUID]=mapped_column(UUID,primary_key=True,default=uuid.uuid4)
    course_run_id:Mapped[uuid.UUID]=mapped_column(ForeignKey('course_runs.id'),nullable=False)
    question_ids:Mapped[list]=mapped_column(JSONB,nullable=False)
    created_at:Mapped[datetime]=mapped_column(DateTime(timezone=True),server_default=func.now())


class EntryAttempt(Base):
    __tablename__='entry_attempts'
    id:Mapped[uuid.UUID]=mapped_column(UUID,primary_key=True,default=uuid.uuid4)
    enrollment_id:Mapped[uuid.UUID]=mapped_column(ForeignKey('enrollments.id'),nullable=False)
    config_id:Mapped[uuid.UUID]=mapped_column(ForeignKey('entry_configs.id'),nullable=False)
    answers:Mapped[dict]=mapped_column(JSONB,nullable=False,default=dict)
    graded_at:Mapped[datetime|None]=mapped_column(DateTime(timezone=True))
    __table_args__=(UniqueConstraint('enrollment_id','config_id'),)


class Configure(BaseModel):
    model_config=ConfigDict(extra='forbid')
    quiz_version_id:uuid.UUID
    count:int=Field(default=5,ge=5,le=10)


class Answers(BaseModel):
    model_config=ConfigDict(extra='forbid')
    answers:dict[uuid.UUID,Literal['A','B','C','D']]=Field(max_length=10)


def configuration(db,run):
    return db.scalar(select(EntryConfig).where(EntryConfig.course_run_id==run.id)
                     .order_by(EntryConfig.created_at.desc(),EntryConfig.id.desc()).limit(1))


def output(db,row,course):
    config=db.get(EntryConfig,row.config_id)
    items=[]
    correct=0
    skill_results={}
    from app.skill_models import Skill,SkillQuestion
    mappings={}
    if row.graded_at:
        for key,skill in db.execute(select(SkillQuestion.question_version_id,Skill).join(Skill,
                Skill.id==SkillQuestion.skill_id).where(
                SkillQuestion.question_version_id.in_([uuid.UUID(k) for k in config.question_ids]),
                Skill.course_id==course)):
            mappings.setdefault(str(key),[]).append(skill)
    for key in config.question_ids:
        question=db.get(QuestionVersion,uuid.UUID(key))
        check_sources(db,question.sources,course,published=True)
        items.append(dict(id=key,stem=question.stem,options=question.options))
        correct+=row.answers.get(key)==question.correct_option
        if row.graded_at:
            for skill in mappings.get(key,[]):
                total=skill_results.setdefault(str(skill.id),dict(name=skill.title,total=0,correct=0))
                total['total']+=1
                total['correct']+=int(row.answers.get(key)==question.correct_option)
    return dict(id=row.id,items=items,answers=row.answers,graded_at=row.graded_at,
                correct_count=correct if row.graded_at else None,
                skill_results=list(skill_results.values()))


@router.get('/teaching/runs/{run_id}/entry-assessment')
def teacher_state(run_id:uuid.UUID,context:AuthContext=Depends(require_teacher),db:Session=Depends(get_db)):
    run,_=owner_run(db,run_id,context.user.id)
    quizzes=db.execute(select(QuizVersion,Topic).join(Topic).where(
        Topic.course_id==run.course_id,QuizVersion.status=='published')).all()
    config=configuration(db,run)
    return dict(configured=bool(config),options=[dict(id=q.id,title=t.title,
        count=len(quiz_items(db,q.id))) for q,t in quizzes])


@router.put('/teaching/runs/{run_id}/entry-assessment')
def configure(run_id:uuid.UUID,body:Configure,context:AuthContext=Depends(require_teacher),db:Session=Depends(get_db)):
    run,_=owner_run(db,run_id,context.user.id,lock=True)
    q=db.scalar(select(QuizVersion).join(Topic).where(QuizVersion.id==body.quiz_version_id,
        Topic.course_id==run.course_id,QuizVersion.status=='published'))
    if not q or run.data_origin!='real':
        raise ApiError(409,'ENTRY_NOT_AVAILABLE','Chọn quiz đã công bố của lớp thật.')
    questions=[question for _,question in quiz_items(db,q.id)][:body.count]
    if len(questions)!=body.count or len({x.question_id for x in questions})!=body.count:
        raise ApiError(422,'ENTRY_COUNT','Cần đủ câu hỏi khác nhau.')
    for item in questions:check_sources(db,item.sources,run.course_id,published=True)
    ids=[str(x.id) for x in questions]
    current=configuration(db,run)
    if not current or current.question_ids!=ids:
        db.add(EntryConfig(course_run_id=run.id,question_ids=ids))
    db.commit()
    return dict(configured=True)


@router.get('/course-runs/{run_id}/entry-assessment')
def state(run_id:uuid.UUID,context:AuthContext=Depends(get_auth),db:Session=Depends(get_db)):
    run,enrollment=student_enrollment(db,run_id,context)
    config=configuration(db,run)
    row=db.scalar(select(EntryAttempt).where(EntryAttempt.enrollment_id==enrollment.id,
        EntryAttempt.config_id==config.id)) if config else None
    return dict(configured=bool(config),attempt=output(db,row,run.course_id) if row else None)


@router.post('/course-runs/{run_id}/entry-assessment')
def start(run_id:uuid.UUID,context:AuthContext=Depends(get_auth),db:Session=Depends(get_db)):
    run,enrollment=student_enrollment(db,run_id,context,writing=True)
    lock_enrollment(db,run,enrollment)
    run,enrollment=student_enrollment(db,run_id,context,writing=True)
    config=configuration(db,run)
    if not config:raise ApiError(409,'ENTRY_NOT_READY','Giảng viên chưa mở đánh giá đầu kỳ.')
    row=db.scalar(select(EntryAttempt).where(EntryAttempt.enrollment_id==enrollment.id,
        EntryAttempt.config_id==config.id))
    if not row:
        row=EntryAttempt(enrollment_id=enrollment.id,config_id=config.id,answers={})
        db.add(row);db.flush()
    result=output(db,row,run.course_id)
    db.commit()
    return result


@router.post('/course-runs/{run_id}/entry-assessment/{attempt_id}/submit')
def submit(run_id:uuid.UUID,attempt_id:uuid.UUID,body:Answers,context:AuthContext=Depends(get_auth),db:Session=Depends(get_db)):
    run,enrollment=student_enrollment(db,run_id,context,writing=True)
    lock_enrollment(db,run,enrollment)
    run,enrollment=student_enrollment(db,run_id,context,writing=True)
    row=db.get(EntryAttempt,attempt_id)
    if not row or row.enrollment_id!=enrollment.id:raise ApiError(404,'ENTRY_NOT_FOUND','Không tìm thấy bài.')
    if not row.graded_at:
        config=db.get(EntryConfig,row.config_id)
        answers={str(k):v for k,v in body.answers.items()}
        if set(answers)!=set(config.question_ids):raise ApiError(422,'ENTRY_INCOMPLETE','Hãy trả lời đủ câu hỏi.')
        row.answers=answers;row.graded_at=utcnow()
    result=output(db,row,run.course_id)
    db.commit()
    return result
