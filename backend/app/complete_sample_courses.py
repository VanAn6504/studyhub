"""Complete existing sample courses without rewriting questions, attempts or PDFs.

Default: a genuinely read-only plan. Applying requires its exact digest; live
databases additionally require --allow-existing-database and an operator backup.
"""
import argparse
import hashlib
import json
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.db import get_engine
from app.learning_models import Document, DocumentVersion, Question, QuestionVersion, QuizItem, QuizVersion, TopicMaterial
from app.models import Course, Topic
from app.quizzes import check_sources
from app.security import utcnow
from app.skill_models import Skill, SkillMaterial, SkillQuestion

SAMPLE_CODES = ('AI_ML_DEMO', 'MACHINE_LEARNING', 'MOBILE_MULTIPLATFORM')


def digest(plan):
    return hashlib.sha256(json.dumps(plan, sort_keys=True, default=str, separators=(',', ':')).encode()).hexdigest()


def plan_courses(db, codes=SAMPLE_CODES, publish=False):
    plans = []
    for code in sorted(set(codes)):
        course = db.scalar(select(Course).where(Course.code == code))
        if not course:
            raise ValueError(f'Course not found: {code}')
        record = dict(code=code, course_id=str(course.id), revision=course.content_revision, topics=[])
        for topic in db.scalars(select(Topic).where(Topic.course_id == course.id).order_by(Topic.order_index)):
            skills = list(db.scalars(select(Skill).where(Skill.topic_id == topic.id).order_by(Skill.code)))
            if not skills:
                raise ValueError(f'{code}/{topic.code}: no reviewed skills configured')
            materials = list(db.scalars(select(TopicMaterial).where(TopicMaterial.topic_id == topic.id).order_by(TopicMaterial.order_index)))
            additions = []
            for skill in skills:
                if skill.course_id != course.id:
                    raise ValueError(f'{code}/{skill.code}: skill belongs to another course')
                links = list(db.scalars(select(SkillMaterial).where(SkillMaterial.skill_id == skill.id)))
                if not links:
                    raise ValueError(f'{code}/{skill.code}: no PDF mapping')
                for link in links:
                    version = db.get(DocumentVersion, link.document_version_id)
                    document = db.get(Document, version.document_id) if version else None
                    if not document or document.course_id != course.id or document.deleted_at or document.status != 'published' or version.status != 'ready' or not 1 <= link.page_start <= link.page_end <= version.page_count:
                        raise ValueError(f'{code}/{skill.code}: PDF is unavailable or page range invalid')
                    if not materials:
                        additions.append((str(version.id), link.page_start, link.page_end))
            # Merge overlapping/adjacent ranges, without replacing existing links.
            merged = []
            for version, start, end in sorted(set(additions)):
                if merged and merged[-1][0] == version and start <= merged[-1][2] + 1:
                    merged[-1][2] = max(merged[-1][2], end)
                else:
                    merged.append([version, start, end])
            versions = list(db.execute(select(Question, QuestionVersion).join(QuestionVersion).where(
                Question.topic_id == topic.id).order_by(Question.code, QuestionVersion.version.desc())))
            chosen, logical = {}, {}
            for question, version in versions:
                logical[version.id] = question.id
                chosen.setdefault(question.id, version)
            required = {}
            coverage = {}
            for skill in skills:
                ids = list(db.scalars(select(SkillQuestion.question_version_id).where(SkillQuestion.skill_id == skill.id)))
                question_ids = set()
                for version_id in ids:
                    if version_id not in logical:
                        raise ValueError(f'{code}/{skill.code}: question mapping crosses topic')
                    qid = logical[version_id]
                    if qid in required and required[qid].id != version_id:
                        raise ValueError(f'{code}/{topic.code}: conflicting versions of one logical question')
                    required[qid] = db.get(QuestionVersion, version_id)
                    question_ids.add(qid)
                if len(question_ids) < 3:
                    raise ValueError(f'{code}/{skill.code}: fewer than three logical questions')
                coverage[skill.code] = len(question_ids)
            quizzes = list(db.scalars(select(QuizVersion).where(QuizVersion.topic_id == topic.id).order_by(QuizVersion.version.desc())))
            published = next((q for q in quizzes if q.status == 'published'), None)
            old_items = list(db.scalars(select(QuizItem).where(QuizItem.quiz_version_id == published.id).order_by(QuizItem.order_index))) if published else []
            for item in old_items:
                qid = logical.get(item.question_version_id)
                if qid is None:
                    raise ValueError(f'{code}/{topic.code}: published item crosses topic')
                if qid in required and required[qid].id != item.question_version_id:
                    raise ValueError(f'{code}/{topic.code}: published and mapped versions conflict; review manually')
                chosen[qid] = db.get(QuestionVersion, item.question_version_id)
            chosen.update(required)
            ids = [str(item.question_version_id) for item in old_items]
            ids.extend(str(v.id) for v in chosen.values() if str(v.id) not in ids)
            if not 3 <= len(ids) <= 100 or len(ids) != len(chosen):
                raise ValueError(f'{code}/{topic.code}: quiz must contain 3–100 distinct logical questions')
            for value in chosen.values():
                if not value.sources:
                    raise ValueError(f'{code}/{topic.code}: a question has no reviewed PDF source')
                check_sources(db, value.sources, course.id, published=True)
            pass_percent = published.pass_percent if published else 70
            changed = not published or set(ids) != {str(i.question_version_id) for i in old_items}
            draft = None
            if changed:
                for quiz in quizzes:
                    if quiz.status == 'draft' and quiz.pass_percent == pass_percent and quiz.min_questions == 3:
                        items = set(str(x) for x in db.scalars(select(QuizItem.question_version_id).where(QuizItem.quiz_version_id == quiz.id)))
                        if items == set(ids):
                            draft = quiz
                            break
            record['topics'].append(dict(code=topic.code, topic_id=str(topic.id), materials_added=merged,
                current_quiz_id=str(published.id) if published else None,
                draft_id=str(draft.id) if draft else None, question_version_ids=ids,
                quiz_change=changed, new_quiz=changed and draft is None,
                next_version=max([q.version for q in quizzes] or [0]) + 1,
                pass_percent=pass_percent, skill_coverage=coverage))
        plans.append(record)
    return dict(schema_version=1, publish=publish, courses=plans)


