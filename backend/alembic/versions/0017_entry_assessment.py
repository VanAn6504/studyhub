"""Separate, optional entry diagnostics."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID,JSONB
revision='0017_entry_assessment'
down_revision='0016_quiz_deadline_history'
branch_labels=depends_on=None


def upgrade():
    op.create_table('entry_configs',
        sa.Column('id',UUID(),primary_key=True),
        sa.Column('course_run_id',UUID(),sa.ForeignKey('course_runs.id'),nullable=False),
        sa.Column('question_ids',JSONB(),nullable=False),
        sa.Column('created_at',sa.DateTime(timezone=True),nullable=False,server_default=sa.func.now()))
    op.create_index('ix_entry_config_run','entry_configs',['course_run_id','created_at'])
    op.create_table('entry_attempts',
        sa.Column('id',UUID(),primary_key=True),
        sa.Column('enrollment_id',UUID(),sa.ForeignKey('enrollments.id'),nullable=False),
        sa.Column('config_id',UUID(),sa.ForeignKey('entry_configs.id'),nullable=False),
        sa.Column('answers',JSONB(),nullable=False),
        sa.Column('graded_at',sa.DateTime(timezone=True)),
        sa.UniqueConstraint('enrollment_id','config_id'))


def downgrade():
    if op.get_bind().scalar(sa.text('SELECT EXISTS(SELECT 1 FROM entry_attempts)')):
        raise RuntimeError('Entry results exist. Preserve them before downgrade.')
    op.drop_table('entry_attempts')
    op.drop_index('ix_entry_config_run',table_name='entry_configs')
    op.drop_table('entry_configs')
