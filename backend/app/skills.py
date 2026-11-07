"""Owner-only skill authoring, protected by the existing resource and CSRF guards."""
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.courses import owner_course
from app.db import get_db
from app.errors import ApiError
from app.learning_models import Question, QuestionVersion
from app.models import Topic
from app.resources import version_access
from app.schemas import Code, Input, Title
from app.security import AuthContext, require_teacher
from app.skill_models import Skill, SkillMaterial, SkillPrerequisite, SkillQuestion

router = APIRouter(tags=['skills'])


class SkillInput(Input):
    code: Code
    title: Title


class SkillPages(Input):
    document_version_id: UUID
    page_start: Annotated[int, Field(strict=True, ge=1, le=2000)]
    page_end: Annotated[int, Field(strict=True, ge=1, le=2000)]

    @model_validator(mode='after')
    def ordered(self):
        if self.page_end < self.page_start:
            raise ValueError('Khoảng trang ngược.')
        return self


class MappingInput(Input):
    prerequisite_ids: Annotated[list[UUID], Field(max_length=100)] = []
    question_version_ids: Annotated[list[UUID], Field(max_length=1000)] = []
    materials: Annotated[list[SkillPages], Field(max_length=100)] = []

    @model_validator(mode='after')
    def unique(self):
        keys = [(item.document_version_id, item.page_start) for item in self.materials]
        if (len(set(self.prerequisite_ids)) != len(self.prerequisite_ids) or
                len(set(self.question_version_ids)) != len(self.question_version_ids) or len(set(keys)) != len(keys)):
            raise ValueError('Mapping bị trùng.')
        return self


def owned_topic(db, topic_id, user_id):
    topic = db.get(Topic, topic_id)
    if not topic:
        raise ApiError(404, 'TOPIC_NOT_FOUND', 'Không tìm thấy chủ đề.')
    return topic, owner_course(db, topic.course_id, user_id, lock=True)


def skill_output(db, skill):
    return dict(id=skill.id, course_id=skill.course_id, topic_id=skill.topic_id, code=skill.code, title=skill.title,
        prerequisite_ids=list(db.scalars(select(SkillPrerequisite.prerequisite_id).where(
            SkillPrerequisite.skill_id == skill.id).order_by(SkillPrerequisite.prerequisite_id))),
        question_version_ids=list(db.scalars(select(SkillQuestion.question_version_id).where(
            SkillQuestion.skill_id == skill.id).order_by(SkillQuestion.question_version_id))),
        materials=[dict(document_version_id=row.document_version_id, page_start=row.page_start, page_end=row.page_end)
                   for row in db.scalars(select(SkillMaterial).where(SkillMaterial.skill_id == skill.id).order_by(
                       SkillMaterial.document_version_id, SkillMaterial.page_start))])


@router.get('/courses/{course_id}/skills')
def list_skills(course_id: UUID, context: AuthContext = Depends(require_teacher), db: Session = Depends(get_db)):
    owner_course(db, course_id, context.user.id)
    return {'items': [skill_output(db, skill) for skill in db.scalars(
        select(Skill).where(Skill.course_id == course_id).order_by(Skill.code, Skill.id))]}


@router.post('/topics/{topic_id}/skills', status_code=201)
def create_skill(topic_id: UUID, body: SkillInput, context: AuthContext = Depends(require_teacher), db: Session = Depends(get_db)):
    topic, course = owned_topic(db, topic_id, context.user.id)
    if db.scalar(select(Skill.id).where(Skill.course_id == course.id, Skill.code == body.code)):
        raise ApiError(409, 'SKILL_CODE_EXISTS', 'Mã kỹ năng đã tồn tại trong học phần.')
    skill = Skill(topic_id=topic.id, course_id=course.id, **body.model_dump())
    db.add(skill)
    db.flush()
    course.content_revision += 1
    result = skill_output(db, skill)
    db.commit()
    return result


