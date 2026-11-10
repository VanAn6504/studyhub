"""Isolated short practice; never changes official topic quiz results."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID, JSONB
revision = '0015_skill_practice'
down_revision = '0014_tutor_context'
branch_labels = depends_on = None

def upgrade():
    op.create_table('skill_practices',
        sa.Column('id', UUID(), primary_key=True),
        sa.Column('enrollment_id', UUID(), sa.ForeignKey('enrollments.id'), nullable=False),
        sa.Column('skill_id', UUID(), sa.ForeignKey('skills.id'), nullable=False),
        sa.Column('request_key', UUID(), nullable=False),
        sa.Column('question_ids', JSONB(), nullable=False),
        sa.Column('answers', JSONB(), nullable=False),
        sa.Column('graded_at', sa.DateTime(timezone=True)),
        sa.UniqueConstraint('enrollment_id', 'request_key'))

def downgrade():
    if op.get_bind().execute(sa.text('SELECT EXISTS(SELECT 1 FROM skill_practices)')).scalar():
        raise RuntimeError('Practice evidence exists; restore a matching backup.')
    op.drop_table('skill_practices')
