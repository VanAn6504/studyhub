"""Optional verified tutor context; preserve legacy turns and their citations."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = '0014_tutor_context'
down_revision = '0013_adaptive_skills'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('chat_turns', sa.Column('tutor_context', JSONB(), nullable=False, server_default='{}'))
    for check in sa.inspect(op.get_bind()).get_check_constraints('chat_turns'):
        if 'status' in check['sqltext']:
            op.drop_constraint(check['name'], 'chat_turns', type_='check')
    op.create_check_constraint('ck_chat_tutor_status', 'chat_turns',
                               "status IN ('pending','answered','insufficient_sources','provider_error','needs_clarification')")


def downgrade():
    # Do not silently delete conversational context or relabel clarification.
    if op.get_bind().execute(sa.text("SELECT EXISTS(SELECT 1 FROM chat_turns WHERE tutor_context <> '{}'::jsonb OR status = 'needs_clarification')")).scalar():
        raise RuntimeError('Tutor context exists; restore a matching backup instead of discarding it.')
    op.drop_constraint('ck_chat_tutor_status', 'chat_turns', type_='check')
    op.create_check_constraint('chat_turns_status_check', 'chat_turns',
                               "status IN ('pending','answered','insufficient_sources','provider_error')")
    op.drop_column('chat_turns', 'tutor_context')
