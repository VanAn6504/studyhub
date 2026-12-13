"""Calibration of final-outcome experiments only. Never substitutes for mastery."""
import numpy as np
from sklearn.linear_model import LogisticRegression


def logits(p):
    p=np.clip(p,1e-6,1-1e-6)
    return np.log(p/(1-p)).reshape(-1,1)


class CalibratedOutcome:
    target='final_result_fail'

    def __init__(self,model):
        self.model=model
        self.calibrator=LogisticRegression(C=1,max_iter=500)
        self.classes_=np.array([0,1])

    def fit(self,x,y):
        self.calibrator.fit(logits(self.model.predict_proba(x)[:,1]),y)
        return self

    def predict_proba(self,x):
        return self.calibrator.predict_proba(logits(self.model.predict_proba(x)[:,1]))
