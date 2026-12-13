"""Bounded experiment. Previously inspected test data are diagnostic only."""
import hashlib
import json
import sys
from pathlib import Path
import joblib
import numpy as np
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits
from xgboost import XGBClassifier
from train_daily_v2 import build,ROOT,SEED,bootstrap
from train_oulad import metrics,choose_threshold
from train_semesters import temporal_split
from app.forecast_v2 import ALL,FEATURES
from forecast_smoothing import SmoothFeatures
from sklearn.metrics import average_precision_score


def summarize(y,p,threshold):
    result=metrics(y,p,threshold)
    result['ap']=float(average_precision_score(y,p))
    return result


def train(out):
    out.mkdir(parents=True,exist_ok=False)
    data=ROOT/'ml/data/oulad.zip'
    frame=build(data)
    tr,va,te=temporal_split(frame)
    report=dict(seed=SEED,dataset_sha256=hashlib.sha256(data.read_bytes()).hexdigest(),
                protocol='validation selection; previously observed 2014J is diagnostic, not new holdout',
                validation={},diagnostic={},coverage={},ablation={})
    masks={'early':frame.day.lt(14),'full':frame.day.ge(0)}
    for stage,mask in masks.items():
        train=frame.iloc[tr[mask.iloc[tr]]]
        valid=frame.iloc[va[mask.iloc[va]]]
        test=frame.iloc[te[mask.iloc[te]]]
        report['coverage'][stage]=dict(
            train_observed=train[ALL].notna().mean().to_dict(),
            validation_observed=valid[ALL].notna().mean().to_dict(),
            test_observed=test[ALL].notna().mean().to_dict())
        candidates={}
        # Keep all six groups, explicitly represent missingness. No test tuning.
        for kind in ('baseline','raw','smooth_tree','smooth_logistic'):
            cols=FEATURES if kind=='baseline' else ALL
            smooth=[('smooth',SmoothFeatures())] if kind.startswith('smooth') else []
            if kind=='smooth_logistic':
                steps=smooth+[('missing',SimpleImputer(keep_empty_features=True,add_indicator=True)),
                              ('scale',StandardScaler()),
                              ('classifier',LogisticRegression(C=.1,max_iter=500))]
            else:
                steps=smooth+[('classifier',XGBClassifier(
                    n_estimators=150 if kind=='baseline' else 120,
                    max_depth=3 if kind=='baseline' else 2,
                    min_child_weight=1 if kind=='baseline' else 100,
                    learning_rate=.05,reg_lambda=1 if kind=='baseline' else 20,
                    random_state=SEED,n_jobs=4,tree_method='hist'))]
            model=Pipeline(steps)
            # Equal total weight for each student in candidate models.
            w=1/train.groupby('id_student').day.transform('size').to_numpy()
            w=w/w.mean() if kind!='baseline' else np.ones(len(train))
            model.fit(train[cols].to_numpy(float),train.label,classifier__sample_weight=w)
            p=model.predict_proba(valid[cols].to_numpy(float))[:,1]
            threshold=choose_threshold(valid.label,p)
            result=summarize(valid.label.to_numpy(),p,threshold)
            per_module={}
            for key,positions in valid.groupby('code_module').indices.items():
                y=valid.iloc[positions].label
                per_module[key]=float(average_precision_score(y,p[positions])) if y.nunique()==2 else None
            result['ap_by_module']=per_module
            report['validation'][stage+'_'+kind]=result
            candidates[kind]=(model,cols,threshold)
        # Freeze selected candidate from validation before diagnostics.
        winner=max(('raw','smooth_tree','smooth_logistic'),
                   key=lambda k:report['validation'][stage+'_'+k]['ap'])
        report['validation'][stage+'_selected']=winner
        for name in ('baseline',winner):
            model,cols,threshold=candidates[name]
            p=model.predict_proba(test[cols].to_numpy(float))[:,1]
            report['diagnostic'][stage+'_'+name]=summarize(test.label.to_numpy(),p,threshold)
            if name=='baseline':
                base=p
            else:
                report['diagnostic'][stage+'_delta_ci']=bootstrap(test,base,p)
        model,cols,threshold=candidates[winner]
        # Validation ablation retrains each of the six groups separately.
        groups={'rate':[5],'activity_trend':[6],'mean_score':[7],'score_trend':[8],
                'submission_rate':[9],'overdue':[10]}
        from sklearn.base import clone
        for group,indices in groups.items():
            copy=train[cols].to_numpy(float).copy()
            probe=valid[cols].to_numpy(float).copy()
            copy[:,indices]=np.nan
            probe[:,indices]=np.nan
            ablated=clone(model).fit(copy,train.label,classifier__sample_weight=w)
            p=ablated.predict_proba(probe)[:,1]
            report['ablation'][stage+'_'+group]=float(average_precision_score(valid.label,p))
        joblib.dump(dict(model=model,features=cols,threshold=threshold),
                    out/(stage+'_experiment.joblib'),compress=3)
        print(stage,winner,report['diagnostic'],flush=True)
        (out/'evaluation.json').write_text(json.dumps(report,indent=2))


if __name__=='__main__':
    with threadpool_limits(limits=4):
        train(Path(sys.argv[1]))
