"""Forward validation on OULAD, with entire learners purged across cohorts."""
import hashlib
import json
import platform
import sys
from pathlib import Path

import joblib
import numpy as np
import sklearn
import xgboost
from sklearn.pipeline import Pipeline
from threadpoolctl import threadpool_limits

from train_daily_v2 import SETS, ROOT, SEED, STAGES, bootstrap, build, evaluate, fit


def temporal_split(frame):
    term = frame.code_presentation
    test = term.eq('2014J')
    valid = term.eq('2014B') & ~frame.id_student.isin(frame.id_student[test])
    train = term.isin(['2013B','2013J']) & ~frame.id_student.isin(frame.id_student[valid | test])
    return [np.flatnonzero(mask) for mask in (train, valid, test)]


def train(out):
    out.mkdir(parents=True, exist_ok=False)
    path = ROOT/'ml/data/oulad.zip'
    frame = build(path)
    rows, vi, ti = temporal_split(frame)
    valid = frame.iloc[vi]
    report = dict(seed=SEED, dataset=hashlib.sha256(path.read_bytes()).hexdigest(),
                  validation={}, test={}, split={})
    for name, idx in zip(('train','validation','test'), (rows,vi,ti)):
        part = frame.iloc[idx]
        report['split'][name] = dict(students=part.id_student.nunique(), n=len(part),
            terms=sorted(part.code_presentation.unique()), prevalence=float(part.label.mean()),
            observed=part[SETS['D']].count().to_dict())
    models = {}
    for key in ('A','C','D'):
        columns = SETS[key]
        for kind in (['xgboost'] if key=='A' else ['xgboost','logistic','regularized']):
            if kind == 'regularized':
                # Limit reliance on interactions specific to one assignment calendar.
                model = Pipeline([('classifier',xgboost.XGBClassifier(
                    max_depth=2, n_estimators=120, learning_rate=.05, min_child_weight=100,
                    reg_lambda=20, colsample_bytree=.75, random_state=SEED, n_jobs=4, tree_method='hist'))])
                model.fit(frame.iloc[rows][columns].to_numpy(float),frame.label.to_numpy()[rows])
            else:
                model = fit(frame,rows,columns,kind,key=='C' and kind=='xgboost')
            name = key+'_'+kind
            models[name] = model
            metric,_ = evaluate(valid,model,columns,recall=report['validation'].get('A_xgboost',{}).get('recall'))
            report['validation'][name] = metric
            print(name,metric['ap'],flush=True)
    winner = max((k for k in models if k.startswith('D_')), key=lambda k: report['validation'][k]['ap'])
    report['winner'] = winner
    chosen = report['validation'][winner]
    artifact = out/'model.joblib'
    bg = frame.iloc[np.random.default_rng(SEED).choice(rows,8,replace=False)][SETS['D']].to_numpy(float)
    joblib.dump(dict(model=models[winner],background=bg),artifact,compress=3)
    digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
    meta = dict(artifact_version=1,code='oulad_d_'+digest[:12],artifact_sha256=digest,
        feature_schema_version='engagement_deadlines_v1',feature_order=SETS['D'],feature_set='daily_deadlines',
        supported_ranges=[[a,b] for a,b in STAGES if chosen['stages'][str(a)]['roc_auc']>=.55],
        class_mapping={'0':'Pass/Distinction','1':'Fail'},threshold=chosen['threshold'],
        threshold_source='validation_max_fail_f1',calibration_status='uncalibrated',
        output_space='raw_probability',transport_status='unvalidated',
        libraries=dict(python=platform.python_version(),numpy=np.__version__,sklearn=sklearn.__version__,
                       xgboost=xgboost.__version__,joblib=joblib.__version__))
    (out/'manifest.json').write_text(json.dumps(meta,indent=2))
    test = frame.iloc[ti]
    for name in dict.fromkeys(['A_xgboost','C_xgboost','D_xgboost',winner]):
        m,p = evaluate(test,models[name],SETS[name[0]],report['validation'][name]['threshold'],
                       report['test'].get('A_xgboost',{}).get('recall'))
        report['test'][name] = m
        print('test',name,m['ap'],flush=True)
        if name=='A_xgboost':
            baseline=p
        if name==winner:
            report['delta_ap_ci']=bootstrap(test,baseline,p)
    (out/'evaluation.json').write_text(json.dumps(report,indent=2))


if __name__=='__main__':
    with threadpool_limits(limits=4):
        train(Path(sys.argv[1]))
