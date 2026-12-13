"""Freeze the live candidate before scoring independent students."""
import hashlib
import json
import platform

import joblib
import numpy as np
import sklearn
import xgboost


def finish(frame, splits, models, results, out):
    from train_daily_v2 import evaluate, fit, bootstrap, SETS, SEED, STAGES, SCHEMA, LIVE
    val = results['validation']
    candidate = max(['C_xgboost','C_logistic','C_weighted'],key=lambda k: (val[k]['ap'],val[k]['f1']))
    chosen = val[candidate]
    ranges = [[a,b] for a,b in STAGES if chosen['stages'][str(a)]['roc_auc'] >= .55]
    results.update(candidate=candidate, supported_ranges=ranges)
    artifact = out/'model.joblib'
    bg = frame.iloc[np.random.default_rng(SEED).choice(splits['train'],8,replace=False)][LIVE].to_numpy(float)
    joblib.dump(dict(model=models[candidate],background=bg),artifact,compress=3)
    digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
    manifest = dict(artifact_version=1,code='oulad_v2_'+digest[:12],artifact_sha256=digest,
        feature_schema_version=SCHEMA,feature_order=LIVE,feature_set='daily_quiz',
        supported_ranges=ranges,class_mapping={'0':'Pass/Distinction','1':'Fail'},
        threshold=chosen['threshold'],threshold_source='validation_max_fail_f1',
        calibration_status='uncalibrated',output_space='raw_probability',transport_status='unvalidated',
        libraries=dict(python=platform.python_version(),numpy=np.__version__,sklearn=sklearn.__version__,
                       xgboost=xgboost.__version__,joblib=joblib.__version__))
    (out/'manifest.json').write_text(json.dumps(manifest,indent=2))
    def compare(name,part,baseline,challenger):
        a,p = evaluate(part,baseline,SETS['A'],val['A_xgboost']['threshold'])
        c,q = evaluate(part,challenger,LIVE,chosen['threshold'],a['recall'])
        results[name] = dict(A=a,C=c,delta_ap_ci=bootstrap(part,p,q),students=part.id_student.nunique())
        print(name,a['ap'],c['ap'],results[name]['delta_ap_ci'],flush=True)
        (out/'evaluation.json').write_text(json.dumps(results,indent=2))
    for key in ('validation','test'):
        compare('paired_'+key,frame.iloc[splits[key]],models['A_xgboost'],models[candidate])
    # Unseen presentation stress test, with no shared students. No retuning.
    later = frame.code_presentation.eq('2014J')
    held = frame.iloc[splits['test']]
    held = held[held.code_presentation.eq('2014J')]
    rows = splits['train']
    rows = rows[~later.iloc[rows].to_numpy()]
    compare('holdout_2014J',held,fit(frame,rows,SETS['A'],'xgboost',False),
            fit(frame,rows,LIVE,'logistic' if candidate=='C_logistic' else 'xgboost',candidate=='C_weighted'))
