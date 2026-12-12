"""Regressions from the demo audit; deterministic HTTP fixtures, never Gemini."""
import json
from types import SimpleNamespace

import httpx
import pytest
from pydantic import SecretStr

from app import chat_provider, rag, rag_tutor, rag_retrieval
from app.errors import ApiError
from app.rag_question import exercise_has_statement


@pytest.mark.parametrize('question', [
    'Cho mình ví dụ dễ hiểu hơn và phân biệt T, E, P trong ví dụ đó.',
    'Cho tôi một ví dụ dễ hiểu hơn.',
    'Giải thích rõ hơn giúp mình được không?',
    'Tại sao lại như vậy trong ví dụ trên?',
])
def test_natural_followup_keeps_verified_context(question):
    contextual, followup, _ = rag_tutor.intent(question)
    assert contextual and followup


def test_specific_exercise_is_not_misclassified_as_plain_explanation():
    question = ('Dựa trên mô hình MVC trong tài liệu, hướng dẫn mình chia trách nhiệm '
                'Model, View, Controller khi làm trang danh sách sản phẩm.')
    contextual, _, task = rag_tutor.intent(question)
    assert contextual and task == 'exercise'


def test_explicit_exercise_keeps_existing_no_pdf_flow_but_generic_request_needs_context():
    assert exercise_has_statement('Hướng dẫn giải bài tập bố trí widget Row và Column.')
    assert not exercise_has_statement('Hướng dẫn mình giải bài tập này chi tiết từng bước.')


@pytest.mark.parametrize('question', [
    'Controller trong MVC làm gì?', 'Ví dụ trong sách có bao nhiêu đỉnh?',
    'Giải thích thuật toán Dijkstra', 'Cho mình ví dụ về thuật toán Dijkstra.',
    'Giải thích rõ hơn về Controller trong MVC.',
])
def test_specific_questions_do_not_accidentally_inherit_previous_answer(question):
    assert not rag_tutor.intent(question)[1]


def test_labeled_query_adds_search_terms_without_an_answer(monkeypatch):
    observed = []
    monkeypatch.setattr(rag_tutor, 'retrieve_hybrid',
                        lambda settings, query, sources, topic: observed.append(query) or list(sources))
    plan = rag_tutor.TutorPlan({}, {'task': 'explanation'}, topic_id='topic')
    rag_tutor.select_sources(None, 'Labeled dataset là dữ liệu như thế nào?', lambda: iter([]), plan)
    assert 'dữ liệu có nhãn' in observed[0]
    assert 'đầu vào' in observed[0] and 'đầu ra' in observed[0]


def test_learning_paradigm_query_looks_for_both_paradigms(monkeypatch):
    observed = []
    monkeypatch.setattr(rag_tutor, 'retrieve_hybrid',
                        lambda settings, query, sources, topic: observed.append(query) or list(sources))
    plan = rag_tutor.TutorPlan({}, {'task': 'explanation'}, topic_id='topic')
    rag_tutor.select_sources(None, 'Email đánh dấu spam/ham phù hợp với cách học nào?', lambda: iter([]), plan)
    assert 'có giám sát' in observed[0] and 'không giám sát' in observed[0]


def fake_provider(monkeypatch, envelope, http_status=200):
    original_client = httpx.Client
    captured = []
    def handle(request):
        captured.append(json.loads(request.content))
        return httpx.Response(http_status, json=envelope)
    monkeypatch.setattr(chat_provider.httpx, 'Client',
                        lambda **kwargs: original_client(transport=httpx.MockTransport(handle), **kwargs))
    settings = SimpleNamespace(chat_provider='gemini', gemini_api_key=SecretStr('fixture-key'),
                               gemini_model='fixture', chat_timeout_seconds=5)
    return settings, captured


@pytest.mark.parametrize('finish,parts,reason', [
    ('MAX_TOKENS', [{'text': '{}'}], 'output_incomplete'),
    ('STOP', [{'text': 'not JSON'}], 'invalid_output'),
    ('STOP', [{'text': json.dumps({'status': 'answered', 'answer': 'x', 'evidence': []})}], 'invalid_output'),
])
def test_provider_failure_has_safe_reason_and_never_retries(monkeypatch, finish, parts, reason):
    settings, captured = fake_provider(monkeypatch, {'candidates': [
        {'finishReason': finish, 'content': {'parts': parts}}
    ]})
    with pytest.raises(ApiError) as caught:
        chat_provider.generate(settings, 'fixture question', [])
    assert caught.value.code == 'CHAT_UNAVAILABLE'
    assert caught.value.details == {'reason': reason}
    assert len(captured) == 1
    assert 'fixture-key' not in str(caught.value.details)


