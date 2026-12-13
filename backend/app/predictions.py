"""Cutoff-guarded experimental risk, isolated from topic mastery and path ordering."""
import uuid
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.errors import ApiError
from app.features import CUTOFF_DAY, cutoff_bounds, studyhub_features
from app.guidance_models import ModelVersion, Prediction
from app.model_runtime import ArtifactUnavailable, load_artifact, predict_explain
from app.paths import lock_enrollment
from app.quizzes import student_enrollment
from app.security import AuthContext, get_auth, utcnow

router = APIRouter(tags=['predictions'])


class EmptyInput(BaseModel):
    model_config = ConfigDict(extra='forbid')


def base_output(run):
    _, end = cutoff_bounds(run.course_run_start_date, run.timezone)
    return {'cutoff_day': CUTOFF_DAY, 'cutoff_end_at': end, 'risk_score': None,
            'transport_status': 'unvalidated', 'data_origin': run.data_origin}


PACE_FEATURES = {
    'active_day_rate_7': 'Tỷ lệ ngày có xem tài liệu gần đây',
    'activity_trend_7': 'Thay đổi số ngày học so với tuần trước',
    'assessment_score_trend': 'Điểm bài gần nhất so với trung bình trước đó',
    'assessment_submission_rate': 'Tỷ lệ nộp bài đã đến hạn',
    'overdue_assessment_count': 'Số bài quá hạn còn thiếu',
    'active_days': 'Số ngày có xem tài liệu',
    'active_days_7': 'Số ngày học trong 7 ngày gần mốc tính',
    'days_since_last_activity': 'Khoảng cách từ lần xem tài liệu gần nhất',
    'distinct_resources': 'Số tài liệu khác nhau đã xem',
    'material_interactions': 'Số lượt xem trang tài liệu',
    'assessment_count': 'Số chủ đề có quiz đã chấm',
    'mean_assessment_score': 'Điểm quiz trung bình ở lần làm đầu tiên',
    'elapsed_days': 'Số ngày đã qua của lớp',
}


def pace_output(status, risk, explanation):
    """Reverse the risk probability and SHAP direction; never relabel risk as mastery."""
    import math
    result = dict(pace_status=None, predicted_score=None, shap_explanation=[],
                  pace_score_definition='one_minus_risk', pace_calibration='uncalibrated')
    if status != 'ok' or risk is None or not math.isfinite(risk) or not 0 <= risk <= 1:
        return result
    score = 1 - risk
    drivers = []
    for item in (explanation or {}).get('contributions', []):
        impact = -item['contribution']
        if not math.isfinite(impact) or not impact or item['feature'] not in PACE_FEATURES:
            continue
        drivers.append(dict(feature=item['feature'], value=item['value'], contribution=impact,
            impact=f'{impact * 100:+.1f} điểm', is_positive=impact > 0,
            label=PACE_FEATURES[item['feature']]))
    selected = []
    for positive in (True, False):
        selected.extend(sorted((x for x in drivers if x['is_positive'] == positive),
                               key=lambda x: -abs(x['contribution']))[:3])
    return {**result, 'predicted_score': score,
            'pace_status': 'ON_TRACK' if score >= .8 else 'MODERATE' if score >= .5 else 'NEEDS_ACCELERATION',
            'shap_explanation': selected}


def prediction_output(row):
    return {**row.snapshot, **pace_output(row.status, row.risk_score, row.snapshot.get('explanation')), 'id': row.id, 'status': row.status, 'risk_score': row.risk_score,
            'computed_at': row.computed_at, 'cutoff_end_at': row.cutoff_end_at}


@router.get('/course-runs/{run_id}/prediction-history')
def prediction_history(run_id: UUID, context: AuthContext = Depends(get_auth), db: Session = Depends(get_db)):
    _, enrollment = student_enrollment(db, run_id, context)
    rows = db.scalars(select(Prediction).where(Prediction.enrollment_id == enrollment.id)
                      .order_by(Prediction.cutoff_end_at.desc(), Prediction.computed_at.desc(), Prediction.id)
                      .limit(20))
    return {'items': [prediction_output(row) for row in rows]}


@router.get('/course-runs/{run_id}/prediction')
def saved_prediction(run_id: UUID, context: AuthContext = Depends(get_auth), db: Session = Depends(get_db)):
    run, enrollment = student_enrollment(db, run_id, context)
    base = base_output(run)
    if utcnow() < base['cutoff_end_at']:
        return {**base, 'status': 'not_ready'}
    row = db.scalar(select(Prediction).where(Prediction.enrollment_id == enrollment.id,
        Prediction.cutoff_end_at == base['cutoff_end_at']).order_by(Prediction.computed_at.desc(), Prediction.id.desc()).limit(1))
    return prediction_output(row) if row else {**base, 'status': 'not_computed'}


@router.post('/course-runs/{run_id}/predictions')
def compute_prediction(run_id: UUID, body: EmptyInput = EmptyInput(), context: AuthContext = Depends(get_auth), db: Session = Depends(get_db)):
    run, enrollment = student_enrollment(db, run_id, context)
    lock_enrollment(db, run, enrollment)
    run, enrollment = student_enrollment(db, run_id, context)
    base = base_output(run)
    if utcnow() < base['cutoff_end_at']:
        return {**base, 'status': 'not_ready'}
    try:
        metadata, model, background = load_artifact(get_settings().model_artifact_path)
        db.execute(insert(ModelVersion).values(id=uuid.uuid4(), code=metadata['code'],
            artifact_sha256=metadata['artifact_sha256'], metadata_snapshot=metadata).on_conflict_do_nothing(index_elements=['code']))
        version = db.scalar(select(ModelVersion).where(ModelVersion.code == metadata['code']))
        if version.artifact_sha256 != metadata['artifact_sha256'] or version.metadata_snapshot != metadata:
            raise ArtifactUnavailable()
        cached = db.scalar(select(Prediction).where(Prediction.enrollment_id == enrollment.id,
            Prediction.model_version_id == version.id, Prediction.cutoff_end_at == base['cutoff_end_at']))
        if cached:
            return prediction_output(cached)
        features = studyhub_features(db, run, enrollment)
        score, explanation = None, None
        if features['material_interactions']:
            try:
                score, explanation = predict_explain(model, background, features, metadata['feature_order'])
            except (ValueError, RuntimeError, KeyError, TypeError) as error:
                raise ArtifactUnavailable() from error
    except ArtifactUnavailable:
        db.rollback()
        raise ApiError(503, 'MODEL_UNAVAILABLE', 'Mô hình chưa được cài đặt hoặc artifact không tương thích.', {**base, 'cutoff_end_at': base['cutoff_end_at'].isoformat(), 'status': 'model_unavailable'})
    snapshot = {**base, 'risk_score': score, 'cutoff_end_at': base['cutoff_end_at'].isoformat(), 'model_code': version.code,
        'feature_snapshot': features, 'feature_schema_version': metadata['feature_schema_version'],
        'feature_set': metadata['feature_set'], 'threshold': metadata['threshold'],
        'threshold_exceeded': score >= metadata['threshold'] if score is not None else None,
        'calibration_status': metadata['calibration_status'], 'explanation': explanation,
        'artifact_sha256': metadata['artifact_sha256']}
    row = Prediction(enrollment_id=enrollment.id, model_version_id=version.id,
        cutoff_end_at=base['cutoff_end_at'], status='ok' if score is not None else 'insufficient_data',
        risk_score=score, snapshot=snapshot, computed_at=utcnow())
    db.add(row)
    db.commit()
    return prediction_output(row)
