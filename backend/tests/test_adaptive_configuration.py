import json

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.configure_adaptive import configure_courses
from app.learning_models import Question, QuizVersion
from app.models import Course
from app.skill_models import Skill, SkillPrerequisite
from test_learning import make_quiz, setup_content


def profile(tmp_path, topic, document):
    questions = []
    for i in range(3):
        questions.append(dict(id='CONFIG_Q' + str(i), topic_id=topic['code'],
            stem='Câu cấu hình ' + str(i), options=dict(A='Một', B='Hai', C='Ba', D='Bốn'),
            correct_option='A', explanation='Giải thích', points=1,
            sources=[dict(document_id=document['code'], pdf_page=1)]))
    (tmp_path / 'bank.json').write_text(json.dumps(dict(course_code='MOBILE_MULTIPLATFORM', questions=questions)))
    skills = [dict(code='CONFIG_' + str(i), title='Kỹ năng cấu hình ' + str(i), topic_code=topic['code'],
        question_codes=[q['id'] for q in questions], prerequisites=['CONFIG_0'] if i else [],
        materials=[dict(document_code=document['code'], page_start=1, page_end=2)]) for i in range(2)]
    path = tmp_path / 'skills.json'
    path.write_text(json.dumps(dict(schema_version=1, course_code='MOBILE_MULTIPLATFORM',
                                  question_bank='bank.json', skills=skills)))
    return path


def test_configuration_is_atomic_repeatable_and_keeps_published_quiz(client, seeded, database, tmp_path):
    headers, run, topics, document = setup_content(client, seeded)
    quiz = make_quiz(client, headers, topics[0], document['versions'][0]['id'])
    path = profile(tmp_path, topics[0], document)
    with Session(database) as db:
        first = configure_courses(db, [path])[0]
        assert first['questions_added'] == 3 and first['skills_added'] == 2
        assert first['drafts_added'] == 1
        db.commit()
        revision = db.scalar(select(Course.content_revision).where(Course.id == run['course_id']))
        second = configure_courses(db, [path])[0]
        assert all(value == 0 for key, value in second.items() if key != 'course')
        db.commit()
        assert db.scalar(select(Course.content_revision).where(Course.id == run['course_id'])) == revision
        assert db.get(QuizVersion, quiz['id']).status == 'published'
        assert db.scalar(select(func.count()).select_from(SkillPrerequisite)) == 1


def test_configuration_cycle_rolls_back_questions_and_skills(client, seeded, database, tmp_path):
    _, _, topics, document = setup_content(client, seeded)
    path = profile(tmp_path, topics[0], document)
    data = json.loads(path.read_text())
    data['skills'][0]['prerequisites'] = ['CONFIG_1']
    path.write_text(json.dumps(data))
    with Session(database) as db:
        with pytest.raises(ValueError, match='cycle'):
            configure_courses(db, [path])
        db.rollback()
        assert db.scalar(select(func.count()).select_from(Skill)) == 0
        assert db.scalar(select(func.count()).select_from(Question)) == 0
