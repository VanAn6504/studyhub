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
