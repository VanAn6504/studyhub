"""Smoothing preserves the six-group contract and missing evidence."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import numpy as np
from forecast_smoothing import SmoothFeatures


def test_missing_evidence_is_preserved_and_input_is_not_changed():
    x=np.zeros((2,11),float)
    x[:,0]=[1,14]
    x[:,5]=[0,1]
    x[:,6:]=np.nan
    previous=x.copy()
    z=SmoothFeatures().fit_transform(x)
    np.testing.assert_equal(x,previous)
    assert z[0,5]==1/3 and z[1,5]==8/9
    assert np.isnan(z[:,6:]).all()


def test_known_zero_is_distinct_from_missing_and_transform_is_bounded():
    x=np.zeros((1,11),float)
    x[0,0]=14
    x[0,6:]=[1,80,-.8,1,3]
    z=SmoothFeatures().fit_transform(x)
    assert z[0,6]==.5 and z[0,7]==.8 and z[0,8]==-.5
    assert z[0,9]==1 and z[0,10]==np.log(4)
