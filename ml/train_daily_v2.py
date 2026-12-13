"""Offline comparison. Only C is deployable until deadlines have immutable history."""
import hashlib
import json
import platform
import sys
from pathlib import Path

import joblib
import numpy as np
import sklearn
import xgboost
from sklearn.dummy import DummyClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, precision_recall_curve
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from daily_v2 import build
from train_oulad import KEY, ROOT, SEED, group_split, choose_threshold, metrics
from app.forecast_v2 import SCHEMA, FEATURES, ACTIVITY, LIVE, ALL, DEADLINES
from app.engagement_features import STAGES

SETS = {'A': FEATURES, 'B': FEATURES+ACTIVITY, 'C': LIVE, 'D': ALL,
        'C_no_rate': LIVE[:5]+LIVE[6:], 'C_no_trend': LIVE[:-1],
        'D_no_count': ALL[:-1], 'D_no_rate': LIVE+[DEADLINES[1]]}


def fit(frame, rows, columns, kind, weighted):
    models = dict(dummy=DummyClassifier(), logistic=LogisticRegression(max_iter=500),
                  xgboost=xgboost.XGBClassifier(n_estimators=150, max_depth=3, learning_rate=.05,
                        random_state=SEED, n_jobs=4, tree_method='hist'))
    steps = [('impute', SimpleImputer(strategy='median', add_indicator=True)),
             ('scale', StandardScaler())] if kind == 'logistic' else []
    sample = frame.iloc[rows]
    weights = None
    if weighted:
        weights = 1 / sample.groupby('id_student').day.transform('size').to_numpy()
        weights /= weights.mean()
    return Pipeline(steps+[('classifier', models[kind])]).fit(
        sample[columns].to_numpy(float), sample.label.to_numpy(), classifier__sample_weight=weights)


def evaluate(part, model, cols, threshold=None, recall=None):
    y = part.label.to_numpy()
    p = model.predict_proba(part[cols].to_numpy(float))[:,1]
    if threshold is None:
        threshold = choose_threshold(y,p)
    result = metrics(y,p,threshold)
    precision, sensitivity, _ = precision_recall_curve(y,p)
    target = result['recall'] if recall is None else recall
    result.update(ap=float(average_precision_score(y,p)), threshold=threshold,
                  matched_precision=float(precision[np.flatnonzero(sensitivity>=target)[-1]]), stages={})
    for a,b in STAGES:
        mask = part.day.between(a,b).to_numpy()
        stage = metrics(y[mask],p[mask],threshold)
        stage['ap'] = float(average_precision_score(y[mask],p[mask]))
        result['stages'][str(a)] = stage
    return result,p


def bootstrap(part, base, candidate):
    # Paired resampling of entire student histories, preserving score ties.
    rng = np.random.default_rng(SEED)
    _, groups = np.unique(part.id_student, return_inverse=True)
    n = groups.max()+1
    y = part.label.to_numpy()
    def curve(p):
        order = np.argsort(-p)
        return order, np.r_[np.flatnonzero(np.diff(p[order])),len(p)-1]
    curves = [curve(p) for p in (base,candidate)]
    def ap(w, order, ends):
        tp = np.cumsum((w*y)[order])[ends]
        total = np.cumsum(w[order])[ends]
        return np.sum(np.diff(tp,prepend=0)*tp/np.maximum(total,1))/tp[-1]
    deltas = []
    for _ in range(250):
        w = np.bincount(rng.integers(n,size=n),minlength=n)[groups]
        deltas.append(ap(w,*curves[1])-ap(w,*curves[0]))
    return np.percentile(deltas,[2.5,97.5]).tolist()


def train(out):
    out.mkdir(parents=True,exist_ok=False)
    path = ROOT/'ml/data/oulad.zip'
    frame = build(path)
    splits = group_split(frame)
    train, valid, test = [splits[k] for k in ('train','validation','test')]
    results = dict(seed=SEED, dataset_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                   groups=SETS, validation={}, split={}, coverage={})
    for key,idx in splits.items():
        part = frame.iloc[idx]
        results['split'][key] = [len(part),len(part[KEY].drop_duplicates()),part.id_student.nunique()]
    v = frame.iloc[valid]
    results['coverage'] = frame.iloc[train].groupby(KEY[:2]+['day'])[ALL].count().reset_index().to_dict('records')
    models = {}
    for key, cols in SETS.items():
        for kind in (['dummy','logistic','xgboost'] if key=='A' else
                     ['logistic','xgboost'] if key in ('B','C','D') else ['xgboost']):
            model = fit(frame,train,cols,kind,False)
            report,_ = evaluate(v,model,cols,recall=results['validation'].get('A_xgboost',{}).get('recall'))
            name = key+'_'+kind
            results['validation'][name] = report
            models[name] = model
            print(name,report['ap'],report['f1'],flush=True)
    # Preserve the original A as reproducibility control, compare weighted A/C too.
    for key in ('A','C'):
        model = fit(frame,train,SETS[key],'xgboost',True)
        name = key+'_weighted'
        models[name] = model
        results['validation'][name] = evaluate(v,model,SETS[key],recall=results['validation']['A_xgboost']['recall'])[0]
    finish(frame, splits, models, results, out)


if __name__ == '__main__':
    from evaluate_daily_v2 import finish
    with threadpool_limits(limits=4):
        train(Path(sys.argv[1]))
