"""Daily v2 raw features. Inputs must already be scoped to one enrollment."""
from sqlalchemy import text
from app.engagement_features import FEATURES, feature_values

SCHEMA = 'engagement_daily_v2'
ACTIVITY = ['active_day_rate_7', 'activity_trend_7']
SCORES = ['mean_assessment_score', 'assessment_score_trend']
DEADLINES = ['assessment_submission_rate', 'overdue_assessment_count']
LIVE = FEATURES + ACTIVITY + SCORES
ALL = LIVE + DEADLINES


def extra(day, recent, previous, scores, due=None, submitted=None):
    """Scores are chronological first grades. None denotes unavailable evidence."""
    if due is not None and not 0 <= submitted <= due:
        raise ValueError('Invalid submission count')
    return {
        ACTIVITY[0]: recent / min(day + 1, 7),
        ACTIVITY[1]: (recent - previous) / 7 if day >= 13 else None,
        SCORES[0]: sum(scores) / len(scores) if scores else None,
        SCORES[1]: (scores[-1] - sum(scores[:-1]) / (len(scores)-1)) / 100 if len(scores) >= 2 else None,
        DEADLINES[0]: submitted / due if due else None,
        DEADLINES[1]: due - submitted if due is not None else None,
    }


# One statement keeps activity and first grades on the same PostgreSQL snapshot.
_DAILY = text("""
WITH views AS (
    SELECT DISTINCT timezone(:zone, e.occurred_at)::date AS viewed,
           coalesce(v.learning_document_id, v.document_id, v.id) AS resource
    FROM learning_events e JOIN document_versions v ON v.id=e.document_version_id
    WHERE e.enrollment_id=:enrollment AND e.type='page_view'
      AND e.schema_version='learning_event_v1' AND e.data_origin=:origin
      AND e.occurred_at >= :start AND e.occurred_at < :end AND e.received_at < :end
), first_grades AS (
    SELECT DISTINCT ON (q.topic_id) a.graded_at, a.id,
           100.0::float8 * a.correct_count / a.total_questions AS score
    FROM quiz_attempts a JOIN quiz_versions q ON q.id=a.quiz_version_id
    JOIN topics t ON t.id=q.topic_id
    WHERE a.enrollment_id=:enrollment AND t.course_id=:course
      AND a.status='completed' AND a.completed_at >= :start AND a.completed_at < :end
      AND a.graded_at >= :start AND a.graded_at < :end
      AND a.correct_count IS NOT NULL AND a.total_questions > 0
    ORDER BY q.topic_id, a.graded_at, a.id
)
SELECT array_agg(DISTINCT viewed), count(DISTINCT resource),
       ARRAY(SELECT score FROM first_grades ORDER BY graded_at,id)
FROM views
""")


def live_features(db, run, enrollment, start, end, day, *, evidence_counts=False):
    dates, resources, scores = db.execute(_DAILY, dict(
        zone=run.timezone, enrollment=enrollment.id, course=run.course_id,
        origin=run.data_origin, start=start, end=end)).one()
    days = [(date-run.course_run_start_date).days for date in dates or ()]
    recent = sum(d >= day-6 for d in days)
    previous = sum(day-13 <= d <= day-7 for d in days)
    base = feature_values(day, len(days), recent, max(days, default=None), resources)
    values = base | extra(day, recent, previous, scores)
    result = {key: values[key] for key in LIVE}
    if evidence_counts:
        result['scored_assessment_count'] = len(scores)
    return result


def deadline_experiment(db, run, enrollment, start, end, day, *, evidence_counts=False):
    """Replay only known historical required schedules on a test database."""
    if not (db.get_bind().url.database or '').endswith('_test'):
        raise ValueError('A frozen test database is required')
    if enrollment.course_run_id != run.id:
        raise ValueError('Enrollment does not belong to this class')
    values = live_features(db, run, enrollment, start, end, day, evidence_counts=evidence_counts)
    due, done = db.execute(text("""
        SELECT count(*), count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM quiz_attempts a WHERE a.enrollment_id=:enrollment
            AND a.quiz_version_id=q.id AND a.status='completed'
            AND a.completed_at >= :start AND a.completed_at < :end))
        FROM (
            SELECT DISTINCT ON (quiz_version_id) quiz_version_id, due_at, required
            FROM quiz_deadline_changes WHERE course_run_id=:run AND effective_at < :end
            ORDER BY quiz_version_id,effective_at DESC,id DESC
        ) d JOIN quiz_versions q ON q.id=d.quiz_version_id
        JOIN topics t ON t.id=q.topic_id
        WHERE d.required AND t.course_id=:course AND q.status IN ('published','retired')
        AND q.published_at <= d.due_at AND d.due_at >= :start AND d.due_at < :end
        AND d.due_at >= :joined
    """),dict(enrollment=enrollment.id, start=start, end=end, run=run.id,
              course=run.course_id, joined=enrollment.enrolled_at)).one()
    result = values | {DEADLINES[0]: done / due if due else None, DEADLINES[1]: due-done}
    if evidence_counts:
        result['due_assessment_count'] = due
    return result
