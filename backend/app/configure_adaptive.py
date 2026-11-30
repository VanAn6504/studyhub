"""Apply reviewed course skills and question banks atomically; default is rollback."""
import argparse
import json
from pathlib import Path
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_engine
from app.learning_models import Document, DocumentVersion, Question, QuestionVersion, QuizItem, QuizVersion
from app.models import Course, Topic
from app.question_import import prepare, signature
from app.skill_models import Skill, SkillMaterial, SkillPrerequisite, SkillQuestion
from app.skills import MappingInput


def configure_courses(db, paths):
    reports = []
    for path in sorted(map(Path, paths)):
        profile = json.loads(path.read_text(encoding="utf-8"))
        if profile.get("schema_version") != 1:
            raise ValueError("Unsupported adaptive configuration version.")
        course = db.scalar(select(Course).where(Course.code == profile["course_code"]).with_for_update())
        if not course:
            raise ValueError(f"Course not found: {profile['course_code']}")
        topics = {t.code: t for t in db.scalars(select(Topic).where(Topic.course_id == course.id))}
        documents = {}
        for document, version in db.execute(select(Document, DocumentVersion).join(DocumentVersion).where(
                Document.course_id == course.id, Document.deleted_at.is_(None),
                Document.status == "published", DocumentVersion.status == "ready")
                .order_by(DocumentVersion.version.desc())):
            documents.setdefault(document.code, version)
        bank_path = path.parent / profile["question_bank"]
        bank = json.loads(bank_path.read_text(encoding="utf-8"))
        if bank["course_code"] != course.code:
            raise ValueError("Question bank belongs to another course.")
        current = {}
        signatures = {}
        for question, version in db.execute(select(Question, QuestionVersion).join(QuestionVersion).join(Topic)
                .where(Topic.course_id == course.id).order_by(QuestionVersion.version.desc())):
            if (question.topic_id, question.code) not in current:
                current[question.topic_id, question.code] = version
                signatures.setdefault((question.topic_id, signature(version)), version)
        report = dict(course=course.code, questions_added=0, skills_added=0, skills_updated=0,
                      mappings_added=0, prerequisites_added=0, drafts_added=0)
        resolved = {}
        by_topic = {}
        for raw in bank["questions"]:
            topic = topics.get(raw["topic_id"])
            if not topic:
                raise ValueError(f"Topic not found: {raw['topic_id']}")
            value = prepare(raw, documents)
            version = current.get((topic.id, value.code))
            if version and signature(version) != signature(value):
                raise ValueError(f"Existing question code has different content: {value.code}")
            version = version or signatures.get((topic.id, signature(value)))
            if not version:
                question = Question(id=uuid4(), topic_id=topic.id, code=value.code)
                version = QuestionVersion(id=uuid4(), question_id=question.id, version=1,
                    **value.model_dump(mode="json", exclude={"code"}))
                db.add(question)
                db.flush()
                db.add(version)
                current[topic.id, value.code] = version
                signatures[topic.id, signature(value)] = version
                report["questions_added"] += 1
            resolved[value.code] = version
            by_topic.setdefault(topic.id, []).append(version)
        skills = {s.code: s for s in db.scalars(select(Skill).where(Skill.course_id == course.id))}
        profile_codes = [item["code"] for item in profile["skills"]]
        if len(set(profile_codes)) != len(profile_codes):
            raise ValueError("Duplicate skill codes in profile.")
        for item in profile["skills"]:
            topic = topics.get(item["topic_code"])
            if not topic:
                raise ValueError(f"Skill topic not found: {item['topic_code']}")
            skill = skills.get(item["code"])
            if not skill and item.get("legacy_code"):
                skill = skills.get(item["legacy_code"])
            if skill and skill.topic_id != topic.id:
                raise ValueError(f"Existing skill belongs to another topic: {item['code']}")
            if not skill:
                skill = Skill(id=uuid4(), course_id=course.id, topic_id=topic.id,
                              code=item["code"], title=item["title"])
                db.add(skill)
                report["skills_added"] += 1
            elif skill.code != item["code"] or skill.title != item["title"]:
                skill.code, skill.title = item["code"], item["title"]
                report["skills_updated"] += 1
            skills[item["code"]] = skill
        db.flush()
        edges = {s.id: set() for s in skills.values()}
        for edge in db.scalars(select(SkillPrerequisite).where(SkillPrerequisite.skill_id.in_(edges))):
            edges[edge.skill_id].add(edge.prerequisite_id)
        for item in profile["skills"]:
            skill = skills[item["code"]]
            questions = [resolved[code] for code in item["question_codes"]]
            if len({q.question_id for q in questions}) < 3:
                raise ValueError(f"At least three logical questions required: {skill.code}")
            if any(db.get(Question, q.question_id).topic_id != skill.topic_id for q in questions):
                raise ValueError("Question mapping crosses topic.")
            pages = []
            for source in item["materials"]:
                version = documents[source["document_code"]]
                if source["page_end"] > version.page_count:
                    raise ValueError(f"PDF page out of range: {skill.code}")
                pages.append(dict(document_version_id=version.id, page_start=source["page_start"],
                                  page_end=source["page_end"]))
            prerequisites = [skills[code].id for code in item["prerequisites"]]
            body = MappingInput(question_version_ids=[q.id for q in questions],
                                prerequisite_ids=prerequisites, materials=pages)
            for key in body.question_version_ids:
                if not db.get(SkillQuestion, (skill.id, key)):
                    db.add(SkillQuestion(skill_id=skill.id, question_version_id=key))
                    report["mappings_added"] += 1
            for source in body.materials:
                key = (skill.id, source.document_version_id, source.page_start)
                old = db.get(SkillMaterial, key)
                if not old:
                    db.add(SkillMaterial(skill_id=skill.id, **source.model_dump()))
                    report["mappings_added"] += 1
                elif old.page_end != source.page_end:
                    old.page_end = source.page_end
                    report["mappings_added"] += 1
            for key in prerequisites:
                if key not in edges[skill.id]:
                    db.add(SkillPrerequisite(skill_id=skill.id, prerequisite_id=key))
                    edges[skill.id].add(key)
                    report["prerequisites_added"] += 1
        visited, visiting = set(), set()

        def visit(key):
            if key in visiting:
                raise ValueError("Skill prerequisites form a cycle.")
            if key in visited:
                return
            visiting.add(key)
            for prerequisite in edges[key]:
                visit(prerequisite)
            visiting.remove(key)
            visited.add(key)

        for key in edges:
            visit(key)
        # Stage missing assessments for teacher review; preserve published versions.
        for topic_id, versions in by_topic.items():
            existing = list(db.scalars(select(QuizVersion).where(QuizVersion.topic_id == topic_id)))
            bank_ids = {q.id for q in versions}
            items = {quiz.id: set(db.scalars(select(QuizItem.question_version_id).where(
                QuizItem.quiz_version_id == quiz.id))) for quiz in existing}
            if any(quiz.status in ('draft', 'published') and items[quiz.id] == bank_ids for quiz in existing):
                continue
            published_ids = set().union(*(items[q.id] for q in existing if q.status == 'published'))
            configured = [skills[item['code']] for item in profile['skills']
                          if topics[item['topic_code']].id == topic_id]
            if published_ids and all(len(set(db.scalars(select(QuestionVersion.question_id)
                    .join(SkillQuestion, SkillQuestion.question_version_id == QuestionVersion.id)
                    .where(SkillQuestion.skill_id == skill.id, QuestionVersion.id.in_(published_ids))))) >= 3
                    for skill in configured):
                continue
            quiz = QuizVersion(id=uuid4(), topic_id=topic_id,
                               version=max((q.version for q in existing), default=0) + 1, status="draft",
                               pass_percent=70, min_questions=3)
            db.add(quiz)
            db.flush()
            db.add_all(QuizItem(quiz_version_id=quiz.id, question_version_id=q.id, order_index=i)
                       for i, q in enumerate(versions, 1))
            report["drafts_added"] += 1
        if any(value for key, value in report.items() if key != "course"):
            course.content_revision += 1
        db.flush()
        reports.append(report)
    return reports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Commit configuration changes after validation.")
    parser.add_argument("--config", action="append", type=Path)
    args = parser.parse_args()
    content = Path("/content") if Path("/content").exists() else Path(__file__).resolve().parents[2] / "content"
    paths = args.config or sorted(content.glob("*/adaptive_skills.json"))
    if not paths:
        parser.error("No adaptive configuration found.")
    with Session(get_engine()) as db:
        try:
            reports = configure_courses(db, paths)
            if args.apply:
                db.commit()
            else:
                db.rollback()
            print(json.dumps(dict(applied=args.apply, courses=reports), ensure_ascii=False, indent=2))
        except Exception:
            db.rollback()
            raise


if __name__ == "__main__":
    main()
