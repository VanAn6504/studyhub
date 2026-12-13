"""Fixed, bounded transformations of the six candidate feature groups."""
import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin


class SmoothFeatures(TransformerMixin, BaseEstimator):
    def fit(self, x, y=None):
        self.n_features_in_ = np.asarray(x).shape[1]
        return self

    def transform(self, x):
        z = np.asarray(x, dtype=float).copy()
        # Input order is forecast_v2.ALL. Preserve unknown values as NaN.
        # Beta(1,1) prior on days observed, proportional to the available window.
        days = np.minimum(z[:, 0], 7)
        z[:, 5] = (z[:, 5] * days + 1) / (days + 2)
        # Bound sensitivity to a single unusual week or quiz.
        z[:, 6] = np.clip(z[:, 6], -.5, .5)
        z[:, 7] /= 100
        z[:, 8] = np.clip(z[:, 8], -.5, .5)
        # Convert overdue volume to a bounded signal. A missing denominator
        # remains missing and zero stays zero.
        z[:, 10] = np.log1p(z[:, 10])
        return z