def apply_plan(db, plan, expected_digest):
    if digest(plan) != expected_digest:
        raise ValueError('Plan digest does not match')
    codes = [c['code'] for c in plan['courses']]
    # Same lock order as planning; prevent concurrent publishers/configurators.
    list(db.scalars(select(Course).where(Course.code.in_(codes)).order_by(Course.code).with_for_update()))
    fresh = plan_courses(db, codes, publish=plan['publish'])
    if digest(fresh) != expected_digest:
        raise ValueError('Course content changed; create and review a fresh plan')
    for course_plan in fresh['courses']:
        changed = False
        for topic in course_plan['topics']:
            tid = UUID(topic['topic_id'])
            for order, (version, start, end) in enumerate(topic['materials_added'], 1):
                db.add(TopicMaterial(topic_id=tid, order_index=order, document_version_id=UUID(version), page_start=start, page_end=end))
                changed = True
            if not topic['quiz_change']:
                continue
            quiz = db.get(QuizVersion, UUID(topic['draft_id'])) if topic['draft_id'] else None
            if not quiz:
                quiz = QuizVersion(topic_id=tid, version=topic['next_version'], status='draft', pass_percent=topic['pass_percent'], min_questions=3)
                db.add(quiz); db.flush()
                db.add_all(QuizItem(quiz_version_id=quiz.id, question_version_id=UUID(qid), order_index=i)
                           for i, qid in enumerate(topic['question_version_ids'], 1))
                changed = True
            if fresh['publish']:
                if topic['current_quiz_id']:
                    db.get(QuizVersion, UUID(topic['current_quiz_id'])).status = 'retired'
                    db.flush()
                quiz.status = 'published'; quiz.published_at = utcnow(); changed = True
        if changed:
            db.get(Course, UUID(course_plan['course_id'])).content_revision += 1
    db.flush()


def summary(plan):
    return dict(plan_sha256=digest(plan), publish=plan['publish'], courses=[dict(code=c['code'],
        topics=len(c['topics']), topic_materials_added=sum(len(t['materials_added']) for t in c['topics']),
        quizzes_changed=sum(t['quiz_change'] for t in c['topics']),
        new_quizzes=sum(t['new_quiz'] for t in c['topics']),
        questions_per_quiz={t['code']:len(t['question_version_ids']) for t in c['topics']}) for c in plan['courses']])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--course-code', action='append')
    parser.add_argument('--publish', action='store_true')
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--expect-plan-sha256')
    parser.add_argument('--allow-existing-database', action='store_true', help='Operator confirms the live data plan and synchronized DB/PDF backup.')
    args = parser.parse_args()
    engine = get_engine()
    if args.apply and (not args.expect_plan_sha256 or (not (make_url(engine.url).database or '').endswith('_test') and not args.allow_existing_database)):
        parser.error('Applying requires the reviewed plan digest and a _test database, or explicit --allow-existing-database after backup')
    with Session(engine) as db:
        if not args.apply:
            db.execute(text('SET TRANSACTION READ ONLY'))
        plan = plan_courses(db, args.course_code or SAMPLE_CODES, args.publish)
        if args.apply:
            apply_plan(db, plan, args.expect_plan_sha256); db.commit()
        else:
            db.rollback()
        print(json.dumps(dict(applied=args.apply, **summary(plan)), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