def test_structured_prompt_explains_definition_and_paradigm_without_forcing_answer(monkeypatch):
    output = {'status': 'insufficient_sources', 'answer': 'Chưa đủ nguồn.', 'evidence': []}
    settings, captured = fake_provider(monkeypatch, {'candidates': [
        {'finishReason': 'STOP', 'content': {'parts': [{'text': json.dumps(output)}]}}
    ]})
    result = chat_provider.generate(settings, 'Email spam/ham phù hợp cách học nào?', [])
    assert result.status == 'insufficient_sources'
    user = json.loads(captured[0]['contents'][0]['parts'][0]['text'])
    assert user['ANSWER_REQUIREMENTS']['focus'] == 'learning_paradigm'
    assert user['SOURCES'] == []
    system = captured[0]['systemInstruction']['parts'][0]['text']
    assert '4000' in system and 'labeled dataset' in system


def test_followup_pins_authorized_previous_evidence_alongside_current_page(monkeypatch):
    def source(id, page):
        return dict(id=id, document_version_id='version', pdf_page=page, chunk_index=0,
                    text='Định nghĩa được phép dùng làm nguồn.', source_hash=id)
    current, previous = source('current', 36), source('previous', 37)
    turn = SimpleNamespace(status='answered', question='P chỉ điều gì?', answer='P là độ đo.',
                           citations=[dict(chunk_id='previous', source_hash='previous')])
    plan = rag_tutor.TutorPlan({}, {'topic': None, 'task': 'example', 'followup': True},
                               reading={'document_version_id': 'version', 'pdf_page': 36},
                               history=[turn], contextual=True)
    monkeypatch.setattr(rag_tutor, 'retrieve_hybrid', lambda *args: [])
    selected = rag_tutor.select_sources(None, 'Cho mình ví dụ dễ hiểu hơn',
                                        lambda: iter([current, previous]), plan)
    assert [s['id'] for s in selected] == ['current', 'previous']
    assert plan.prompt['history'][0]['answer'] == turn.answer
    # Simulate a source factory restricted to a skill's page 36 only.
    selected = rag_tutor.select_sources(None, 'Cho mình ví dụ dễ hiểu hơn', lambda: iter([current]), plan)
    assert selected == [current]
    assert plan.prompt['history'][0]['answer'] is None


def test_definition_search_ranks_authorized_bilingual_definition_within_four(monkeypatch):
    class Encoder:
        code = 'fixture'
        def encode(self, *args, **kwargs):
            return [[1.] + [0.] * 383]
    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    def source(id, text):
        return dict(id=id, text=text, flags=[], extraction_method='pypdf', pdf_page=84,
                    chunk_index=0, embedding_code='fixture', embedding=[.8, .6] + [0.] * 382)
    gold = source('definition', 'Dữ liệu có nhãn gồm các cặp đầu vào và đầu ra đã biết trong tập huấn luyện.')
    noise = [source(str(i), 'Một hình ảnh có thể được biểu diễn bằng một ma trận đặc trưng.') for i in range(5)]
    plan = rag_tutor.TutorPlan({}, {'task': 'explanation'}, topic_id='topic')
    selected = rag_tutor.select_sources(None, 'Labeled dataset là dữ liệu như thế nào?',
                                        lambda: iter(noise + [gold]), plan)
    assert selected[0]['id'] == 'definition'
    assert len(selected) <= 4


def test_labeled_answer_fixture_still_requires_literal_evidence(monkeypatch):
    from uuid import UUID
    source = dict(id=str(UUID(int=1)), text='Học có giám sát dựa trên các cặp đầu vào và đầu ra đã biết.',
                  document_version_id=str(UUID(int=2)), document_code='ML', title='Học máy',
                  version=2, pdf_page=84, source_hash='fixture-hash')
    output = dict(status='answered', answer='Dữ liệu có nhãn gồm đầu vào kèm đầu ra đã biết.',
                  evidence=[dict(chunk_id=source['id'], quote=source['text'])])
    settings, _ = fake_provider(monkeypatch, {'candidates': [
        {'finishReason': 'STOP', 'content': {'parts': [{'text': json.dumps(output)}]}}
    ]})
    parsed = chat_provider.generate(settings, 'Labeled dataset là gì?', [source])
    citation = rag.validated_citations(parsed, [source])[0]
    assert citation['excerpt'] == source['text']
    assert citation['version'] == 2 and citation['pdf_page'] == 84
    parsed.evidence[0].quote = 'Nguồn không hề chứa nội dung này.'
    with pytest.raises(ApiError) as caught:
        rag.validated_citations(parsed, [source])
    assert caught.value.details == {'reason': 'citation_mismatch'}


def test_too_long_answer_stays_rejected_instead_of_truncated(monkeypatch):
    output = dict(status='needs_clarification', answer='x' * 4001, evidence=[])
    settings, captured = fake_provider(monkeypatch, {'candidates': [
        {'finishReason': 'STOP', 'content': {'parts': [{'text': json.dumps(output)}]}}
    ]})
    with pytest.raises(ApiError) as caught:
        chat_provider.generate(settings, 'Hướng dẫn mình giải bài tập', [])
    assert caught.value.details == {'reason': 'invalid_output'}
    assert len(captured) == 1
