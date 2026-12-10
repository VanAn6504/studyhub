"""Deterministic retrieval/evaluation regressions; no Gemini or external PDFs."""
import json
from pathlib import Path

import pytest

from app import rag_retrieval
from app.rag_evaluation import aggregate, aggregate_answer_reviews, evidence_metrics


@pytest.mark.parametrize('symbol', ['T', 'E', 'P', 'K', 'x', 'y', 'p'])
def test_explicit_latin_symbols_survive_vietnamese_tokenization(symbol):
    assert symbol.lower() in rag_retrieval.tokens(f'Ký hiệu {symbol} chỉ điều gì?')
    assert 'o' not in rag_retrieval.tokens('Dữ liệu ở đâu?')
    assert rag_retrieval.tokens('độ đo chất lượng') == rag_retrieval.tokens('do do chat luong')


def test_performance_symbol_can_distinguish_task_from_performance():
    common = dict(flags=[], extraction_method='pypdf', pdf_page=2, chunk_index=0)
    sources = [common | dict(id='task', text='T là nhiệm vụ học máy cần thực hiện.'),
               common | dict(id='performance', text='P là độ đo chất lượng thực hiện nhiệm vụ.')]
    assert rag_retrieval.retrieve('P là gì?', sources)[0]['id'] == 'performance'


def test_hybrid_fuses_lexical_rank_five_instead_of_discarding_it(monkeypatch):
    class Encoder:
        code = 'fixture'
        def encode(self, *_, **__):
            return [[1.] + [0.] * 383]
    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    common = dict(flags=[], extraction_method='pypdf', chunk_index=0,
                  embedding_code='fixture', text='Training data contains known output labels.')
    sources = [common | dict(id=chr(97 + i), pdf_page=i + 2,
                            embedding=[cosine, (1 - cosine ** 2) ** .5] + [0.] * 382)
               for i, cosine in enumerate([.75, .79, .83, .87, .99])]
    question = 'What is training data with known labels?'
    assert 'e' not in [s['id'] for s in rag_retrieval.retrieve(question, sources)]
    selected = rag_retrieval.retrieve_hybrid(None, question, iter(sources))
    assert len(selected) == 4
    assert 'e' in [s['id'] for s in selected]
    assert [s['id'] for s in selected] == [s['id'] for s in rag_retrieval.retrieve_hybrid(None, question, iter(reversed(sources)))]


def test_evidence_groups_require_correct_version_and_all_supporting_units():
    case = {'gold': [[['DOC', 2, 3], ['DOC', 2, 4]], [['BOOK', 1, 8]]]}
    def source(code, version, page):
        return dict(document_code=code, version=version, pdf_page=page)
    selected = [source('DOC', 1, 3), source('DOC', 2, 4), source('DOC', 2, 3)]
    available = selected + [source('BOOK', 1, 8)]
    row = evidence_metrics(case, selected, available)
    assert row['gold_ranks'] == [2, None]
    assert row['recall_at_4'] == .5 and row['reciprocal_rank'] == .5
    assert not row['complete_evidence']
    assert row['eligible_gold_groups'] == 2


def test_hybrid_keeps_exact_identifier_below_semantic_gate(monkeypatch):
    class Encoder:
        code = 'fixture'

        def encode(self, texts, query=False):
            return [[1.] + [0.] * 383]

    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    source = dict(id='exact', text='NovaLatch khóa chốt khi mất điện.',
                  flags=[], extraction_method='pypdf', pdf_page=3, chunk_index=0,
                  document_version_id='v2', version=2, embedding_code='fixture',
                  embedding=[.69, (1 - .69 ** 2) ** .5] + [0.] * 382)
    selected = rag_retrieval.retrieve_hybrid(None, 'NovaLatch dùng làm gì?', iter([source]))
    assert selected == [source]
    assert rag_retrieval.retrieve_hybrid(None, 'mất điện', iter([source])) == []
    assert rag_retrieval.retrieve_hybrid(None, 'là gì và ở đâu', iter([source])) == []
    image = {**source, 'flags': ['contains_images']}
    assert rag_retrieval.retrieve_hybrid(None, 'Mã nguồn NovaLatch', iter([image])) == []


def test_hybrid_fusion_deduplicates_chunk_and_has_stable_ties(monkeypatch):
    class Encoder:
        code = 'fixture'

        def encode(self, texts, query=False):
            return [[1.] + [0.] * 383]

    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    sources = [
        dict(id=str(i), text='NovaLatch khóa chốt khi mất điện.',
             flags=[], extraction_method='pypdf', pdf_page=i + 1, chunk_index=0,
             embedding_code='fixture', embedding=[1.] + [0.] * 383)
        for i in range(6)
    ]
    question = 'NovaLatch khóa chốt thế nào?'
    first = rag_retrieval.retrieve_hybrid(None, question, iter(sources))
    second = rag_retrieval.retrieve_hybrid(None, question, iter(reversed(sources)))
    assert first == second
    assert len(first) == len({row['id'] for row in first}) == 4


