"""Controlled final-outcome A/B: fixed old XGBoost config and exactly the same rows."""
import json
import hashlib
import sys
from pathlib import Path
import joblib
import numpy as np
from sklearn.metrics import average_precision_score,precision_recall_curve
from threadpoolctl import threadpool_limits
from train_daily_v2 import fit,ROOT,SEED,bootstrap
from daily_v2 import build
from train_oulad import metrics,choose_threshold
from train_semesters import temporal_split
from app.forecast_v2 import FEATURES,ALL

B_FEATURES=ALL+['scored_assessment_count','due_assessment_count']
STAGES={'week1':(0,6),'week2':(7,13),'later':(14,41),'all':(0,41)}


def parameters(classifier):
    return {k:('NaN' if isinstance(v,float) and np.isnan(v) else v)
            for k,v in classifier.get_params().items()}


def gated(frame):
    result=frame.copy()
    result.loc[result.day<13,'activity_trend_7']=np.nan
    result.loc[result.scored_assessment_count<1,'mean_assessment_score']=np.nan
    result.loc[result.scored_assessment_count<2,'assessment_score_trend']=np.nan
    result.loc[result.due_assessment_count<1,'assessment_submission_rate']=np.nan
    # A known complete schedule with no due tasks has zero overdue tasks.
    # Missing schedule cannot be constructed as a zero in production.
    return result


def train(out):
    out.mkdir(parents=True,exist_ok=False)
    dataset=ROOT/'ml/data/oulad.zip'
    frame=gated(build(dataset,evidence_counts=True))
    tr,va,te=temporal_split(frame)
    report=dict(target='final_result_fail',class_mapping={'0':'Pass/Distinction','1':'Fail'},seed=SEED,
        dataset_sha256=hashlib.sha256(dataset.read_bytes()).hexdigest(),
        diagnostic_note='2014J was previously inspected. This is controlled diagnosis, not a fresh holdout.',
        selection={},diagnostic={},coverage={},thresholds={},features={'A':FEATURES,'B':B_FEATURES},split={})
    users=[]
    for name,idx in zip(('train','validation','diagnostic'),(tr,va,te)):
        part=frame.iloc[idx]
        current=set(part.id_student)
        assert all(not current & other for other in users)
        users.append(current)
        report['split'][name]=dict(rows=len(part),students=len(current),fail_rate=float(part.label.mean()))
        report['coverage'][name]={key:part[part.day.between(*bounds)][B_FEATURES].notna().mean().to_dict()
                                  for key,bounds in STAGES.items()}
    classifiers={}
    for name,cols in [('A',FEATURES),('B',B_FEATURES)]:
        model=fit(frame,tr,cols,'xgboost',False)
        classifiers[name]=model
        p=model.predict_proba(frame.iloc[va][cols].to_numpy(float))[:,1]
        threshold=choose_threshold(frame.iloc[va].label,p)
        report['thresholds'][name]=threshold
        report['selection'][name]=metrics(frame.iloc[va].label,p,threshold)|dict(
            ap=float(average_precision_score(frame.iloc[va].label,p)))
        joblib.dump(dict(model=model,features=cols,threshold=threshold,target=report['target'],
                         schema='gated_ab_v1',variant=name),out/(name+'.joblib'),compress=3)
    a=parameters(classifiers['A'].named_steps['classifier'])
    b=parameters(classifiers['B'].named_steps['classifier'])
    assert a==b
    old=parameters(joblib.load(ROOT/'ml/artifacts/engagement/model.joblib')['model'].named_steps['classifier'])
    # Compare all constructor parameters, not just tree depth and learning rate.
    assert a==old, {k:(v,old.get(k)) for k,v in a.items() if old.get(k)!=v}
    report['classifier_parameters']=a
    part=frame.iloc[te]
    predictions={k:model.predict_proba(part[report['features'][k]].to_numpy(float))[:,1]
                 for k,model in classifiers.items()}
    for stage,bounds in STAGES.items():
        mask=part.day.between(*bounds).to_numpy()
        subset=part[mask]
        result={}
        for name,pred in predictions.items():
            p=pred[mask]
            m=metrics(subset.label,p,report['thresholds'][name])
            m['ap']=float(average_precision_score(subset.label,p))
            # Also compare B at A's exact numeric threshold.
            m['at_A_threshold']=metrics(subset.label,p,report['thresholds']['A'])
            result[name]=m
        precision,recall,_=precision_recall_curve(subset.label,predictions['B'][mask])
        target=result['A']['recall']
        result['B']['precision_at_A_recall']=float(precision[np.flatnonzero(recall>=target)[-1]])
        result['delta_ap_ci']=bootstrap(subset,predictions['A'][mask],predictions['B'][mask])
        report['diagnostic'][stage]=result
    report['artifact_sha256']={name:hashlib.sha256((out/(name+'.joblib')).read_bytes()).hexdigest() for name in classifiers}
    (out/'evaluation.json').write_text(json.dumps(report,indent=2))
    print({k:dict(A=v['A']['ap'],B=v['B']['ap'],ci=v['delta_ap_ci']) for k,v in report['diagnostic'].items()})


if __name__=='__main__':
    with threadpool_limits(limits=4):
        train(Path(sys.argv[1]))
