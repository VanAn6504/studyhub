import type { CourseRun, Topic } from '../api'
import type { Attempt, LearningActivity } from '../learningTypes'
import { useResource } from '../website/ui'
import { StudyBanner, StudyStatus } from './StudyStatus'

export function currentResult(topic: Topic, history: Attempt[]) {
  return history
    .filter(
      (a) =>
        a.topic_id === topic.id &&
        a.status === 'completed' &&
        a.quiz_version_id === topic.quiz?.published_version_id,
    )
    .sort(
      (a, b) =>
        (b.graded_at || b.completed_at || '').localeCompare(a.graded_at || a.completed_at || '') ||
        b.id.localeCompare(a.id),
    )[0]
}
export default function QuizAgenda({
  run,
  topics,
  history,
  resume,
  start,
}: {
  run: CourseRun
  topics: Topic[]
  history: Attempt[]
  resume: (a: Attempt) => void
  start: (topic: Topic) => void
}) {
  const activity = useResource<LearningActivity>('/course-runs/' + run.id + '/learning-activity')
  const writable = run.status === 'active' && run.data_origin === 'real'
  const rows = topics
    .flatMap((topic) => {
      const quiz = topic.quiz
      if (!quiz) return []
      const active = history.find(
        (a) =>
          a.topic_id === topic.id &&
          a.status === 'in_progress' &&
          a.quiz_version_id === quiz.published_version_id,
      )
      const completed = currentResult(topic, history)
      const older = history.find(
        (a) =>
          a.topic_id === topic.id &&
          a.status === 'completed' &&
          a.quiz_version_id !== quiz.published_version_id,
      )
      const due = activity.data?.schedule.find(
        (d) => d.current && d.quiz_version_id === quiz.published_version_id,
      )
      const state = active
        ? 'in_progress'
        : completed
          ? completed.passed_for_attempt_version
            ? 'mastered'
            : 'weak'
          : older
            ? 'revised'
            : 'not_assessed'
      const priority =
        due?.status === 'overdue'
          ? 0
          : due?.status === 'due_soon'
            ? 1
            : active
              ? 2
              : completed
                ? 4
                : 3
      return [{ topic, quiz, active, completed, older, due, state, priority }]
    })
    .sort(
      (a, b) =>
        a.priority - b.priority || (a.due?.due_at || 'z').localeCompare(b.due?.due_at || 'z'),
    )
  if (!rows.length) return null
  const late = rows.filter((r) => r.priority === 0).length
  const unfinished = rows.filter((r) => r.active).length
  return (
    <section className="study-agenda" aria-labelledby="course-quizzes">
      <h2 id="course-quizzes">Bài kiểm tra</h2>
      <StudyBanner
        title={
          late
            ? late + ' bài quá hạn chưa nộp'
            : unfinished
              ? unfinished + ' bài đang làm'
              : rows.filter((r) => r.completed).length + '/' + rows.length + ' quiz đã nộp'
        }
      >
        <p>
          {!writable
            ? 'Lớp chỉ xem.'
            : late
              ? 'Ưu tiên kiểm tra bài quá hạn trước khi bắt đầu bài mới.'
              : 'Kết quả bên dưới chỉ tính phiên bản hiện hành.'}
        </p>
      </StudyBanner>
      {activity.error != null && (
        <p role="alert">
          Chưa tải được hạn nộp.{' '}
          <button className="text-button" onClick={activity.retry}>
            Thử lại
          </button>
        </p>
      )}
      {rows.map(({ topic, quiz, active, completed, older, due, state }, index) => (
        <details className="study-row" key={quiz.published_version_id} open={index === 0}>
          <summary>
            <span>
              <b>{topic.title}</b>
              <small>
                {topic.code} · Bản {quiz.version} · {quiz.question_count} câu
                {completed?.score_percent != null &&
                  ' · ' +
                    completed.score_percent.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) +
                    '%'}
                {due &&
                  ' · Hạn ' +
                    new Date(due.due_at).toLocaleString('vi-VN', {
                      timeZone: run.timezone,
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
              </small>
            </span>
            <span className="study-tags">
              <StudyStatus state={state} />
              {due && <StudyStatus state={due.status} />}
            </span>
          </summary>
          <div className="study-body">
            <p>
              Ngưỡng đạt {quiz.pass_percent}%{due && ' · Giờ ' + run.timezone}
            </p>
            <div className="workspace-actions">
              {active && writable && (
                <button className="button button-primary" onClick={() => resume(active)}>
                  Tiếp tục làm
                </button>
              )}
              {completed && (
                <button className="button button-secondary" onClick={() => resume(completed)}>
                  Xem kết quả
                </button>
              )}
              {!active && !completed && writable && (
                <button className="button button-primary" onClick={() => start(topic)}>
                  {older ? 'Mở quiz bản mới' : 'Mở quiz'}
                </button>
              )}
              {older && (
                <button className="text-button" onClick={() => resume(older)}>
                  Xem kết quả bản cũ
                </button>
              )}
            </div>
          </div>
        </details>
      ))}
    </section>
  )
}
