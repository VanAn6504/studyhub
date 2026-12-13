"""Validate day 0-13 specialists before evaluating the held-out semester."""
import json
import sys
from pathlib import Path
import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline
from threadpoolctl import threadpool_limits
from train_daily_v2 import build,fit,evaluate,ROOT,SETS,SEED,bootstrap
from train_semesters import temporal_split


def run(out):
    out.mkdir(exist_ok=False,parents=True)
    frame=build(ROOT/'ml/data/oulad.zip')
    tr,va,te=temporal_split(frame)
    tr=tr[frame.iloc[tr].day.lt(14)]
    va=va[frame.iloc[va].day.lt(14)]
    te=te[frame.iloc[te].day.lt(14)]
    report={'validation':{},'test':{},'split':{k:len(x) for k,x in zip(('train','validation','test'),(tr,va,te))}}
    candidates={}
    for group in ('A','C','D'):
        cols=SETS[group]
        for kind in ('xgboost','logistic'):
            model=fit(frame,tr,cols,kind,True)
            name=group+'_'+kind
            # evaluate() stages expect four nonempty ranges, so use direct metrics.
            candidates[name]=(model,cols)
    from sklearn.metrics import average_precision_score
    from train_oulad import metrics,choose_threshold
    def score(part,model,cols,threshold=None):
        p=model.predict_proba(part[cols].to_numpy(float))[:,1]
        y=part.label.to_numpy()
        threshold=choose_threshold(y,p) if threshold is None else threshold
        return metrics(y,p,threshold)|{'ap':float(average_precision_score(y,p)),'threshold':threshold},p
    for name,(model,cols) in candidates.items():
        report['validation'][name]=score(frame.iloc[va],model,cols)[0]
    winner=max(candidates,key=lambda k:report['validation'][k]['ap'])
    report['winner']=winner
    # Compare with old full-window baseline, evaluated on exactly the same rows.
    full=temporal_split(frame)[0]
    old=fit(frame,full,SETS['A'],'xgboost',False)
    old_threshold=score(frame.iloc[temporal_split(frame)[1]],old,SETS['A'])[0]['threshold']
    old_metric,p=score(frame.iloc[te],old,SETS['A'],old_threshold)
    metric,q=score(frame.iloc[te],*candidates[winner],report['validation'][winner]['threshold'])
    report['test']={'old_full_window':old_metric,'early_specialist':metric,
                    'delta_ap_ci':bootstrap(frame.iloc[te],p,q)}
    (out/'evaluation.json').write_text(json.dumps(report,indent=2))
    print(json.dumps(report['test'],indent=2))


if __name__=='__main__':
    with threadpool_limits(limits=4):
        run(Path(sys.argv[1]))
