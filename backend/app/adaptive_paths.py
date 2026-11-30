"""path_rules_v2 composes skill needs with the original topic/mastery rules."""
import hashlib
import json
from uuid import UUID

from sqlalchemy import func, select

from app.guidance_models import LearningPath
from app.learning_models import Document, DocumentVersion, QuestionVersion, QuizItem
from app.models import TopicPrerequisite
from app.skill_models import SkillMaterial, SkillPrerequisite, SkillQuestion

RULES = 'path_rules_v2'


def ensure_adaptive_path(db, run, enrollment, topic_path, mastery):
    from app.paths import path_output
    states = {item['skill_id']: item for item in mastery['skill_states']}
    if not states:
        return topic_path
    inputs = dict(rules_version=RULES, topic_path_id=str(topic_path['id']), mastery_id=str(mastery['id']),
                  practice_policy='adaptive_practice_v2')
    digest = hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()
    cached = db.scalar(select(LearningPath).where(LearningPath.enrollment_id == enrollment.id, LearningPath.input_hash == digest))
    if cached:
        return path_output(cached)
    ids = [UUID(key) for key in states]
    dependencies = {key: [] for key in states}
    for skill, prerequisite in db.execute(select(SkillPrerequisite.skill_id, SkillPrerequisite.prerequisite_id).where(
            SkillPrerequisite.skill_id.in_(ids))):
        dependencies[str(skill)].append(str(prerequisite))
    topic_states = {item['topic_id']: item for item in topic_path['topic_states']}
    skill_materials = {key: [] for key in states}
    for mapping, version, document in db.execute(select(SkillMaterial, DocumentVersion, Document).join(
            DocumentVersion, DocumentVersion.id == SkillMaterial.document_version_id).join(Document).where(
            SkillMaterial.skill_id.in_(ids), Document.status == 'published', Document.deleted_at.is_(None),
            DocumentVersion.status == 'ready').order_by(Document.code, DocumentVersion.version, SkillMaterial.page_start)):
        skill_materials[str(mapping.skill_id)].append(dict(document_version_id=str(version.id), title=document.title,
            document_code=document.code, page_start=mapping.page_start, page_end=mapping.page_end))
    question_ids = {key: set() for key in states}
    logical_questions = {}
    for skill, question, logical in db.execute(select(SkillQuestion.skill_id, SkillQuestion.question_version_id,
            QuestionVersion.question_id).join(QuestionVersion).where(SkillQuestion.skill_id.in_(ids))):
        question_ids[str(skill)].add(question)
        logical_questions[question] = logical
    quiz_ids = [UUID(item['quiz_version_id']) for item in topic_states.values() if item['quiz_version_id']]
    quiz_questions = {}
    if quiz_ids:
        for quiz, question in db.execute(select(QuizItem.quiz_version_id, QuizItem.question_version_id).where(
                QuizItem.quiz_version_id.in_(quiz_ids))):
            quiz_questions.setdefault(str(quiz), set()).add(question)
    for key, item in states.items():
        quiz = topic_states[item['topic_id']]['quiz_version_id']
        available = {logical_questions[q] for q in question_ids[key] & quiz_questions.get(quiz, set())}
        states[key] = {**item, 'practice_question_count': len(available), 'practice_available': len(available) >= 3}
    visited, steps = set(), []
    def visit(key, prerequisite=False):
        if key in visited:
            return
        visited.add(key)
        item = states[key]
        if item['state'] == 'mastered':
            return
        for dependency in sorted(dependencies[key], key=lambda key: states[key]['code']):
            visit(dependency, True)
        topic = topic_states[item['topic_id']]
        quiz = topic['quiz_version_id']
        quiz_available = bool(quiz and question_ids[key] & quiz_questions.get(quiz, set()))
        reason = ('skill_prerequisite' if prerequisite else
                  'skill_needs_review' if item['state'] == 'needs_review' else 'skill_insufficient')
        steps.append(dict(**item, topic_code=topic['topic_code'], reason=reason,
                          prerequisite_skill_ids=dependencies[key], materials=skill_materials[key],
                          quiz_version_id=quiz if quiz_available else None))
    for state in ('needs_review', 'insufficient_evidence'):
        for key, item in states.items():
            if item['state'] == state:
                visit(key)
    # Preserve topic prerequisite order even when skill priority changes the topic sequence.
    topic_dependencies = {key: [] for key in topic_states}
    for topic, prerequisite in db.execute(select(TopicPrerequisite.topic_id, TopicPrerequisite.prerequisite_topic_id).where(
            TopicPrerequisite.course_id == run.course_id)):
        topic_dependencies[str(topic)].append(str(prerequisite))
    original = {item['topic_id']: item for item in topic_path['steps']}
    selected, ordered = set(), []
    def add_topic(key, skill_step=None):
        if key in selected:
            return
        selected.add(key)
        for dependency in sorted(topic_dependencies[key], key=lambda key: topic_states[key]['order_index']):
            if topic_states[dependency]['state'] != 'mastered':
                add_topic(dependency)
        item = original.get(key)
        if skill_step:
            item = {**topic_states[key], 'reason': skill_step['reason'], 'materials': skill_step['materials'],
                    'quiz_version_id': skill_step['quiz_version_id'],
                    'prerequisite_topic_ids': topic_dependencies[key]}
        if item:
            ordered.append({**item, 'position': len(ordered) + 1})
    for item in steps:
        add_topic(item['topic_id'], item)
    for item in topic_path['steps']:
        add_topic(item['topic_id'])
    snapshot = {key: value for key, value in topic_path.items() if key not in ('id', 'revision', 'generated_at')}
    snapshot.update(inputs, steps=ordered, skill_steps=steps, skill_states=list(states.values()),
                    mastery_revision=mastery['revision'], mastery_algorithm=mastery['algorithm_version'])
    revision = (db.scalar(select(func.max(LearningPath.revision)).where(
        LearningPath.enrollment_id == enrollment.id)) or 0) + 1
    row = LearningPath(enrollment_id=enrollment.id, revision=revision, input_hash=digest, snapshot=snapshot)
    db.add(row)
    db.flush()
    return path_output(row)


def pathway_tiers(path):
    """Presentation policy only: leaves persisted v1/v2 ordering and mastery intact."""
    states = {x['skill_id']: x for x in path.get('skill_states', [])}
    steps = {x['skill_id']: x for x in path.get('skill_steps', [])}
    tiers = {key: [] for key in ('PREREQUISITES', 'WEAK_SKILLS', 'ADVANCED')}
    needed = set()
    for step in steps.values():
        for key in step.get('prerequisite_skill_ids', []):
            state = states.get(key)
            if state and (state.get('score_percent') is None or state['score_percent'] < 60):
                needed.add(key)
    for key, state in states.items():
        step = steps.get(key, {})
        dependencies = step.get('prerequisite_skill_ids', [])
        score = state.get('score_percent')
        if key in needed or (score is None and not dependencies):
            tier = 'PREREQUISITES'
        elif state['state'] != 'mastered':
            tier = 'WEAK_SKILLS'
        else:
            # No invented enrichment curriculum: mastered skills remain reviewable,
            # but the enrichment tier stays empty until explicit enrichment exists.
            continue
        tiers[tier].append({**state, **step, 'tier': tier})
    return dict(tiers=[dict(code=k, skills=v) for k, v in tiers.items()],
                policy='skill_tiers_v1', enrichment_available=False)