@router.patch('/skills/{skill_id}')
def edit_skill(skill_id: UUID, body: SkillInput, context: AuthContext = Depends(require_teacher), db: Session = Depends(get_db)):
    skill = db.get(Skill, skill_id)
    if not skill:
        raise ApiError(404, 'SKILL_NOT_FOUND', 'Không tìm thấy kỹ năng.')
    course = owner_course(db, skill.course_id, context.user.id, lock=True)
    db.refresh(skill)
    if db.scalar(select(Skill.id).where(Skill.course_id == course.id, Skill.code == body.code, Skill.id != skill.id)):
        raise ApiError(409, 'SKILL_CODE_EXISTS', 'Mã kỹ năng đã tồn tại trong học phần.')
    if skill.code != body.code or skill.title != body.title:
        skill.code, skill.title = body.code, body.title
        course.content_revision += 1
    result = skill_output(db, skill)
    db.commit()
    return result


@router.put('/skills/{skill_id}/mapping')
def set_mapping(skill_id: UUID, body: MappingInput, context: AuthContext = Depends(require_teacher), db: Session = Depends(get_db)):
    skill = db.get(Skill, skill_id)
    if not skill:
        raise ApiError(404, 'SKILL_NOT_FOUND', 'Không tìm thấy kỹ năng.')
    course = owner_course(db, skill.course_id, context.user.id, lock=True)
    valid = set(db.scalars(select(Skill.id).where(Skill.course_id == course.id)))
    if not set(body.prerequisite_ids).issubset(valid) or skill.id in body.prerequisite_ids:
        raise ApiError(422, 'SKILL_PREREQUISITE_INVALID', 'Kỹ năng tiên quyết phải khác kỹ năng này và cùng học phần.')
    edges = {key: [] for key in valid}
    for source, target in db.execute(select(SkillPrerequisite.skill_id, SkillPrerequisite.prerequisite_id).where(
            SkillPrerequisite.skill_id.in_(valid))):
        edges[source].append(target)
    edges[skill.id] = body.prerequisite_ids
    visiting, visited = set(), set()
    def visit(key):
        if key in visiting:
            raise ApiError(422, 'SKILL_CYCLE', 'Quan hệ kỹ năng tiên quyết tạo chu trình.')
        if key in visited:
            return
        visiting.add(key)
        for dependency in edges[key]:
            visit(dependency)
        visiting.remove(key)
        visited.add(key)
    for key in edges:
        visit(key)
    questions = set(db.scalars(select(QuestionVersion.id).join(Question).where(
        Question.topic_id == skill.topic_id, QuestionVersion.id.in_(body.question_version_ids))))
    if questions != set(body.question_version_ids):
        raise ApiError(422, 'SKILL_QUESTION_INVALID', 'Câu hỏi phải thuộc đúng chủ đề của kỹ năng.')
    for pages in body.materials:
        version, _ = version_access(db, pages.document_version_id, course.id)
        if pages.page_end > version.page_count:
            raise ApiError(422, 'SKILL_PAGE_INVALID', 'Trang mapping vượt giới hạn PDF.')
    old = skill_output(db, skill)
    new_questions = sorted(body.question_version_ids)
    new_materials = sorted((row.document_version_id, row.page_start, row.page_end) for row in body.materials)
    old_materials = sorted((row['document_version_id'], row['page_start'], row['page_end']) for row in old['materials'])
    if (sorted(body.prerequisite_ids) != old['prerequisite_ids'] or new_questions != old['question_version_ids']
            or new_materials != old_materials):
        for model in (SkillPrerequisite, SkillQuestion, SkillMaterial):
            db.execute(delete(model).where(model.skill_id == skill.id))
        db.add_all(SkillPrerequisite(skill_id=skill.id, prerequisite_id=key) for key in body.prerequisite_ids)
        db.add_all(SkillQuestion(skill_id=skill.id, question_version_id=key) for key in body.question_version_ids)
        db.add_all(SkillMaterial(skill_id=skill.id, **pages.model_dump()) for pages in body.materials)
        course.content_revision += 1
        db.flush()
    result = skill_output(db, skill)
    db.commit()
    return result
