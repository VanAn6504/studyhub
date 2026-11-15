from io import BytesIO
import json

import pytest
from openpyxl import load_workbook

from test_learning import P, login, setup_content


def upload(client, url, headers, name, data, confirm=False):
    return client.post(url, headers=headers, files={'file': (name, data)},
                       data={'confirm': str(confirm).lower()})


@pytest.mark.parametrize('kind', ['xlsx', 'json'])
def test_course_import_preview_save_and_repeat(client, seeded, kind):
    headers, run, topics, document = setup_content(client, seeded)
    url = f"{P}/courses/{run['course_id']}/question-import"
    code = document['code']
    template = client.get(url + '/template')
    assert template.status_code == 200
    book = load_workbook(BytesIO(template.content))
    assert book.sheetnames == ['CAU_HOI', 'HUONG_DAN', 'DANH_MUC']
    assert topics[0]['code'] in {row[0] for row in book['DANH_MUC'].values}
    assert len(book['CAU_HOI'].data_validations.dataValidation) == 4
    data = [
        dict(id=f'IMPORT_{index}', topic_id=topic['code'], stem=f'Question {index}',
             options=dict(A='One', B='Two', C='Three', D='Four'),
             correct_option='A', difficulty='medium', explanation='Explanation', points=1,
             sources=[dict(document_id=code, pdf_page=1)])
        for index, topic in enumerate([topics[0], topics[1], topics[0]])
    ]
    data.extend([data[0], {**data[1], 'topic_id': 'UNKNOWN'}, {**data[2], 'correct_option': 'Z'}])
    if kind == 'xlsx':
        for item in data:
            book['CAU_HOI'].append([item['topic_id'], item['stem'], *item['options'].values(),
                                    item['correct_option'], 'medium', 'Explanation', 1, code, 1])
        book['CAU_HOI'].append([topics[0]['code'], '=1+1'])
        output = BytesIO()
        book.save(output)
        payload = output.getvalue()
    else:
        payload = json.dumps({'questions': data}).encode()
    preview = upload(client, url, headers, 'test.' + kind, payload)
    assert preview.status_code == 200, preview.text
    assert [row['status'] for row in preview.json()['rows']] == (
        ['ready', 'ready', 'ready', 'duplicate', 'error', 'error'] + (['error'] if kind == 'xlsx' else []))
    bank = f"{P}/topics/{topics[0]['id']}/question-versions"
    before = client.get(bank).json()['total']
    saved = upload(client, url, headers, 'test.' + kind, payload, True)
    assert saved.status_code == 200, saved.text
    assert saved.json()['saved_by_topic'] == {topics[0]['code']: 2, topics[1]['code']: 1}
    assert client.get(bank).json()['total'] == before + 2
    again = upload(client, url, headers, 'test.' + kind, payload, True)
    assert again.status_code == 200 and again.json()['saved_by_topic'] == {}
    assert client.get(bank).json()['total'] == before + 2
    if kind == 'json':
        conflict = {**data[0], 'correct_option': 'B'}
        response = upload(client, url, headers, 'conflict.json', json.dumps([conflict]).encode(), True)
        assert response.json()['rows'][0]['status'] == 'conflict'
    assert upload(client, url, headers, 'empty.json', b'[]').status_code == 422
    assert upload(client, url, headers, 'broken.xlsx', b'not excel').status_code == 422
    student = login(client, seeded, 'student')
    assert upload(client, url, student, 'test.' + kind, payload, True).status_code == 403


@pytest.mark.parametrize('count', [3, 10, 30, 50, 100, 500])
def test_parse_bulk_both_formats(count):
    from app.question_import import COLUMNS, parse
    from openpyxl import Workbook

    book = Workbook()
    book.active.title = 'CAU_HOI'
    book.active.append(COLUMNS)
    for index in range(count):
        book.active.append(['ML01', f'Question {index}', 'a', 'b', 'c', 'd', 'A', None, 'Why', 1, 'PDF', 1])
    data = BytesIO()
    book.save(data)
    assert len(parse('bulk.xlsx', data.getvalue())) == count
    assert len(parse('bulk.json', json.dumps([{'stem': f'Question {i}'} for i in range(count)]).encode())) == count
