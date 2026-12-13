from uuid import UUID
from concurrent.futures import ThreadPoolExecutor
from sqlalchemy import select,func
from sqlalchemy.orm import Session
from test_guidance import isolated_files
from test_learning import P,setup_content,make_quiz,login
from app.learning_models import QuizAttempt
from app.entry_assessment import EntryAttempt,EntryConfig


def test_entry_config_submit_retry_and_official_isolation(client,seeded,database):
    teacher,run,topics,doc=setup_content(client,seeded)
    quiz=make_quiz(client,teacher,topics[0],doc['versions'][0]['id'],count=5)
    route=f"{P}/teaching/runs/{run['id']}/entry-assessment"
    assert client.put(route,headers={'Origin':teacher['Origin']},json={'quiz_version_id':quiz['id']}).status_code==403
    assert client.put(route,headers=teacher,json={'quiz_version_id':quiz['id']}).status_code==200
    assert client.put(route,headers=teacher,json={'quiz_version_id':quiz['id']}).status_code==200
    student=login(client,seeded,'student')
    assert client.get(route).status_code==403
    url=f"{P}/course-runs/{run['id']}/entry-assessment"
    assert client.get(url).json()['configured']
    with ThreadPoolExecutor(max_workers=2) as pool:
        rows=list(pool.map(lambda _:client.post(url,headers=student).json(),range(2)))
    assert rows[0]['id']==rows[1]['id']
    row=rows[0]
    assert len(row['items'])==5 and 'correct_option' not in str(row)
    submit=url+'/'+row['id']+'/submit'
    assert client.post(submit,headers=student,json={'answers':{}}).status_code==422
    answers={item['id']:'B' if i<2 else 'A' for i,item in enumerate(row['items'])}
    result=client.post(submit,headers=student,json={'answers':answers})
    assert result.status_code==200,result.text
    assert result.json()['correct_count']==2
    assert client.post(submit,headers=student,json={'answers':{}}).json()['correct_count']==2
    assert client.get(url).json()['attempt']['correct_count']==2
    from datetime import timedelta
    from app.entry_assessment import observed_entry_result
    with Session(database) as db:
        observation=db.scalar(select(EntryAttempt))
        assert observed_entry_result(db,observation.enrollment_id,observation.graded_at) is None
        values=observed_entry_result(db,observation.enrollment_id,observation.graded_at+timedelta(seconds=1))
        assert values['correct_count']==2 and values['question_count']==5
        assert db.scalar(select(func.count()).select_from(QuizAttempt))==0
        assert db.scalar(select(func.count()).select_from(EntryAttempt))==1
        assert db.scalar(select(func.count()).select_from(EntryConfig))==1
    teacher=login(client,seeded,'teacher')
    assert client.post(url,headers=teacher).status_code==403
    other=client.post(f"{P}/courses/{run['course_id']}/runs",headers=teacher,json={
        'code':'ENTRY_OTHER','course_run_start_date':'2026-12-01','timezone':'UTC'}).json()
    login(client,seeded,'student')
    assert client.get(f"{P}/course-runs/{other['id']}/entry-assessment").status_code==404
    from app.learning_models import Document
    with Session(database) as db:
        db.get(Document,UUID(doc['id'])).status='draft'
        db.commit()
    assert client.get(url).status_code==404
