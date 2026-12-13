"""Predict missing a deadline, three days beforehand, only among unsubmitted students."""
import json
import sys
from pathlib import Path
from zipfile import ZipFile
import hashlib
import joblib
import numpy as np
import pandas as pd
from sklearn.dummy import DummyClassifier
from threadpoolctl import threadpool_limits
from daily_v2 import build
from train_semesters import temporal_split
from train_daily_v2 import fit,bootstrap,ROOT,SETS
from train_oulad import KEY,csv,metrics,choose_threshold
from sklearn.metrics import average_precision_score


def examples(path):
    frame=build(path,include_withdrawn=True).drop(columns='label')
    with ZipFile(path) as z:
        tasks=csv(z,'assessments.csv')
        attempts=csv(z,'studentAssessment.csv')
        registration=csv(z,'studentRegistration.csv')
    registration['date_unregistration']=pd.to_numeric(registration.date_unregistration,errors='coerce')
    tasks['date']=pd.to_numeric(tasks.date,errors='coerce')
    tasks=tasks[(tasks.assessment_type!='Exam') & tasks.date.between(3,44)].copy()
    tasks=tasks[tasks.date.eq(tasks.date.round())]
    tasks['day']=tasks.date.astype(int)-3
    # Targets are not passed to the feature builder.
    attempts=attempts.sort_values('date_submitted').drop_duplicates(['id_student','id_assessment'])
    data=frame.merge(tasks[KEY[:2]+['id_assessment','date','day']],on=KEY[:2]+['day'])
    data=data.merge(registration[KEY+['date_unregistration']],on=KEY,validate='many_to_one')
    data=data.merge(attempts[['id_assessment','id_student','date_submitted','is_banked']],
                    on=['id_assessment','id_student'],how='left',validate='many_to_one')
    # Day indexes include the entire day. Three days before a due day is the
    # completed cutoff day, not a claim to know intra-day submission times.
    eligible=(data.is_banked.fillna(0).eq(0) &
        (data.date_submitted.isna() | data.date_submitted.gt(data.day)) &
        (data.date_unregistration.isna() | data.date_unregistration.gt(data.day)))
    data=data[eligible].copy()
    data['label']=(data.date_submitted.isna() | data.date_submitted.gt(data.date)).astype(int)
    return data.drop(columns=['date_submitted','date_unregistration','is_banked','date'])


def train(out):
    out.mkdir(parents=True,exist_ok=False)
    path=ROOT/'ml/data/oulad.zip'
    data=examples(path)
    tr,va,te=temporal_split(data)
    results=dict(target='not_submitted_by_end_of_due_day',cutoff='end_of_day_due_minus_3',
        population='registered, not banked, not already withdrawn or submitted at cutoff',
        dataset_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        validation={},diagnostic={},split={},winner=None)
    models={}
    for name,rows in zip(('train','validation','diagnostic'),(tr,va,te)):
        results['split'][name]=dict(rows=len(rows),students=data.iloc[rows].id_student.nunique(),
            prevalence=float(data.iloc[rows].label.mean()))
    for group,kind in [('A','dummy'),('A','xgboost'),('C','logistic'),('D','xgboost'),('D','logistic')]:
        model=fit(data,tr,SETS[group],kind,True)
        p=model.predict_proba(data.iloc[va][SETS[group]].to_numpy(float))[:,1]
        threshold=choose_threshold(data.iloc[va].label,p)
        name=group+'_'+kind
        m=metrics(data.iloc[va].label,p,threshold)
        m.update(ap=float(average_precision_score(data.iloc[va].label,p)),threshold=threshold)
        results['validation'][name]=m
        models[name]=(model,SETS[group],threshold)
    winner=max((n for n in models if n!='A_dummy'),key=lambda n:results['validation'][n]['ap'])
    results['winner']=winner
    for name in dict.fromkeys(['A_dummy','A_xgboost',winner]):
        model,cols,threshold=models[name]
        part=data.iloc[te]
        p=model.predict_proba(part[cols].to_numpy(float))[:,1]
        m=metrics(part.label,p,threshold)
        m['ap']=float(average_precision_score(part.label,p))
        results['diagnostic'][name]=m
        early=part.day.lt(14).to_numpy()
        if early.any() and part.label[early].nunique()==2:
            results['diagnostic'][name+'_early']=metrics(part.label[early],p[early],threshold)|dict(
                ap=float(average_precision_score(part.label[early],p[early])))
        if name=='A_xgboost':base=p
        if name==winner:results['delta_ap_ci']=bootstrap(part,base,p)
    joblib.dump(dict(model=models[winner][0],features=models[winner][1],threshold=models[winner][2],
                     target=results['target']),out/'experiment.joblib',compress=3)
    (out/'evaluation.json').write_text(json.dumps(results,indent=2))
    print(json.dumps(dict(winner=winner,split=results['split']),indent=2))


if __name__=='__main__':
    raise SystemExit('Thử nghiệm nộp đúng hạn đã dừng. Dự báo chính dùng kết quả học phần (Fail/Pass/Distinction).')
