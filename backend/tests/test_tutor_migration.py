"""Round-trip legacy chat data on _test only; refuse lossy tutor downgrades."""
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.engine import make_url

from test_rag import corpus, provider, student_session
from test_rag_tutor import ask


def test_tutor_migration_preserves_legacy_chat_and_refuses_lossy_downgrade(client, seeded, corpus, provider, database):
    assert make_url(str(database.url)).database.endswith('_test')
    _, run, _, _, _ = corpus
    h, sid = student_session(client, seeded, run)
    answer = ask(client, h, sid, 'Row và Column khác nhau thế nào?')
    assert answer.status_code == 201
    # Simulate a legacy row, without deleting the answer/citations or enrollment.
    with database.begin() as db:
        db.execute(text("UPDATE chat_turns SET tutor_context='{}'::jsonb"))
    def fingerprint():
        with database.connect() as db:
            return db.scalar(text("SELECT md5(string_agg((to_jsonb(t)-'tutor_context')::text,'' ORDER BY id)) FROM chat_turns t"))
    before = fingerprint()
    config = Config(str(Path(__file__).resolve().parents[1] / 'alembic.ini'))
    try:
        command.downgrade(config, '0013_adaptive_skills')
        assert fingerprint() == before
        with database.connect() as db:
            assert db.scalar(text("SELECT count(*) FROM information_schema.columns WHERE table_name='chat_turns' AND column_name='tutor_context'")) == 0
    finally:
        command.upgrade(config, 'head')
    assert fingerprint() == before
    with database.connect() as db:
        assert db.scalar(text('SELECT tutor_context FROM chat_turns')) == {}
    history = client.get(f'/api/v1/chat-sessions/{sid}/messages').json()['items']
    assert history[0]['answer'] == answer.json()['answer'] and history[0]['citations'] == answer.json()['citations']
    assert ask(client, h, sid, 'Giải thích bài này').status_code == 201
    with pytest.raises(RuntimeError, match='Tutor context exists'):
        command.downgrade(config, '0013_adaptive_skills')
    with database.connect() as db:
        from alembic.script import ScriptDirectory
        assert db.scalar(text('SELECT version_num FROM alembic_version')) == ScriptDirectory.from_config(config).get_current_head()
