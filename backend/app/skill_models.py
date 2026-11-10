"""Versioned skill mappings and immutable learner mastery snapshots."""
import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, Integer, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.models import Base


class Skill(Base):
    __tablename__ = 'skills'
    __table_args__ = (UniqueConstraint('course_id', 'code'),)
    id: Mapped[uuid.UUID] = mapped_column(UUID, primary_key=True, default=uuid.uuid4)
    course_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('courses.id'), nullable=False)
    topic_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('topics.id'), nullable=False)
    code: Mapped[str] = mapped_column(Text, nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)


class SkillPrerequisite(Base):
    __tablename__ = 'skill_prerequisites'
    __table_args__ = (CheckConstraint('skill_id <> prerequisite_id'),)
    skill_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('skills.id'), primary_key=True)
    prerequisite_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('skills.id'), primary_key=True)


class SkillQuestion(Base):
    __tablename__ = 'skill_questions'
    skill_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('skills.id'), primary_key=True)
    question_version_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('question_versions.id'), primary_key=True)


class SkillMaterial(Base):
    __tablename__ = 'skill_materials'
    __table_args__ = (CheckConstraint('page_start >= 1 AND page_end >= page_start AND page_end <= 2000'),)
    skill_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('skills.id'), primary_key=True)
    document_version_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('document_versions.id'), primary_key=True)
    page_start: Mapped[int] = mapped_column(Integer, primary_key=True)
    page_end: Mapped[int] = mapped_column(Integer, nullable=False)


class MasterySnapshot(Base):
    __tablename__ = 'mastery_snapshots'
    __table_args__ = (UniqueConstraint('enrollment_id', 'input_hash'), UniqueConstraint('enrollment_id', 'revision'))
    id: Mapped[uuid.UUID] = mapped_column(UUID, primary_key=True, default=uuid.uuid4)
    enrollment_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('enrollments.id'), nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False)
    input_hash: Mapped[str] = mapped_column(Text, nullable=False)
    algorithm_version: Mapped[str] = mapped_column(Text, nullable=False)
    snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class SkillPractice(Base):
    __tablename__ = 'skill_practices'
    __table_args__ = (UniqueConstraint('enrollment_id', 'request_key'),)
    id: Mapped[uuid.UUID] = mapped_column(UUID, primary_key=True, default=uuid.uuid4)
    enrollment_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('enrollments.id'), nullable=False)
    skill_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('skills.id'), nullable=False)
    request_key: Mapped[uuid.UUID] = mapped_column(UUID, nullable=False)
    question_ids: Mapped[list] = mapped_column(JSONB, nullable=False)
    answers: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    graded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
