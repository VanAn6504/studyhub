"""Verified learning context, not a new retrieval engine or a source of facts.

Never reads quiz tables. Old answers are conversational data, never evidence.
No client-controlled history, titles, roles, system prompts or source opt-ins.
"""
import re
from heapq import nsmallest
from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy import select

from app.errors import ApiError
from app.models import Course, Topic
from app.rag_models import ChatTurn
from app.rag_retrieval import normalize, retrieve_hybrid
from app.resources import version_access
from app.skill_models import Skill, SkillMaterial
from app.rag_question import exercise_has_statement, exercise_request, retrieval_question


def quiz_answer_request(question):
    value = normalize(question)
    return (any(word in value for word in ('dap an', 'answer key', 'giai ho', 'lam ho', 'giai quiz'))
            and any(word in value for word in ('quiz', 'kiem tra', 'chua nop', 'bai thi')))


def evidence_scope(value):
    # Deictic page references are scope constraints, not search keywords.
    # An explicit cross-source comparison must retain course-wide retrieval.
    page_reference = re.search(
        r'\b(?:(?:trang|slide) (?:nay|dang (?:doc|xem)|hien tai)|'
        r'(?:hinh|so do|bang|doan (?:code|ma)) nay|'
        r'(?:this|current) (?:page|slide|diagram|figure|table|code snippet))\b', value)
    cross_source = re.search(r'\b(?:so sanh|doi chieu|lien he|compare|comparison)\b', value)
    if page_reference and not cross_source:
        return 'page'
    if value in {'giai thich noi dung trang nay', 'giai thich trang nay',
                 'tom tat trang nay', 'tom tat noi dung trang nay'}:
        return 'page'
    if value in {'tom tat bai giang nay', 'tom tat tai lieu nay'}:
        return 'document'
    if value in {'tom tat chu de nay', 'tom tat chu de dang hoc',
                 'giai thich noi dung bai hoc'}:
        return 'topic'
    if value in {'tom tat nhung y chinh', 'cho minh mot cau hoi on tap',
                 'tao cau hoi on tap'}:
        return 'current'
    return None


def question_words(question):
    return ' '.join(re.sub(r'[^a-z0-9 ]', ' ', normalize(question)).split())


def intent(question):
    value = question_words(question)
    generic = {
        'giai thich bai nay', 'giai thich phan nay', 'giai thich trang nay',
        'tom tat chu de dang hoc', 'tom tat chu de nay', 'tom tat bai nay',
        'huong dan giai bai tap nay', 'huong dan bai tap nay',
    }
    followup = value in {'tai sao', 'tai sao lai nhu vay', 'vi sao lai nhu vay',
                         'cho vi du', 'cho vi du de hieu hon', 'giai thich ro hon', 'noi ro hon'} or bool(
                             re.match(r'^(?:vay|con|the|y do|phan tren|noi tren|nhu vay)(?: |$)', value))
    followup = followup or bool(re.match(
        r'^(?:cho (?:(?:minh|toi|em) )?(?:mot )?vi du de hieu hon|'
        r'tai sao lai nhu vay|vi sao lai nhu vay)(?: |$)', value)) or bool(re.fullmatch(
        r'(?:cho (?:(?:minh|toi|em) )?(?:mot )?vi du|'
        r'(?:giai thich ro hon|noi ro hon)(?: giup (?:minh|toi|em))?(?: duoc khong)?)', value))
    task = ('exercise' if exercise_request(question) else
            'summary' if 'tom tat' in value else
            'review' if 'cau hoi on tap' in value else
            'example' if 'vi du' in value else
            'comparison' if 'khac nhau' in value or 'so sanh' in value else 'explanation')
    return bool(evidence_scope(value)) or value in generic or followup or task == 'exercise', followup, task


def requested_context(body):
    return ({**({'skill_id': str(body.skill_id)} if body.skill_id else {}), 'document_version_id': str(body.document_version_id), 'pdf_page': body.pdf_page}
            if body.document_version_id else {})


@dataclass
class TutorPlan:
    snapshot: dict
    prompt: dict
    topic_id: object = None
    reading: dict = field(default_factory=dict)
    history: list = field(default_factory=list)
    clarification: str | None = None
    contextual: bool = False
    source_hashes: dict = field(default_factory=dict)


def checked_reading(db, course_id, reading):
    if not reading:
        return {}
    try:
        version, document = version_access(db, UUID(reading['document_version_id']), course_id, published=True)
        if not 1 <= reading['pdf_page'] <= version.page_count:
            raise ValueError()
    except (ApiError, ValueError, KeyError, TypeError):
        raise ApiError(422, 'CHAT_CONTEXT_INVALID', 'Trang PDF không còn hợp lệ trong học phần này. Hãy mở lại tài liệu.') from None
    return {'document_version_id': str(version.id), 'pdf_page': reading['pdf_page'],
            'title': document.title, 'version': version.version}


