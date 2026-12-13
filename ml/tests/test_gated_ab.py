import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import pandas as pd
import numpy as np
from train_gated_ab import gated,B_FEATURES,parameters
from xgboost import XGBClassifier


def test_gates_do_not_invent_early_evidence_or_change_input():
    frame=pd.DataFrame({k:[0.,0.,0.] for k in B_FEATURES})
    frame['day']=[0,6,13]
    frame['activity_trend_7']=[.5,.5,.5]
    frame['scored_assessment_count']=[0,1,2]
    frame['mean_assessment_score']=[0,0,80]
    frame['assessment_score_trend']=[0,0,.2]
    frame['due_assessment_count']=[0,1,2]
    before=frame.copy()
    result=gated(frame)
    assert result.activity_trend_7.isna().tolist()==[True,True,False]
    assert result.mean_assessment_score.isna().tolist()==[True,False,False]
    assert result.assessment_score_trend.isna().tolist()==[True,True,False]
    assert result.assessment_submission_rate.isna().tolist()==[True,False,False]
    assert result.loc[1,'mean_assessment_score']==0
    pd.testing.assert_frame_equal(frame,before)


def test_parameter_comparison_handles_nan_without_hiding_configuration():
    a=XGBClassifier(missing=float('nan'),max_depth=3)
    b=XGBClassifier(missing=float('nan'),max_depth=3)
    assert parameters(a)==parameters(b)
    b.set_params(max_depth=4)
    assert parameters(a)!=parameters(b)
