import { StudyStatus } from '../ui/StudyStatus'
import type { CourseRun, Topic } from '../api'
import type { WorkspaceRoute } from '../workspaceNavigation'
import { Icon } from '../ui/AcademicUI'

export default function CourseOverview({
  teacher,
  run,
  topics,
  documentCount,
  quizState,
  go,
}: {
  teacher: boolean
  run?: CourseRun
  topics: Topic[]
  documentCount: number
  quizState: (topic: Topic) => string
  go: (view: WorkspaceRoute['view'], fields?: Partial<WorkspaceRoute>) => void
}) {
  return (
    <div className="academic-course-overview studio-course-overview">
      <section className="academic-course-banner">
        <div>
          <span className="eyebrow">KHÔNG GIAN HỌC PHẦN</span>
          <h2>{teacher ? 'Sẵn sàng cho buổi học tiếp theo' : 'Bắt nhịp việc học của bạn'}</h2>
          <p>
            {run?.course_title || 'Nội dung học tập'}
            {run && ` · Lớp ${run.code}`}
          </p>
          <button className="button button-primary" onClick={() => go('topics')}>
            {teacher ? 'Quản lý chủ đề' : 'Mở nội dung học phần'}
          </button>
        </div>
        <dl className="academic-course-counts">
          <div>
            <dt>Chủ đề</dt>
            <dd>{topics.length}</dd>
          </div>
          <div>
            <dt>Tài liệu</dt>
            <dd>{documentCount}</dd>
          </div>
          <div>
            <dt>Chủ đề có quiz</dt>
            <dd>{topics.filter((item) => item.quiz).length}</dd>
          </div>
        </dl>
      </section>
      <div className="academic-course-columns">
        <section className="workspace-card">
          <h3>Chủ đề học tập</h3>
          {topics.length ? (
            <ol className="academic-topic-links">
              {topics.map((item) => (
                <li key={item.id}>
                  <span className="overview-topic-number">
                    {String(topics.indexOf(item) + 1).padStart(2, '0')}
                  </span>
                  <button className="text-button" onClick={() => go('topic', { topicId: item.id })}>
                    {item.code} · {item.title}
                  </button>
                  {!teacher && <StudyStatus state={quizState(item)} />}
                </li>
              ))}
            </ol>
          ) : (
            <p>Chưa có chủ đề.</p>
          )}
        </section>
        <section className="workspace-card">
          <h3>{teacher ? 'Quản lý học phần' : 'Theo dõi việc học'}</h3>
          <p className="muted">
            {teacher
              ? 'Chuẩn bị nội dung và theo dõi lớp học từ một nơi.'
              : 'Đọc, luyện tập và theo dõi tiến bộ theo cách của bạn.'}
          </p>
          <div className="academic-course-shortcuts">
            <button className="button button-secondary" onClick={() => go('materials')}>
              <Icon name="book" />
              Mở tài liệu
              <Icon name="arrow" size={17} />
            </button>
            <button
              className="button button-secondary"
              onClick={() => go(teacher ? 'report' : 'progress')}
            >
              <Icon name="chart" />
              {teacher ? 'Xem kết quả lớp' : 'Tiến độ học tập'}
              <Icon name="arrow" size={17} />
            </button>
            <button
              className="button button-secondary"
              onClick={() => go(teacher ? 'classes' : 'roadmap')}
            >
              <Icon name="path" />
              {teacher ? 'Quản lý lớp' : 'Lộ trình học tập'}
              <Icon name="arrow" size={17} />
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
