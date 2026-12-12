"""Sample completion is transactional, version-preserving, scoped and repeatable."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from uuid import uuid4

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.complete_sample_courses import apply_plan, digest, plan_courses, summary
from app.errors import ApiError
from app.learning_models import Document, DocumentVersion, Question, QuestionVersion, QuizAttempt, QuizItem, QuizVersion, TopicMaterial
from app.models import Course, CourseRun, Enrollment, Topic, User
from app.security import utcnow
from app.skill_models import Skill, SkillMaterial, SkillQuestion


@pytest.fixture
def sample(seeded, database, tmp_path, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), 'pdf_storage_path', tmp_path / 'isolated-pdfs')
    with Session(database) as db:
        teacher = db.scalar(select(User).where(User.role == 'teacher'))
        student = db.scalar(select(User).where(User.role == 'student'))
        course = Course(code='SAMPLE_COMPLETION', title='Sample test', owner_teacher_id=teacher.id)
        db.add(course); db.flush()
        run = CourseRun(course_id=course.id, code='SAMPLE_TEST', course_run_start_date=date(2026, 10, 1), status='active', data_origin='real', timezone='Asia/Bangkok')
        doc = Document(course_id=course.id, code='PDF', title='Reviewed PDF', status='published')
        db.add_all([run, doc]); db.flush()
        version = DocumentVersion(document_id=doc.id, version=1, storage_key=uuid4().hex+'.pdf', original_filename='fixture.pdf', sha256='a'*64, page_count=5, byte_size=100, status='ready')
        enrollment = Enrollment(course_run_id=run.id, student_id=student.id, status='active')
        db.add_all([version, enrollment]); db.flush()
        topics = []; all_questions = []
        for index in range(2):
            topic = Topic(course_id=course.id, code='T'+str(index), title='Topic', order_index=index+1, objectives=[])
            db.add(topic); db.flush(); topics.append(topic)
            questions = []
            for number in range(6 if index == 0 else 3):
                q = Question(topic_id=topic.id, code='Q'+str(number)); db.add(q); db.flush()
                v = QuestionVersion(question_id=q.id, version=1, stem='Question '+str(number), options={'A':'One','B':'Two','C':'Three','D':'Four'}, correct_option='A', explanation='Fixture explanation', sources=[{'document_version_id':str(version.id),'pdf_page':1}])
                db.add(v); db.flush(); questions.append(v)
            skill = Skill(course_id=course.id, topic_id=topic.id, code='S'+str(index), title='Skill')
            db.add(skill); db.flush()
            db.add(SkillMaterial(skill_id=skill.id, document_version_id=version.id, page_start=1, page_end=3))
            db.add_all(SkillQuestion(skill_id=skill.id, question_version_id=q.id) for q in questions[-3:])
            all_questions.append(questions)
        old = QuizVersion(topic_id=topics[0].id, version=1, status='published', pass_percent=80, min_questions=3, published_at=utcnow())
        unrelated = QuizVersion(topic_id=topics[0].id, version=2, status='draft', pass_percent=70, min_questions=3)
        db.add_all([old, unrelated]); db.flush()
        items = [QuizItem(quiz_version_id=old.id, question_version_id=q.id, order_index=i) for i,q in enumerate(all_questions[0][:3],1)]
        db.add_all(items); db.flush()
        attempt = QuizAttempt(enrollment_id=enrollment.id, quiz_version_id=old.id, status='completed', answers={str(i.id):'A' for i in items}, correct_count=3, total_questions=3, completed_at=utcnow(), graded_at=utcnow())
        db.add(attempt)
        preserved = TopicMaterial(topic_id=topics[1].id, order_index=1, document_version_id=version.id, page_start=2, page_end=2)
        db.add(preserved); db.commit()
        return dict(course=course.id, topics=[t.id for t in topics], version=version.id,
                    skill=skill.id, old=old.id, draft=unrelated.id, attempt=attempt.id,
                    question=all_questions[0][-1].id)


def planned(db, publish=True):
    return plan_courses(db, ['SAMPLE_COMPLETION'], publish=publish)


def test_plan_is_genuinely_read_only(sample, database):
    with Session(database) as db:
        db.execute(text('SET TRANSACTION READ ONLY'))
        p = planned(db)
        assert db.scalar(text('SHOW transaction_read_only')) == 'on'
        s = summary(p)['courses'][0]
        assert s['quizzes_changed'] == 2 and s['topic_materials_added'] == 1
        assert s['questions_per_quiz'] == {'T0':6,'T1':3}
        assert not db.new and not db.dirty and not db.deleted


def test_publish_preserves_history_threshold_questions_and_existing_materials(sample, database):
    with Session(database) as db:
        original = db.get(QuizAttempt, sample['attempt'])
        answers = dict(original.answers)
        questions_before = db.scalar(select(func.count()).select_from(QuestionVersion))
        p = planned(db); apply_plan(db,p,digest(p)); db.commit()
        assert db.get(QuizVersion, sample['old']).status == 'retired'
        assert db.get(QuizVersion, sample['draft']).status == 'draft'
        current = db.scalar(select(QuizVersion).where(QuizVersion.topic_id==sample['topics'][0],QuizVersion.status=='published'))
        assert current.version == 3 and current.pass_percent == 80
        saved = db.get(QuizAttempt, sample['attempt'])
        assert saved.quiz_version_id == sample['old'] and saved.answers == answers
        assert (saved.correct_count,saved.total_questions,saved.status)==(3,3,'completed')
        assert db.scalar(select(func.count()).select_from(QuestionVersion)) == questions_before
        material = db.get(TopicMaterial,(sample['topics'][1],1))
        assert (material.page_start,material.page_end)==(2,2)
        revision=db.get(Course,sample['course']).content_revision
        second=planned(db); assert summary(second)['courses'][0]['quizzes_changed']==0
        apply_plan(db,second,digest(second)); db.commit()
        assert db.get(Course,sample['course']).content_revision==revision
        assert db.scalar(select(func.count()).select_from(QuizVersion).where(QuizVersion.topic_id.in_(sample['topics'])))==4


def test_draft_only_is_repeatable_without_retiring_published_quiz(sample,database):
    with Session(database) as db:
        p=planned(db,False);apply_plan(db,p,digest(p));db.commit()
        assert db.get(QuizVersion,sample['old']).status=='published'
        revision=db.get(Course,sample['course']).content_revision
        count=db.scalar(select(func.count()).select_from(QuizVersion))
        p=planned(db,False);apply_plan(db,p,digest(p));db.commit()
        assert db.scalar(select(func.count()).select_from(QuizVersion))==count
        assert db.get(Course,sample['course']).content_revision==revision


def test_stale_plan_and_wrong_digest_do_not_write(sample,database):
    with Session(database) as db:
        p=planned(db)
        with pytest.raises(ValueError,match='digest'):apply_plan(db,p,'bad')
        db.get(Course,sample['course']).content_revision+=1;db.commit()
        with pytest.raises(ValueError,match='changed'):apply_plan(db,p,digest(p))
        db.rollback()
        assert db.get(QuizVersion,sample['old']).status=='published'


@pytest.mark.parametrize('problem',['draft','page','cross_topic','versions'])
def test_invalid_source_and_mapping_abort_without_partial_changes(sample,database,problem):
    with Session(database) as db:
        if problem=='draft':db.get(Document,db.get(DocumentVersion,sample['version']).document_id).status='draft'
        elif problem=='page':db.get(DocumentVersion,sample['version']).page_count=1
        elif problem=='cross_topic':
            db.add(SkillQuestion(skill_id=sample['skill'],question_version_id=sample['question']))
        else:
            first=db.get(QuestionVersion,sample['question'])
            other=QuestionVersion(question_id=first.question_id,version=2,stem=first.stem,options=first.options,correct_option=first.correct_option,explanation=first.explanation,sources=first.sources)
            db.add(other);db.flush()
            target=db.scalar(select(Skill).where(Skill.topic_id==sample['topics'][0]))
            db.add(SkillQuestion(skill_id=target.id,question_version_id=other.id))
        db.commit()
        count=db.scalar(select(func.count()).select_from(QuizVersion))
        with pytest.raises((ValueError,ApiError)):planned(db)
        db.rollback()
        assert db.scalar(select(func.count()).select_from(QuizVersion))==count
        assert db.get(QuizVersion,sample['old']).status=='published'


def test_concurrent_apply_cannot_publish_twice(sample,database):
    with Session(database) as db:p=planned(db)
    def run():
        with Session(database) as db:
            try:apply_plan(db,p,digest(p));db.commit();return 'applied'
            except ValueError:db.rollback();return 'stale'
    with ThreadPoolExecutor(max_workers=2)as pool:results=list(pool.map(lambda _:run(),range(2)))
    assert sorted(results)==['applied','stale']
    with Session(database)as db:
        assert db.scalar(select(func.count()).select_from(QuizVersion).where(QuizVersion.topic_id.in_(sample['topics']),QuizVersion.status=='published'))==2


def test_demo_timelines_are_private_repeatable_and_leave_real_data_unchanged(sample,database):
    from app.configure_forecast_demo import plan_demo,apply_demo,SCENARIOS
    from app.learning_models import LearningEvent
    with Session(database)as db:
        dates={r.id:r.course_run_start_date for r in db.scalars(select(CourseRun).where(CourseRun.data_origin=='real'))}
        db.rollback();db.execute(text('SET TRANSACTION READ ONLY'))
        p=plan_demo(db,'SAMPLE_COMPLETION','student@example.com')
        assert len(p['scenarios'])==4 and sum(len(s['event_days'])for s in p['scenarios'])==23
        db.rollback();apply_demo(db,p,digest(p));db.commit()
        runs=list(db.scalars(select(CourseRun).where(CourseRun.code.in_(SCENARIOS))))
        assert len(runs)==4 and all(r.data_origin=='synthetic'and r.status=='closed'and not r.listed and r.enrollment_mode=='invite_only'for r in runs)
        assert dates=={r.id:r.course_run_start_date for r in db.scalars(select(CourseRun).where(CourseRun.data_origin=='real'))}
        events=db.scalar(select(func.count()).select_from(LearningEvent));assert events==23
        assert db.scalar(select(func.count()).select_from(QuizAttempt))==1
        p=plan_demo(db,'SAMPLE_COMPLETION','student@example.com');apply_demo(db,p,digest(p));db.commit()
        assert db.scalar(select(func.count()).select_from(LearningEvent))==events


@pytest.mark.parametrize('collision',['real_run','disabled_enrollment'])
def test_demo_refuses_real_run_collision_and_inactive_enrollment(sample,database,collision):
    from app.configure_forecast_demo import plan_demo,apply_demo
    with Session(database)as db:
        if collision=='real_run':
            db.add(CourseRun(course_id=sample['course'],code='DEMO_SUPPORT',course_run_start_date=date(2026,1,1),status='active',data_origin='real'))
            db.commit()
        else:
            p=plan_demo(db,'SAMPLE_COMPLETION','student@example.com');apply_demo(db,p,digest(p));db.commit()
            run=db.scalar(select(CourseRun).where(CourseRun.course_id==sample['course'],CourseRun.code=='DEMO_SUPPORT'))
            db.scalar(select(Enrollment).where(Enrollment.course_run_id==run.id)).status='inactive';db.commit()
        with pytest.raises(ValueError):plan_demo(db,'SAMPLE_COMPLETION','student@example.com')
