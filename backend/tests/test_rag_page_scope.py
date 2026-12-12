"""General page-reference regressions, no corpus writes or provider calls."""
import pytest
from app import rag_tutor


@pytest.mark.parametrize('question', [
    'ví dụ trong trang này nói về điều gì',
    'Giải thích giúp mình sơ đồ trên trang này.',
    'Trang đang đọc có ý nghĩa gì?',
    'Đoạn code trong slide này hoạt động thế nào?',
    'Bảng ở trang hiện tại cho biết điều gì?',
    'What does the example on this page mean?',
    'Sơ đồ này thể hiện điều gì?', 'Giải thích đoạn mã này giúp mình.',
])
def test_natural_page_reference_has_explicit_page_scope(question):
    assert rag_tutor.evidence_scope(rag_tutor.question_words(question)) == 'page'
    assert rag_tutor.intent(question)[0]


@pytest.mark.parametrize('question', [
    'Labeled dataset là gì?', 'So sánh cây với đồ thị liên thông.',
    'Cho ví dụ về chu trình đơn.',
    'So sánh trang này với chương khác.',
    'Compare this page with the previous chapter.',
])
def test_course_question_or_explicit_comparison_is_not_forced_into_one_page(question):
    assert rag_tutor.evidence_scope(rag_tutor.question_words(question)) != 'page'


def test_page_selection_never_pads_with_other_chapters_or_versions(monkeypatch):
    def source(id, version, page):
        return dict(id=id, document_version_id=version, pdf_page=page, chunk_index=0,
                    text='Authorized fixture content', source_hash=id)
    correct=source('correct','chapter-one',20)
    distractors=[source('tree','chapter-seven',5),source('same-page','chapter-two',20),
                 source('old-version','chapter-one-v0',20)]
    plan=rag_tutor.TutorPlan({}, {'evidence_scope':'page'}, contextual=True,
                            reading={'document_version_id':'chapter-one','pdf_page':20})
    monkeypatch.setattr(rag_tutor,'retrieve_hybrid',lambda *args:pytest.fail('Page scope must not search the course'))
    assert rag_tutor.select_sources(None,'ví dụ trong trang này nói về điều gì',
                                   lambda:iter(distractors+[correct]),plan)==[correct]
    assert rag_tutor.select_sources(None,'Giải thích trang này',lambda:iter(distractors),plan)==[]
