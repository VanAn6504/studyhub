"""Add the administrator role, category visibility and append-only application audit log."""
from alembic import op
import sqlalchemy as sa

revision = '0019_admin'
down_revision = '0018_quiz_answer_visibility'
branch_labels = depends_on = None


def upgrade():
    op.drop_constraint('ck_users_role', 'users', type_='check')
    op.create_check_constraint('ck_users_role', 'users', "role IN ('teacher','student','admin')")
    op.add_column('categories', sa.Column('is_visible', sa.Boolean(), nullable=False, server_default=sa.true()))
    op.create_table('admin_events',
        sa.Column('id', sa.BigInteger(), primary_key=True),
        sa.Column('actor', sa.UUID(), sa.ForeignKey('users.id'), nullable=False),
        sa.Column('action', sa.Text(), nullable=False),
        sa.Column('target', sa.Text(), nullable=False),
        sa.Column('reason', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))


def downgrade():
    if op.get_bind().scalar(sa.text("select exists(select from users where role='admin') or exists(select from admin_events) or exists(select from categories where not is_visible)")):
        raise RuntimeError('Preserve administrator data before reverting.')
    op.drop_table('admin_events')
    op.drop_column('categories', 'is_visible')
    op.drop_constraint('ck_users_role', 'users', type_='check')
    op.create_check_constraint('ck_users_role', 'users', "role IN ('teacher','student')")
