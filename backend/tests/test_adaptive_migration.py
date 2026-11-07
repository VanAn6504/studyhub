"""Exercise migration preservation only inside the runner's isolated test database."""
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.engine import make_url

from app.config import get_settings
from test_guidance import complete
from test_learning import login, make_quiz, setup_content


def test_adaptive_migration_preserves_existing_records_and_guards_downgrade(client, seeded, database, tmp_path, monkeypatch):
    assert make_url(str(database.url)).database.endswith('_test')
    monkeypatch.setattr(get_settings(), 'pdf_storage_path', tmp_path / 'pdf')
    teacher, run, topics, doc = setup_content(client, seeded)
    quiz = make_quiz(client, teacher, topics[0], doc['versions'][0]['id'])
    complete(client, login(client, seeded, 'student'), run, topics[0], quiz)
    tables = ('course_runs', 'enrollments', 'document_versions', 'quiz_attempts', 'learning_paths', 'learning_events')
    def baseline():
        with database.connect() as conn:
            return {table: conn.scalar(text(
                f"SELECT md5(coalesce(string_agg(to_jsonb(t)::text,'' ORDER BY to_jsonb(t)::text),'')) FROM {table} t"
            )) for table in tables}
    before = baseline()
    config = Config(str(Path(__file__).resolve().parents[1] / 'alembic.ini'))
    try:
        command.downgrade(config, '0012_class_progress')
        assert baseline() == before
    finally:
        command.upgrade(config, 'head')
    assert baseline() == before
    teacher = login(client, seeded, 'teacher')
    response = client.post(f"/api/v1/topics/{topics[0]['id']}/skills", headers=teacher,
                           json={'code': 'MIGRATION', 'title': 'Migration fixture'})
    assert response.status_code == 201
    with pytest.raises(RuntimeError, match='Back up'):
        command.downgrade(config, '0012_class_progress')
    with database.connect() as conn:
        assert conn.scalar(text('SELECT version_num FROM alembic_version')) == ScriptDirectory.from_config(config).get_current_head()
        assert conn.scalar(text('SELECT count(*) FROM skills')) == 1
