"""Frozen pre-phase-D report/serializer; test oracle only."""
from app.activity import *
from app.quizzes import current_quiz, quiz_items

def legacy_attempt_output(db, attempt):
    quiz = db.get(QuizVersion, attempt.quiz_version_id)
    current = current_quiz(db, quiz.topic_id)
    complete = attempt.status == 'completed'
    result = {'id': attempt.id, 'quiz_version_id': quiz.id, 'topic_id': quiz.topic_id, 'status': attempt.status, 'answer_revision': attempt.answer_revision, 'started_at': attempt.started_at, 'completed_at': attempt.completed_at, 'graded_at': attempt.graded_at, 'path_revision': attempt.path_revision, 'pass_percent': quiz.pass_percent, 'items': []}
    for item, question in quiz_items(db, quiz.id):
        chosen = attempt.answers.get(str(item.id))
        row = {'quiz_version_item_id': item.id, 'stem': question.stem, 'options': question.options, 'selected_option': chosen}
        if complete:
            row.update(correct_option=question.correct_option, is_correct=chosen == question.correct_option, explanation=question.explanation, sources=question.sources)
        result['items'].append(row)
    if complete:
        result.update(correct_count=attempt.correct_count, total_questions=attempt.total_questions, score_percent=100 * attempt.correct_count / attempt.total_questions, passed_for_attempt_version=100 * attempt.correct_count >= quiz.pass_percent * attempt.total_questions and attempt.total_questions >= quiz.min_questions, counts_for_current_mastery=current is not None and current.id == quiz.id)
    return result

def legacy_report(run_id: UUID, limit: Limit=20, offset: Offset=0, context: AuthContext=Depends(require_teacher), db: Session=Depends(get_db)):
    from app.paths import ensure_path, lock_enrollment
    run, _ = owner_run(db, run_id, context.user.id, lock=True)
    query = select(Enrollment, User).join(User, User.id == Enrollment.student_id).where(Enrollment.course_run_id == run.id)
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    rows = []
    for enrollment, user in db.execute(query.order_by(User.email, Enrollment.id).limit(limit).offset(offset)):
        page_views = db.scalar(select(func.count()).select_from(LearningEvent).where(LearningEvent.enrollment_id == enrollment.id, LearningEvent.type == 'page_view'))
        attempts = db.scalars(select(QuizAttempt).where(QuizAttempt.enrollment_id == enrollment.id).order_by(QuizAttempt.graded_at.asc().nullsfirst(), QuizAttempt.id)).all()
        latest = {}
        for attempt in attempts:
            quiz = db.get(QuizVersion, attempt.quiz_version_id)
            if attempt.status == 'completed':
                latest[quiz.topic_id] = attempt
        lock_enrollment(db, run, enrollment)
        path = ensure_path(db, run, enrollment)
        rows.append({'enrollment_id': enrollment.id, 'student_email': user.email, 'display_name': user.display_name, 'enrollment_status': enrollment.status, 'page_views': page_views, 'attempt_count': len(attempts), 'latest_results': [legacy_attempt_output(db, attempt) for attempt in latest.values()], 'learning_path': path})
    db.commit()
    return {'items': rows, 'total': total, 'limit': limit, 'offset': offset, 'data_origin': run.data_origin}
