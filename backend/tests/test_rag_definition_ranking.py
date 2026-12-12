"""Definition ranking fixtures across domains; no DB/model/provider calls."""
import pytest
from app import rag_retrieval as rr
from app.rag_question import retrieval_question


@pytest.fixture
def encoder(monkeypatch):
    class Encoder:
        code='fixture'
        def encode(self,*args,**kwargs):return [[1.]+[0.]*383]
    monkeypatch.setattr(rr,'get_encoder',lambda _:Encoder())


def source(id,text,cosine=.8):
    return dict(id=id,text=text,pdf_page=7,chunk_index=0,document_code='FIXTURE',version=2,
                document_version_id='authorized-v2',flags=[],extraction_method='pypdf',
                embedding_code='fixture',embedding=[cosine,(1-cosine*cosine)**.5]+[0.]*382)


@pytest.mark.parametrize('question,title,explanation',[
    ('Controller là gì?','GIỚI THIỆU CONTROLLER\nThực thi xem kết quả:',
     'Controller nhận yêu cầu từ user, xử lý model và chuyển tới view phù hợp.'),
    ('StatelessWidget là gì?','Widget Lifecycle\nStatelessWidget\nStatefulWidget',
     'StatelessWidget is a widget that does not change after it is built.'),
    ('Đồ thị liên thông là gì?','Ví dụ đồ thị không liên thông.',
     'Đồ thị liên thông là đồ thị có đường đi giữa hai đỉnh bất kỳ.'),
    ('Bao gói là gì?','Giới thiệu Bao gói',
     'Bao gói kết hợp dữ liệu và phương thức trong cùng một lớp.'),
])
def test_explanatory_source_precedes_high_cosine_title_without_padding(encoder,question,title,explanation):
    gold=source('explanation',explanation,.71)
    noise=[source('title-'+str(i),title,.98-i*.01)for i in range(5)]
    result=rr.retrieve_hybrid(None,question,iter(noise+[gold]))
    assert result==[gold]
    assert rr.retrieve_hybrid(None,question,iter(reversed(noise+[gold])))==result


def test_bilingual_search_hints_are_not_accepted_as_source_facts(encoder):
    question=retrieval_question('labeled dataset là gì?')
    gold=source('definition','Dữ liệu có nhãn gồm các cặp đầu vào và đầu ra đã biết trong tập huấn luyện.')
    noise=source('classification','Phân loại nhiều nhãn là bài toán xác định class cho dữ liệu.',.99)
    assert rr.retrieve_hybrid(None,question,iter([noise,gold]))==[gold]
    assert rr.retrieve_hybrid(None,question,iter([]))==[]
    assert rr.definition_groups('QuantumZephyr là gì?\nDữ liệu có nhãn')==[{'quantumzephyr'}]


def test_no_explanatory_marker_does_not_remove_supported_semantic_paraphrase(encoder):
    gold=source('brief','NovaLatch khóa chốt khi mất điện.',.95)
    assert rr.retrieve_hybrid(None,'NovaLatch là gì?',iter([gold]))==[gold]
    assert rr.retrieve_hybrid(None,'QuantumZephyr là gì?',iter([gold]))==[]


def test_distant_terms_on_long_page_do_not_count_as_local_definition(encoder):
    question=retrieval_question('labeled dataset là gì?')
    gold=source('definition','Dữ liệu có nhãn gồm các cặp đầu vào và đầu ra đã biết trong tập huấn luyện.')
    noise=source('distant','Dữ liệu có nhãn là một chủ đề. '+ 'thuật toán ' * 90 +
                 'Các cặp đầu vào và đầu ra đã biết được đề cập ở chương khác.',.99)
    assert rr.retrieve_hybrid(None,question,iter([noise,gold]))==[gold]
    assert rr._local_terms(['a']+['x']*62+['b'],{'a','b'})
    assert not rr._local_terms(['a']+['x']*63+['b'],{'a','b'})
