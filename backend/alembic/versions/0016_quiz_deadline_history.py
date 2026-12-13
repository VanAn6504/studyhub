"""Preserve known deadline state from migration time, never invent earlier history."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID

revision = '0016_quiz_deadline_history'
down_revision = '0015_skill_practice'
branch_labels = depends_on = None


def upgrade():
    op.add_column('class_quiz_deadlines', sa.Column('required', sa.Boolean(), nullable=False, server_default=sa.true()))
    op.create_table('quiz_deadline_changes',
        sa.Column('id', UUID(), primary_key=True),
        sa.Column('course_run_id', UUID(), sa.ForeignKey('course_runs.id'), nullable=False),
        sa.Column('quiz_version_id', UUID(), sa.ForeignKey('quiz_versions.id'), nullable=False),
        sa.Column('changed_by', UUID(), sa.ForeignKey('users.id')),
        sa.Column('effective_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('due_at', sa.DateTime(timezone=True)),
        sa.Column('required', sa.Boolean(), nullable=False))
    op.create_index('ix_deadline_changes_asof', 'quiz_deadline_changes',
                    ['course_run_id','quiz_version_id','effective_at','id'])
    import uuid
    bind = op.get_bind()
    for row in bind.execute(sa.text('SELECT course_run_id,quiz_version_id,due_at,cancelled_at FROM class_quiz_deadlines')).mappings():
        bind.execute(sa.text("""INSERT INTO quiz_deadline_changes
            (id,course_run_id,quiz_version_id,effective_at,due_at,required)
            VALUES (:id,:run,:quiz,clock_timestamp(),:due,true)"""),
            dict(id=uuid.uuid4(),run=row['course_run_id'],quiz=row['quiz_version_id'],
                 due=row['due_at'] if row['cancelled_at'] is None else None))


def downgrade():
    if op.get_bind().scalar(sa.text('SELECT EXISTS(SELECT 1 FROM quiz_deadline_changes)')):
        raise RuntimeError('Deadline history exists. Preserve it before restoring the prior schema.')
    op.drop_table('quiz_deadline_changes')
    op.drop_column('class_quiz_deadlines','required')