def test_hybrid_preserves_top_semantic_sources_when_dual_votes_fill_context(monkeypatch):
    class Encoder:
        code = 'fixture'

        def encode(self, texts, query=False):
            return [[1.] + [0.] * 383]

    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    def source(name, cosine, text):
        return dict(id=name, text=text, flags=[], extraction_method='pypdf',
                    pdf_page=2, chunk_index=0, embedding_code='fixture',
                    embedding=[cosine, (1 - cosine ** 2) ** .5] + [0.] * 382)

    gold = [source('first', .95, 'Fit transforms only on the training split.'),
            source('second', .93, 'Apply the fitted transforms to validation and test.')]
    noise = [source(f'noise-{i}', .82, 'Data preparation validation methods are listed here.')
             for i in range(5)]
    selected = rag_retrieval.retrieve_hybrid(None, 'Data preparation validation methods?', iter(gold + noise))
    assert [row['id'] for row in selected[:2]] == ['first', 'second']
    assert len(selected) == 4


def test_missing_sources_and_negative_queries_do_not_fake_model_metrics():
    missing = evidence_metrics({'gold': [[['DOC', 1, 3]]]}, [], [])
    negative = evidence_metrics({'gold': []}, [], [])
    stats = aggregate([missing, negative])
    assert stats['fully_eligible_cases'] == 0
    assert stats['recall_at_4'] == 0 and stats['eligible_recall_at_4'] is None
    assert stats['unsupported_retrieval_empty_rate'] == 1
    assert stats['false_refusal_rate'] is stats['correct_refusal_rate'] is None
    assert stats['citation_accuracy'] is stats['answer_completeness'] is None


def test_answer_reviews_keep_refusal_citation_and_completeness_separate():
    rows = [dict(answerable=True, status='insufficient_sources', citation_valid=[], rubric_scores=[0, 0]),
            dict(answerable=True, status='answered', citation_valid=[True, False], rubric_scores=[1, 0]),
            dict(answerable=False, status='insufficient_sources', citation_valid=[], rubric_scores=None)]
    stats = aggregate_answer_reviews(rows)
    assert stats['false_refusal_rate'] == .5
    assert stats['correct_refusal_rate'] == 1
    assert stats['citation_literal_accuracy'] == .5 and stats['cited_excerpts'] == 2
    assert stats['answer_completeness'] == .25
    assert aggregate_answer_reviews([])['citation_literal_accuracy'] is None


def test_quality_manifest_has_unique_cases_and_versioned_pdf_gold():
    manifest = json.loads((Path(__file__).resolve().parents[2] / 'content/rag_quality_cases.json').read_text(encoding='utf-8'))
    cases = manifest['cases']
    assert len({case['id'] for case in cases}) == len(cases)
    assert {'course_pdf', 'synthetic_pdf'} == {case['provenance'] for case in cases}
    assert any(not case['gold'] for case in cases)
    for case in cases:
        assert case['question'] and case['reference_answer'] and case['rubric']
        for group in case['gold']:
            assert group
            for code, version, page in group:
                assert code and version >= 1 and page >= 1


def test_hybrid_rejects_absent_acronym_and_alphanumeric_subject(monkeypatch):
    class Encoder:
        code = 'fixture'
        def encode(self, *_, **__):
            return [[1.] + [0.] * 383]
    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    source = dict(id='unrelated', text='Giải thích cơ chế xử lý dữ liệu và sửa thông tin trong hệ thống.',
                  flags=[], extraction_method='pypdf', pdf_page=3, chunk_index=0,
                  embedding_code='fixture', embedding=[.99, (1 - .99**2)**.5] + [0.] * 382)
    assert rag_retrieval.retrieve_hybrid(None, 'Giải thích cơ chế CRISPR-Cas9 trong chỉnh sửa gen.', iter([source])) == []
    assert rag_retrieval.retrieve_hybrid(None, 'JWT được xử lý như thế nào?', iter([source])) == []


