"""Plan four private synthetic timelines for an existing demo student; never fake scores."""
import argparse
from datetime import datetime, time, timedelta
import json
from uuid import NAMESPACE_URL, UUID, uuid5
from zoneinfo import ZoneInfo

from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.complete_sample_courses import digest
from app.db import get_engine
from app.features import CUTOFF_DAY
from app.learning_models import Document, DocumentVersion, LearningEvent
from app.models import Course, CourseRun, Enrollment, User

SCENARIOS = {
    'DEMO_STEADY': ('Có hoạt động đọc đều', tuple(range(0, CUTOFF_DAY + 1, 2))),
    'DEMO_SUPPORT': ('Chỉ đọc ở đầu cửa sổ', (0,)),
    'DEMO_NO_DATA': ('Chưa có hoạt động đọc', ()),
    'DEMO_EARLY': ('Chưa đến mốc quan sát', ()),
}


def plan_demo(db, course_code, student_email):
    course = db.scalar(select(Course).where(Course.code == course_code))
    student = db.scalar(select(User).where(User.email == student_email.strip().lower(), User.role == 'student', User.is_active.is_(True)))
    if not course or not student:
        raise ValueError('Course or active demo student not found')
    version = db.scalar(select(DocumentVersion).join(Document).where(Document.course_id == course.id,
        Document.status == 'published', Document.deleted_at.is_(None), DocumentVersion.status == 'ready').order_by(Document.code, DocumentVersion.version.desc()).limit(1))
    if not version:
        raise ValueError('Publish a PDF before preparing demo timelines')
    today = datetime.now(ZoneInfo('Asia/Bangkok')).date()
    plan = dict(course_id=str(course.id), student_id=str(student.id), document_version_id=str(version.id), scenarios=[])
    for code, (description, days) in SCENARIOS.items():
        run = db.scalar(select(CourseRun).where(CourseRun.course_id == course.id, CourseRun.code == code))
        if run and (run.data_origin != 'synthetic' or run.status != 'closed' or run.listed or run.enrollment_mode != 'invite_only'):
            raise ValueError(f'{code}: existing run is not a private synthetic timeline; refusing to modify')
        enrollment = db.scalar(select(Enrollment).where(Enrollment.course_run_id == run.id, Enrollment.student_id == student.id)) if run else None
        if enrollment and enrollment.status != 'active':
            raise ValueError(f'{code}: disabled enrollment cannot be reactivated')
        present = set(db.scalars(select(LearningEvent.client_event_id).where(LearningEvent.enrollment_id == enrollment.id))) if enrollment else set()
        event_days = [day for day in days if not enrollment or uuid5(NAMESPACE_URL,f'studyhub:forecast-demo:{enrollment.id}:{day}') not in present]
        plan['scenarios'].append(dict(code=code, description=description, run_id=str(run.id) if run else None,
            enrollment_id=str(enrollment.id) if enrollment else None,
            start_date=str(run.course_run_start_date if run else today - timedelta(days=0 if code == 'DEMO_EARLY' else 60)),
            event_days=event_days))
    return plan


def apply_demo(db, plan, expected_digest):
    if digest(plan) != expected_digest:
        raise ValueError('Demo plan digest does not match')
    course = db.scalar(select(Course).where(Course.id == UUID(plan['course_id'])).with_for_update())
    student = db.get(User, UUID(plan['student_id']))
    fresh = plan_demo(db, course.code, student.email)
    if digest(fresh) != expected_digest:
        raise ValueError('Demo state changed; review a fresh plan')
    for scenario in fresh['scenarios']:
        run = db.get(CourseRun, UUID(scenario['run_id'])) if scenario['run_id'] else None
        if not run:
            run = CourseRun(course_id=course.id, code=scenario['code'], course_run_start_date=datetime.fromisoformat(scenario['start_date']).date(),
                timezone='Asia/Bangkok', status='closed', data_origin='synthetic', listed=False, enrollment_mode='invite_only')
            db.add(run); db.flush()
        enrollment = db.get(Enrollment, UUID(scenario['enrollment_id'])) if scenario['enrollment_id'] else None
        if not enrollment:
            enrollment = Enrollment(course_run_id=run.id, student_id=student.id, status='active'); db.add(enrollment); db.flush()
        for day in scenario['event_days']:
            at = datetime.combine(run.course_run_start_date + timedelta(days=day), time(12), ZoneInfo(run.timezone))
            db.add(LearningEvent(enrollment_id=enrollment.id,
                client_event_id=uuid5(NAMESPACE_URL,f'studyhub:forecast-demo:{enrollment.id}:{day}'),
                viewer_session_id=uuid5(NAMESPACE_URL,f'studyhub:forecast-demo:{enrollment.id}:viewer'),
                type='page_view', document_version_id=UUID(plan['document_version_id']), pdf_page=1,
                occurred_at=at, received_at=at, data_origin='synthetic'))
    db.flush()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--course-code', required=True)
    parser.add_argument('--student-email', required=True)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--expect-plan-sha256')
    parser.add_argument('--allow-existing-database', action='store_true')
    args = parser.parse_args();engine = get_engine()
    if args.apply and (not args.expect_plan_sha256 or (not (make_url(engine.url).database or '').endswith('_test') and not args.allow_existing_database)):
        parser.error('Apply requires the reviewed digest and _test DB, or explicit existing-database approval after backup')
    with Session(engine) as db:
        if not args.apply:db.execute(text('SET TRANSACTION READ ONLY'))
        plan = plan_demo(db, args.course_code, args.student_email)
        if args.apply:apply_demo(db,plan,args.expect_plan_sha256);db.commit()
        else:db.rollback()
        print(json.dumps(dict(applied=args.apply,plan_sha256=digest(plan),data_origin='synthetic',
            scenarios=[dict(code=s['code'],description=s['description'],new_run=s['run_id'] is None,new_enrollment=s['enrollment_id'] is None,events_added=len(s['event_days'])) for s in plan['scenarios']],
            note='No scores, quiz answers or real activity are fabricated. Compute predictions using the existing model; labels are not guaranteed.'),ensure_ascii=False,indent=2))


if __name__ == '__main__':main()
