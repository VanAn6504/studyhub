from uuid import uuid4
import pytest
from app.predictions import pace_output
from app.adaptive_paths import pathway_tiers
from test_adaptive import mapped_content
from test_learning import P, login

@pytest.mark.parametrize('risk,label',[(.2,'ON_TRACK'),(.5,'MODERATE'),(.51,'NEEDS_ACCELERATION')])
def test_pace_direction_boundaries(risk,label):
    result=pace_output('ok',risk,{'contributions':[{'feature':'active_days','value':3,'contribution':-.12}]})
    assert result['pace_status']==label
    assert result['predicted_score']==pytest.approx(1-risk)
    assert result['shap_explanation'][0]['is_positive']
    assert result['shap_explanation'][0]['contribution']==.12

def test_sparse_and_unknown_features():
    assert pace_output('not_ready',None,None)['predicted_score'] is None
    result=pace_output('ok',.6,{'contributions':[{'feature':'fake','value':1,'contribution':.3}]})
    assert result['shap_explanation']==[]

def test_tier_empty_evidence_baseline():
    root=dict(skill_id='a',state='insufficient_evidence',score_percent=None)
    child=dict(skill_id='b',state='insufficient_evidence',score_percent=None)
    result=pathway_tiers(dict(skill_states=[root,child],skill_steps=[{**root,'prerequisite_skill_ids':[]},{**child,'prerequisite_skill_ids':['a']}]))
    assert result['tiers'][0]['skills'][0]['skill_id']=='a'
    assert result['tiers'][1]['skills'][0]['skill_id']=='b'
    assert result['tiers'][2]['skills']==[]


def test_practice_prioritizes_errors_then_new_questions_and_old_reviews():
    from types import SimpleNamespace
    from app.skill_practice import select_practice_questions
    questions = [SimpleNamespace(id=str(i), question_id=str(i)) for i in range(6)]
    evidence = [
        dict(question_id='0', correct=True, graded_at='2026-10-02'),
        dict(question_id='1', correct=True, graded_at='2026-10-01'),
        dict(question_id='2', correct=False, graded_at='2026-10-03'),
    ]
    assert select_practice_questions(questions, evidence) == ['2', '3', '4']
    complete = evidence + [dict(question_id=str(i), correct=True, graded_at='2026-10-04') for i in range(3, 6)]
    assert select_practice_questions(questions, complete) == ['2', '1', '0']

def test_practice_server_grade_retry_mastery_acl(client,seeded):
    _,run,topics,_,_,questions,skill=mapped_content(client,seeded)
    h=login(client,seeded,'student')
    url=f"{P}/course-runs/{run['id']}/skills/{skill['id']}/practice"
    body={'request_key':str(uuid4())}
    assert client.post(url,json=body).status_code==403
    first=client.post(url,headers=h,json=body)
    assert first.status_code==200,first.text
    row=first.json()
    assert len(row['items'])==3
    assert all('correct' not in x and 'explanation' not in x for x in row['items'])
    assert client.post(url,headers=h,json=body).json()==row
    submit=f"{P}/course-runs/{run['id']}/skill-practices/{row['id']}/submit"
    assert client.post(submit,headers=h,json={'answers':{}}).status_code==422
    answers={q['id']:q['correct_option'] for q in questions}
    result=client.post(submit,headers=h,json={'answers':answers})
    assert result.status_code==200,result.text
    assert result.json()['correct_count']==3
    assert client.post(submit,headers=h,json={'answers':answers}).json()==result.json()
    state=client.get(f"{P}/course-runs/{run['id']}/mastery").json()['skill_states'][0]
    assert state['evidence_count']==3 and state['state']=='mastered'
    assert client.get(f"{P}/course-runs/{run['id']}/results").json()['total']==0
    login(client,seeded,'teacher')
    assert client.post(url,headers=login(client,seeded,'teacher'),json=body).status_code==403


