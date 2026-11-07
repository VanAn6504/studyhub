"""Skills, versioned source mappings and mastery history. Existing data is preserved."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID

revision = '0013_adaptive_skills'
down_revision = '0012_class_progress'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('skills',
        sa.Column('id', UUID(), primary_key=True),
        sa.Column('course_id', UUID(), sa.ForeignKey('courses.id'), nullable=False),
        sa.Column('topic_id', UUID(), sa.ForeignKey('topics.id'), nullable=False),
        sa.Column('code', sa.Text(), nullable=False), sa.Column('title', sa.Text(), nullable=False),
        sa.UniqueConstraint('course_id', 'code'))
    op.create_table('skill_prerequisites',
        sa.Column('skill_id', UUID(), sa.ForeignKey('skills.id'), primary_key=True),
        sa.Column('prerequisite_id', UUID(), sa.ForeignKey('skills.id'), primary_key=True),
        sa.CheckConstraint('skill_id <> prerequisite_id'))
    op.create_table('skill_questions',
        sa.Column('skill_id', UUID(), sa.ForeignKey('skills.id'), primary_key=True),
        sa.Column('question_version_id', UUID(), sa.ForeignKey('question_versions.id'), primary_key=True))
    op.create_table('skill_materials',
        sa.Column('skill_id', UUID(), sa.ForeignKey('skills.id'), primary_key=True),
        sa.Column('document_version_id', UUID(), sa.ForeignKey('document_versions.id'), primary_key=True),
        sa.Column('page_start', sa.Integer(), primary_key=True), sa.Column('page_end', sa.Integer(), nullable=False),
        sa.CheckConstraint('page_start >= 1 AND page_end >= page_start AND page_end <= 2000'))
    op.create_table('mastery_snapshots',
        sa.Column('id', UUID(), primary_key=True),
        sa.Column('enrollment_id', UUID(), sa.ForeignKey('enrollments.id'), nullable=False),
        sa.Column('revision', sa.Integer(), nullable=False), sa.Column('input_hash', sa.Text(), nullable=False),
        sa.Column('algorithm_version', sa.Text(), nullable=False), sa.Column('snapshot', JSONB(), nullable=False),
        sa.Column('generated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint('enrollment_id', 'input_hash'), sa.UniqueConstraint('enrollment_id', 'revision'))


def downgrade():
    if op.get_bind().scalar(sa.text('SELECT EXISTS (SELECT 1 FROM skills) OR EXISTS (SELECT 1 FROM mastery_snapshots)')):
        raise RuntimeError('Back up and migrate adaptive learning data before downgrading.')
    for table in ('mastery_snapshots', 'skill_materials', 'skill_questions', 'skill_prerequisites', 'skills'):
        op.drop_table(table)
