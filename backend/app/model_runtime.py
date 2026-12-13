"""Load only administrator-managed, hash-checked artifacts; exact empirical SHAP.

The joblib file is trusted executable material produced locally by the training CLI.
It must never be loaded from an upload or a client-supplied path.
"""
import hashlib
import io
import json
import math
import platform
from functools import lru_cache
from pathlib import Path

import joblib
import numpy as np
import sklearn
import xgboost

from app.engagement_features import FEATURES, SCHEMA, STAGES
from app import forecast_v2
from app.features import CUTOFF_DAY, FEATURES_A, FEATURES_B, SCHEMA_VERSION


class ArtifactUnavailable(Exception):
    pass


def load_artifact(directory: Path, *, daily=False, deadline_experiment=False):
    try:
        manifest_bytes = (directory / 'manifest.json').read_bytes()
        metadata = json.loads(manifest_bytes)
        if metadata.get('target', 'final_result_fail') != 'final_result_fail':
            raise ArtifactUnavailable()
        v2 = daily and metadata['feature_schema_version'] == forecast_v2.SCHEMA
        names = FEATURES if daily else FEATURES_A if metadata['feature_set'] == 'A' else FEATURES_B
        schema = SCHEMA if daily else SCHEMA_VERSION
        if v2:
            names, schema = forecast_v2.LIVE, forecast_v2.SCHEMA
        if deadline_experiment:
            if not daily or metadata['feature_set'] != 'daily_deadlines':
                raise ArtifactUnavailable()
            names, schema = forecast_v2.ALL, 'engagement_deadlines_v1'
        if daily:
            expected = 'daily_deadlines' if deadline_experiment else 'daily_quiz' if v2 else 'activity_daily'
            if metadata['feature_set'] != expected or any(
                    interval not in [list(stage) for stage in STAGES] for interval in metadata['supported_ranges']):
                raise ArtifactUnavailable()
        elif metadata['cutoff_day'] != CUTOFF_DAY or metadata['feature_set'] not in ('A', 'B'):
            raise ArtifactUnavailable()
        if (metadata['artifact_version'] != 1 or metadata['feature_schema_version'] != schema
                or metadata['feature_order'] != names or metadata['class_mapping'] != {'0': 'Pass/Distinction', '1': 'Fail'}
                or metadata['output_space'] != 'raw_probability' or metadata['calibration_status'] != 'uncalibrated'
                or metadata['threshold_source'] != 'validation_max_fail_f1'
                or not isinstance(metadata['code'], str) or not metadata['code']
                or not math.isfinite(metadata['threshold']) or not 0 <= metadata['threshold'] <= 1):
            raise ArtifactUnavailable()
        versions = metadata['libraries']
        if (versions['python'].split('.')[:2] != platform.python_version().split('.')[:2]
                or versions['numpy'] != np.__version__ or versions['sklearn'] != sklearn.__version__
                or versions['xgboost'] != xgboost.__version__ or versions['joblib'] != joblib.__version__):
            raise ArtifactUnavailable()
        content = (directory / 'model.joblib').read_bytes()
        digest = hashlib.sha256(content).hexdigest()
        if digest != metadata['artifact_sha256']:
            raise ArtifactUnavailable()
        bundle = _deserialize(hashlib.sha256(manifest_bytes).hexdigest(), digest, content)
        model = bundle['model']
        background = np.array(bundle['background'], dtype=float)
        if list(model.classes_) != [0, 1] or model.n_features_in_ != len(names) or background.ndim != 2 or background.shape[1] != len(names) or not 1 <= len(background) <= 16:
            raise ArtifactUnavailable()
        if (v2 or deadline_experiment) and (np.isinf(background).any() or not np.isfinite(background[:, :6]).all()):
            raise ArtifactUnavailable()
        if daily and not (v2 or deadline_experiment) and not np.isfinite(background).all():
            raise ArtifactUnavailable()
        if not daily:
            preprocessing = metadata['preprocessing']
            if (preprocessing['strategy'] != 'train_only_median'
                    or not np.array_equal(np.asarray(preprocessing['statistics']), model.named_steps['imputer'].statistics_)):
                raise ArtifactUnavailable()
        metadata['manifest_sha256'] = hashlib.sha256(manifest_bytes).hexdigest()
        return metadata, model, background
    except ArtifactUnavailable:
        raise
    except Exception as error:
        raise ArtifactUnavailable() from error


@lru_cache(maxsize=2)
def _deserialize(manifest_hash, model_hash, content):
    return joblib.load(io.BytesIO(content))


@lru_cache(maxsize=4)
def _coalitions(size):
    masks = np.arange(1 << size)
    included = (masks[:, None] & (1 << np.arange(size))) != 0
    counts = included.sum(axis=1)
    weights = np.array([1 / (size * math.comb(size-1, n)) for n in range(size)])
    coefficients = np.where(included, weights[counts-1,None], -weights[size-counts-1,None])
    return included, coefficients


def predict_explain(model, background, features, names):
    """Exact interventional SHAP over <=11 raw features and fixed train backgrounds.

    Missing score is a feature value (NaN); imputation runs inside the pipeline for
    every coalition. Additivity is in raw probability units, not log odds/causality.
    """
    x = np.array([np.nan if features[name] is None else features[name] for name in names], dtype=float)
    size = len(names)
    included, coefficients = _coalitions(size)
    rows = np.where(included[:, None, :], x, background).reshape(-1, size)
    values = model.predict_proba(rows)[:, 1].reshape(1 << size, len(background)).mean(axis=1, dtype=float)
    contributions = []
    for index, name in enumerate(names):
        phi = coefficients[:, index] @ values
        contributions.append({'feature': name, 'value': features[name], 'contribution': float(phi)})
    score = float(values[-1])
    if not math.isfinite(score) or not 0 <= score <= 1 or not math.isclose(float(values[0]) + sum(c['contribution'] for c in contributions), score, abs_tol=1e-6):
        raise ArtifactUnavailable()
    return score, {'method': 'exact_interventional_shap', 'output_space': 'raw_probability',
        'background_source': 'fixed_training_sample', 'background_size': len(background),
        'base_value': float(values[0]), 'output_value': score,
        'contributions': sorted(contributions, key=lambda c: -abs(c['contribution']))}