def test_hybrid_keeps_acronym_in_authorized_evidence_and_ignores_pdf_format(monkeypatch):
    class Encoder:
        code = 'fixture'
        def encode(self, *_, **__):
            return [[1.] + [0.] * 383]
    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    source = dict(id='jwt', text='JWT là định dạng token chứa các claims được ký.',
                  flags=[], extraction_method='manual', pdf_page=3, chunk_index=0,
                  embedding_code='fixture', embedding=[.71, (1 - .71**2)**.5] + [0.] * 382)
    assert rag_retrieval.retrieve_hybrid(None, 'Trong PDF, JWT chứa gì?', iter([source])) == [source]
    assert rag_retrieval.retrieve_hybrid(None, 'WHAT IS JWT?', iter([source])) == [source]
    assert rag_retrieval.retrieve_hybrid(None, 'EXPLAIN JWT', iter([source])) == [source]
    assert rag_retrieval.retrieve_hybrid(None, 'Ở trang3, JWT chứa gì?', iter([source])) == [source]


def test_direct_comparison_needs_explanations_for_both_distinct_subjects():
    groups = rag_retrieval.comparison_groups('Phân tích hệ thống và thiết kế hệ thống khác nhau thế nào?')
    assert not rag_retrieval.direct_comparison({'text': 'Phân tích và thiết kế: Xử lý hệ thống theo chức năng.'}, groups)
    assert not rag_retrieval.direct_comparison({'text': 'Phân tích:\nThiết kế:'}, groups)
    assert not rag_retrieval.direct_comparison({'text': 'Phân tích: Tìm hiểu yêu cầu của hệ thống.'}, groups)


def test_short_unknown_definition_requires_the_subject_not_only_high_cosine(monkeypatch):
    class Encoder:
        code = 'fixture'
        def encode(self, *_, **__):
            return [[1.] + [0.] * 383]
    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    source = dict(id='unrelated', text='Mô hình hướng đối tượng quản lý dữ liệu và hoạt động của hệ thống.',
                  flags=[], extraction_method='pypdf', pdf_page=3, chunk_index=0,
                  embedding_code='fixture', embedding=[.99, (1 - .99**2)**.5] + [0.] * 382)
    for question in ['Kubernetes hoạt động ra sao?', 'Cách nấu phở bò là gì?', 'Quang hợp ở thực vật là gì?']:
        assert rag_retrieval.retrieve_hybrid(None, question, iter([source])) == []
    supported = dict(source, text='Bao gói kết hợp dữ liệu và phương thức trong cùng một lớp.')
    assert rag_retrieval.retrieve_hybrid(None, 'Bao gói là gì?', iter([supported])) == [supported]


def test_request_phrase_removal_keeps_vietnamese_word_and_latin_symbols():
    assert rag_retrieval.evidence_terms('Đánh dấu đỉnh đầu T') == {'dinh', 'dau', 't'}
    assert not rag_retrieval.definition_subject('Vì sao tách phần chấm cuối?')


def test_acronym_context_can_be_in_trusted_title_but_api_must_be_in_chunk(monkeypatch):
    class Encoder:
        code = 'fixture'
        def encode(self, *_, **__):
            return [[1.] + [0.] * 383]
    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    source = dict(id='sequence', title='Các mô hình UML', text='Biểu đồ tuần tự mô tả thông điệp theo thứ tự thời gian.',
                  flags=[], extraction_method='pypdf', pdf_page=13, chunk_index=0,
                  embedding_code='fixture', embedding=[.95, (1 - .95**2)**.5] + [0.] * 382)
    assert rag_retrieval.retrieve_hybrid(None, 'Trong UML, biểu đồ tuần tự mô tả gì?', iter([source])) == [source]
    source = dict(source, title='NovaLatch', text='Mô tả thao tác với dữ liệu.')
    assert rag_retrieval.retrieve_hybrid(None, 'NovaLatch dùng làm gì?', iter([source])) == []


def test_comparison_prefers_both_definition_labels_over_generic_mentions(monkeypatch):
    class Encoder:
        code = 'fixture'
        def encode(self, *_, **__):
            return [[1.] + [0.] * 383]
    monkeypatch.setattr(rag_retrieval, 'get_encoder', lambda _: Encoder())
    def source(id, cosine, value):
        return dict(id=id, text=value, flags=[], extraction_method='pypdf', pdf_page=3,
                    chunk_index=0, embedding_code='fixture',
                    embedding=[cosine, (1 - cosine**2)**.5] + [0.] * 382)
    noise = [source(f'noise-{i}', .95-i*.01, 'Phân tích thiết kế hệ thống theo phương pháp phân rã chức năng.') for i in range(6)]
    direct = source('definition', .8, 'Phân tích: xác định hệ thống nên làm gì.\nThiết kế: xác định hệ thống thực hiện như thế nào.')
    question = 'Phân tích hệ thống và thiết kế hệ thống khác nhau như thế nào?'
    selected = rag_retrieval.retrieve_hybrid(None, question, iter(noise+[direct]))
    assert selected[0]['id'] == 'definition'
    assert len(selected) <= 4
    assert selected == rag_retrieval.retrieve_hybrid(None, question, iter(reversed(noise+[direct])))
