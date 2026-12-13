"""Keep answer keys private unless the owner opts in for this quiz version."""
from alembic import op
import sqlalchemy as sa

revision = '0018_quiz_answer_visibility'
down_revision = '0017_entry_assessment'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('quiz_versions', sa.Column('show_answers', sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    op.drop_column('quiz_versions', 'show_answers')
