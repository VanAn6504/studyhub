"""Final-result Fail vs Pass/Distinction. Isolated selection and calibration learners."""
import json
import sys
import hashlib
from pathlib import Path
import joblib
import numpy as np
from sklearn.model_selection import GroupShuffleSplit
from sklearn.metrics import average_precision_score
from threadpoolctl import threadpool_limits
from train_daily_v2 import build,ROOT,SEED,fit,SETS,bootstrap
from train_semesters import temporal_split
from train_oulad import metrics,choose_threshold
from outcome_calibration import CalibratedOutcome


def run(out):
    out.mkdir(parents=True,exist_ok=False)
    data=ROOT/'ml/data/oulad.zip'
    frame=build(data)
    tr,va,te=temporal_split(frame)
    local=frame.iloc[va]
    choice,cal=next(GroupShuffleSplit(n_splits=1,test_size=.5,random_state=SEED).split(local,groups=local.id_student))
    vi,ci=va[choice],va[cal]
    report=dict(target='final_result_fail',class_mapping={'0':'Pass/Distinction','1':'Fail'},
        excluded='Withdrawn',dataset_sha256=hashlib.sha256(data.read_bytes()).hexdigest(),
        selection={},calibration={},diagnostic={},protocol='2014J previously inspected; diagnostic only',
        split={})
    ids=[]
    for name,rows in zip(('train','selection','calibration','diagnostic'),(tr,vi,ci,te)):
        group=frame.iloc[rows]
        users=set(group.id_student)
        assert all(not users & previous for previous in ids)
        ids.append(users)
        report['split'][name]=dict(students=len(users),rows=len(group))
    candidates={}
    for key,kind in [('A','xgboost'),('D','xgboost'),('D','logistic')]:
        model=fit(frame,tr,SETS[key],kind,key=='D')
        name=key+'_'+kind
        probabilities=model.predict_proba(frame.iloc[vi][SETS[key]].to_numpy(float))[:,1]
        threshold=choose_threshold(frame.iloc[vi].label,probabilities)
        report['selection'][name]=metrics(frame.iloc[vi].label,probabilities,threshold)|dict(
            ap=float(average_precision_score(frame.iloc[vi].label,probabilities)),threshold=threshold)
        candidates[name]=(model,SETS[key],threshold)
    winner=max(['D_xgboost','D_logistic'],key=lambda k:report['selection'][k]['ap'])
    report['winner']=winner
    model,columns,threshold=candidates[winner]
    calibrated=CalibratedOutcome(model).fit(frame.iloc[ci][columns].to_numpy(float),frame.iloc[ci].label)
    if calibrated.calibrator.coef_[0,0] <= 0:
        raise ValueError('Calibration reverses risk direction; preserve the baseline')
    # Keep the same classification boundary after the monotonic calibration,
    # without fitting a threshold to the calibration or diagnostic labels.
    from outcome_calibration import logits
    new_threshold=float(calibrated.calibrator.predict_proba(logits(np.array([threshold])))[0,1])
    report['calibration']=dict(learners='disjoint_2014B_calibration_partition',
        original_threshold=threshold,calibrated_threshold=new_threshold,
        slope=float(calibrated.calibrator.coef_[0,0]))
    baseline,basecols,basethreshold=candidates['A_xgboost']
    part=frame.iloc[te]
    predictions={}
    for name,m,cols,t in [('baseline',baseline,basecols,basethreshold),
                          ('candidate',model,columns,threshold),
                          ('calibrated',calibrated,columns,new_threshold)]:
        p=m.predict_proba(part[cols].to_numpy(float))[:,1]
        predictions[name]=p
        report['diagnostic'][name]={}
        for stage,mask in [('full',np.ones(len(part),bool)),('early',part.day.lt(14).to_numpy())]:
            report['diagnostic'][name][stage]=metrics(part.label[mask],p[mask],t)|dict(
                ap=float(average_precision_score(part.label[mask],p[mask])))
    report['delta_ap_ci']=bootstrap(part,predictions['baseline'],predictions['calibrated'])
    joblib.dump(dict(target=report['target'],model=calibrated,features=columns,threshold=new_threshold),
                out/'experiment.joblib',compress=3)
    (out/'evaluation.json').write_text(json.dumps(report,indent=2))
    print(winner,report['delta_ap_ci'],flush=True)


if __name__=='__main__':
    with threadpool_limits(limits=4):
        run(Path(sys.argv[1]))