def test_practice_concurrency_and_no_duplicate_evidence(client,seeded):
    from concurrent.futures import ThreadPoolExecutor
    _,run,_,_,_,questions,skill=mapped_content(client,seeded)
    h=login(client,seeded,'student')
    url=f"{P}/course-runs/{run['id']}/skills/{skill['id']}/practice"
    body={'request_key':str(uuid4())}
    with ThreadPoolExecutor(max_workers=2) as executor:
        responses=list(executor.map(lambda _:client.post(url,headers=h,json=body),range(2)))
    assert all(r.status_code==200 for r in responses)
    assert responses[0].json()['id']==responses[1].json()['id']
    for _ in range(2):
        row=client.post(url,headers=h,json={'request_key':str(uuid4())}).json()
        result=client.post(f"{P}/course-runs/{run['id']}/skill-practices/{row['id']}/submit",headers=h,
            json={'answers':{q['id']:q['correct_option'] for q in questions}})
        assert result.status_code==200,result.text
    state=client.get(f"{P}/course-runs/{run['id']}/mastery").json()['skill_states'][0]
    assert state['evidence_count']==3


def test_next_practice_uses_wrong_and_unseen_questions_without_changing_official_results(client, seeded):
    from test_adaptive import mapping
    teacher, run, topics, doc, _, questions, skill = mapped_content(client, seeded)
    ids = [q['id'] for q in questions]
    for index in range(3):
        response = client.post(f"{P}/topics/{topics[0]['id']}/questions", headers=teacher, json={
            'code': 'EXTRA_' + str(index), 'stem': 'Câu bổ sung ' + str(index),
            'options': dict(A='Một', B='Hai', C='Ba', D='Bốn'), 'correct_option': 'B',
            'explanation': 'Giải thích', 'sources': [{'document_version_id': doc['versions'][0]['id'], 'pdf_page': 1}],
        })
        assert response.status_code == 201
        ids.append(response.json()['id'])
    quiz = client.post(f"{P}/topics/{topics[0]['id']}/quiz-versions", headers=teacher,
                       json={'question_version_ids': ids}).json()
    assert client.post(f"{P}/quiz-versions/{quiz['id']}/publish", headers=teacher).status_code == 200
    assert client.put(f"{P}/skills/{skill['id']}/mapping", headers=teacher,
                      json=mapping(ids, [{'document_version_id': doc['versions'][0]['id'], 'page_start': 1, 'page_end': 2}])).status_code == 200
    headers = login(client, seeded, 'student')
    prefix = f"{P}/course-runs/{run['id']}"
    url = f"{prefix}/skills/{skill['id']}/practice"
    first = client.post(url, headers=headers, json={'request_key': str(uuid4())}).json()
    assert [item['id'] for item in first['items']] == ids[:3]
    answers = {key: 'B' for key in ids[:3]}
    answers[ids[2]] = 'A'
    assert client.post(f"{prefix}/skill-practices/{first['id']}/submit", headers=headers, json={'answers': answers}).json()['correct_count'] == 2
    retry_key = {'request_key': str(uuid4())}
    second = client.post(url, headers=headers, json=retry_key).json()
    assert [item['id'] for item in second['items']] == [ids[2], ids[3], ids[4]]
    assert client.post(url, headers=headers, json=retry_key).json() == second
    submit = f"{prefix}/skill-practices/{second['id']}/submit"
    answers = {item['id']: 'B' for item in second['items']}
    result = client.post(submit, headers=headers, json={'answers': answers}).json()
    assert client.post(submit, headers=headers, json={'answers': answers}).json() == result
    assert client.get(f"{prefix}/mastery").json()['skill_states'][0]['evidence_count'] == 5
    assert client.get(f"{prefix}/results").json()['total'] == 0


def test_practice_migration_refuses_loss(client,seeded,database):
    from pathlib import Path
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import text
    _,run,_,_,_,_,skill=mapped_content(client,seeded)
    h=login(client,seeded,'student')
    result=client.post(f"{P}/course-runs/{run['id']}/skills/{skill['id']}/practice",headers=h,json={'request_key':str(uuid4())})
    assert result.status_code==200
    config=Config(str(Path(__file__).resolve().parents[1]/'alembic.ini'))
    with pytest.raises(RuntimeError,match='Practice evidence exists'):
        command.downgrade(config,'0014_tutor_context')
    with database.connect() as db:
        assert db.scalar(text('SELECT count(*) FROM skill_practices'))==1