def resolve(db, course_id, session_id, body, source_loader, turn=None):
    contextual, followup, task = intent(body.message)
    saved = turn.tutor_context if turn and turn.tutor_context else None
    reading = checked_reading(db, course_id, requested_context(body))
    topic_id = body.topic_id
    scope = None
    if body.skill_id:
        skill = db.get(Skill, body.skill_id)
        if not skill or skill.course_id != course_id or topic_id != skill.topic_id or not reading:
            raise ApiError(422, 'CHAT_SKILL_INVALID', 'Kỹ năng hoặc tài liệu không phù hợp với ngữ cảnh học.')
        scope = db.scalar(select(SkillMaterial).where(SkillMaterial.skill_id == skill.id,
            SkillMaterial.document_version_id == body.document_version_id,
            SkillMaterial.page_start <= body.pdf_page, SkillMaterial.page_end >= body.pdf_page).order_by(SkillMaterial.page_start))
        if not scope:
            raise ApiError(422, 'CHAT_SKILL_INVALID', 'Khoảng trang không còn gắn với kỹ năng này.')
    query = select(ChatTurn).where(ChatTurn.chat_session_id == session_id,
                                   ChatTurn.status.in_(['answered', 'needs_clarification']))
    if turn:
        query = query.where(ChatTurn.id != turn.id)
    if saved is not None:
        query = query.where(ChatTurn.id.in_([UUID(value) for value in saved.get('history_turn_ids', [])]))
    previous = list(db.scalars(query.order_by(ChatTurn.created_at.desc(), ChatTurn.id.desc()).limit(6))) if contextual else []
    ids = {UUID(c['chunk_id']) for t in previous if t.status == 'answered' for c in t.citations}
    valid = {s['id']: s for s in source_loader(db, course_id, list(ids))} if ids else {}
    history = []
    for item in previous:
        if quiz_answer_request(item.question):
            continue
        if body.topic_id and item.topic_id and item.topic_id != body.topic_id:
            continue
        old_reading = (item.tutor_context or {}).get('resolved', {})
        if reading and item.status == 'answered' and not any(
                c['document_version_id'] == reading['document_version_id'] for c in item.citations):
            continue
        if reading and item.status == 'needs_clarification' and old_reading.get('document_version_id') != reading['document_version_id']:
            continue
        if item.status == 'answered' and (not item.citations or any(
                c['chunk_id'] not in valid or valid[c['chunk_id']]['source_hash'] != c['source_hash'] for c in item.citations)):
            continue
        if item.status == 'needs_clarification' and item.citations:
            continue
        if body.topic_id and item.topic_id != body.topic_id and item.status == 'answered' and not any(
                str(body.topic_id) in valid[c['chunk_id']].get('topic_ids', []) for c in item.citations):
            continue
        old_reading = (item.tutor_context or {}).get('resolved', {})
        if old_reading.get('document_version_id'):
            try:
                checked_reading(db, course_id, old_reading)
            except ApiError:
                continue
        history.append(item)
        if len(history) == 2:
            break
    # Retry refers to the original conversation, never newer turns.
    resolved = saved.get('resolved', {}) if saved is not None else {}
    if contextual and not reading and resolved.get('document_version_id'):
        reading = checked_reading(db, course_id, resolved)
    if contextual and not topic_id:
        topic_id = UUID(resolved['topic_id']) if resolved.get('topic_id') else (history[0].topic_id if history else None)
    topic = db.get(Topic, topic_id) if topic_id else None
    if topic_id and (not topic or topic.course_id != course_id):
        raise ApiError(422, 'CHAT_TOPIC_INVALID', 'Chủ đề không thuộc học phần đang học.')
    snapshot = {'request': requested_context(body), 'resolved': {
        **{k: reading[k] for k in ('document_version_id', 'pdf_page') if k in reading},
        **({'topic_id': str(topic_id)} if topic_id else {})}, 'history_turn_ids': [str(t.id) for t in history]}
    course = db.get(Course, course_id)
    prompt = {'task': task, 'course': course.title if course else None, 'topic': topic.title if topic else None,
              'reading': {k: reading[k] for k in ('title', 'version', 'pdf_page') if k in reading}}
    if followup:
        prompt['followup'] = True
    selection = evidence_scope(question_words(body.message))
    if selection == 'current':
        selection = 'page' if reading else 'topic'
    if selection:
        prompt['evidence_scope'] = selection
    if scope:
        prompt['skill_scope'] = dict(skill_id=str(body.skill_id), document_version_id=str(scope.document_version_id), page_start=scope.page_start, page_end=scope.page_end)
    plan = TutorPlan(snapshot, prompt, topic_id, reading, history, contextual=contextual)
    if selection in {'page', 'document'} and not reading:
        plan.clarification = 'Hãy mở tài liệu và đến trang bạn muốn hỏi.'
    elif selection == 'topic' and not topic:
        plan.clarification = 'Hãy mở chủ đề bạn muốn hỏi.'
    elif contextual:
        if followup and not (any(t.status == 'answered' for t in history) or reading) and (task != 'example' or not topic):
            plan.clarification = 'Bạn muốn tôi giải thích thêm ý nào? Hãy nêu ý đó hoặc hỏi một câu cụ thể về trang PDF đang đọc.'
        elif task == 'exercise' and not reading and not history and not exercise_has_statement(body.message):
            plan.clarification = 'Bạn hãy mở đúng trang có bài tập hoặc gửi nội dung đề bài. Tôi sẽ hướng dẫn từng bước, không cung cấp đáp án quiz chưa nộp.'
        elif not (reading or topic or history) and not (task == 'exercise' and exercise_has_statement(body.message)):
            plan.clarification = 'Bạn muốn tìm hiểu bài nào? Hãy mở một chủ đề, một trang PDF hoặc nêu tên khái niệm cần giải thích.'
    for t in history:
        plan.source_hashes.update({c['chunk_id']: c['source_hash'] for c in t.citations})
    return plan


def select_sources(settings, question, source_factory, plan):
    if not plan.contextual:
        return retrieve_hybrid(settings, retrieval_question(question), source_factory(), plan.topic_id)
    # An explicit current page / a follow-up refers to known authorized evidence.
    # Direct lookup is not a relaxed cosine threshold or a wider source scope.
    selection = plan.prompt.get('evidence_scope')
    if selection == 'page':
        return nsmallest(4, (s for s in source_factory()
                            if s['document_version_id'] == plan.reading['document_version_id']
                            and s['pdf_page'] == plan.reading['pdf_page']),
                         key=lambda s: (s['chunk_index'], s['id']))
    if selection in {'document', 'topic'}:
        first_by_page = {}
        for source in source_factory():
            if selection == 'document':
                eligible = source['document_version_id'] == plan.reading['document_version_id']
            else:
                eligible = str(plan.topic_id) in source.get('topic_ids', [])
            if not eligible:
                continue
            key = (source['document_version_id'], source['pdf_page'])
            previous = first_by_page.get(key)
            if previous is None or (source['chunk_index'], source['id']) < (previous['chunk_index'], previous['id']):
                first_by_page[key] = source
        ordered = [first_by_page[key] for key in sorted(first_by_page)]
        if len(ordered) <= 4:
            return ordered
        return [ordered[i * (len(ordered) - 1) // 3] for i in range(4)]
    allowed = source_factory()
    priority = {}
    if plan.reading:
        matches = (s for s in allowed if s['document_version_id'] == plan.reading['document_version_id']
                   and s['pdf_page'] == plan.reading['pdf_page'])
    elif plan.prompt['task'] == 'summary' and plan.topic_id:
        matches = (s for s in allowed if str(plan.topic_id) in s.get('topic_ids', []))
    elif any(t.citations for t in plan.history):
        cited = {c['chunk_id'] for t in plan.history for c in t.citations}
        for index, turn in enumerate(plan.history):
            for c in turn.citations:
                priority.setdefault(c['chunk_id'], index)
        matches = (s for s in allowed if s['id'] in cited)
    else:
        matches = (s for s in allowed if str(plan.topic_id) in s.get('topic_ids', []))
    seeds = nsmallest(2, matches, key=lambda s: (priority.get(s['id'], 0), s['pdf_page'], s['chunk_index'], s['id']))
    if plan.reading and not seeds:
        return []  # A readable PDF is not automatically an authorized RAG source.
    # Bound context exactly as before. Use two explicit evidence anchors plus
    # hybrid retrieval for definitions/explanations elsewhere in this course.
    pinned = seeds[:2]
    if plan.prompt.get('followup') and plan.history:
        # Keep one current-page anchor and one currently authorized prior citation.
        # The factory is already filtered by course/skill/version/page permissions.
        cited = {c['chunk_id'] for t in plan.history for c in t.citations}
        prior = nsmallest(1, (s for s in source_factory() if s['id'] in cited),
                          key=lambda s: (s['pdf_page'], s['chunk_index'], s['id']))
        pinned = list({s['id']: s for s in [*seeds[:1], *prior]}.values()) or pinned
    query = retrieval_question(question) + ' ' + (plan.prompt['topic'] or '')
    if plan.history:
        query += ' ' + plan.history[0].question[:500]
    elif seeds:
        query += ' ' + seeds[0]['text'][:700]
    selected = list(pinned)
    for source in retrieve_hybrid(settings, query, source_factory(), plan.topic_id):
        if source['id'] not in {s['id'] for s in selected}:
            selected.append(source)
        if len(selected) == 4:
            break
    # History is conversational data. Only send old answers when all their
    # grounding chunks are in the current four-source budget.
    selected_hashes = {source['id']: source['source_hash'] for source in selected}
    history = []
    for turn in reversed(plan.history):
        grounded = turn.status == 'answered' and turn.citations and all(
            citation['chunk_id'] in selected_hashes
            and selected_hashes[citation['chunk_id']] == citation['source_hash']
            for citation in turn.citations
        )
        history.append({'question': turn.question[:500],
                        'answer': turn.answer[:1000] if grounded and turn.answer else None})
    plan.prompt['history'] = history
    return selected


def scoped_sources(factory, plan):
    scope = plan.prompt.get('skill_scope')
    if not scope:
        return factory
    return lambda: (s for s in factory() if s['document_version_id'] == scope['document_version_id']
                    and scope['page_start'] <= s['pdf_page'] <= scope['page_end'])
