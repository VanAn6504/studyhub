import { Icon } from './AcademicUI'
import { useState } from 'react'
import type { TopicState } from '../learningTypes'
import { StudyBanner, StudyStatus } from './StudyStatus'

export default function ProgressPortrait({
  states,
  masteredSkills,
  totalSkills,
  next,
  labels,
  onOpenTopic,
}: {
  states: TopicState[]
  masteredSkills: number
  totalSkills: number
  next: { title: string; reason: string; action: () => void }
  labels: Record<string, string>
  onOpenTopic: (id: string) => void
}) {
  const [filter, setFilter] = useState('all')
  const passed = states.filter((s) => s.state === 'mastered').length
  const scores = states.flatMap((s) => (s.score_percent === null ? [] : [s.score_percent]))
  const score = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null
  const weak = states.filter((s) => s.state === 'weak').length
  const filters = [
    ['all', 'Tất cả'],
    ['mastered', 'Đã đạt quiz'],
    ['weak', 'Cần ôn'],
    ['not_assessed', 'Chưa làm'],
    ['not_available', 'Chưa có quiz'],
  ]
  return (
    <section className="studio-progress-portrait">
      <div className="studio-portrait">
        <div className="studio-portrait-main">
          <StudyBanner title={passed + ' chủ đề đã đạt quiz'} ratio={[passed, states.length]}>
            <p>
              {weak} cần ôn · {states.filter((s) => s.state === 'not_assessed').length} chưa làm ·{' '}
              {states.filter((s) => s.state === 'not_available').length} chưa có quiz
            </p>
            <small>Tính trên toàn bộ chủ đề. Kết quả kỹ năng được đánh giá riêng.</small>
          </StudyBanner>
          <dl className="studio-portrait-numbers">
            <div>
              <dd>
                {masteredSkills} / {totalSkills}
              </dd>
              <dt>Kỹ năng đã đạt</dt>
            </div>
            <div>
              <dd>
                {score === null
                  ? '—'
                  : score.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + '%'}
              </dd>
              <dt>Điểm trung bình quiz đã chấm</dt>
            </div>
            <div>
              <dd>
                {scores.length} / {states.length}
              </dd>
              <dt>Chủ đề đã đánh giá</dt>
            </div>
          </dl>
        </div>
        <div className="studio-portrait-next">
          <span className="eyebrow">VIỆC ĐÁNG ƯU TIÊN</span>
          <h3>{next.title}</h3>
          <p>{next.reason}</p>
          <button className="button button-primary" onClick={next.action}>
            Tiếp tục từ đây <Icon name="arrow" size={17} />
          </button>
        </div>
      </div>
      <div className="studio-topic-filter">
        <h3>Các chủ đề của bạn</h3>
        <div role="group" aria-label="Lọc tiến độ chủ đề">
          {filters.map(([id, title]) => (
            <button
              key={id}
              className="text-button"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {title} · {id === 'all' ? states.length : states.filter((s) => s.state === id).length}
            </button>
          ))}
        </div>
      </div>
      <div className="study-list">
        {states
          .filter((s) => filter === 'all' || s.state === filter)
          .map((s) => (
            <details
              key={s.topic_id}
              className="study-row"
              open={s.topic_id === states.find((item) => item.state === 'weak')?.topic_id}
            >
              <summary>
                <span>
                  <b>{s.title}</b>
                  <small>
                    {s.topic_code}
                    {s.score_percent != null &&
                      ' · ' +
                        s.score_percent.toLocaleString('vi-VN', { maximumFractionDigits: 1 }) +
                        '%'}
                  </small>
                </span>
                <StudyStatus state={s.state}>{labels[s.state]}</StudyStatus>
              </summary>
              <div className="study-body">
                <p>
                  {s.state === 'mastered'
                    ? 'Bạn đã đạt ngưỡng của quiz hiện hành.'
                    : s.state === 'weak'
                      ? 'Hãy xem lại câu sai và ôn nội dung liên quan.'
                      : s.state === 'not_available'
                        ? 'Bạn vẫn có thể đọc tài liệu của chủ đề này.'
                        : 'Chưa có kết quả cho quiz hiện hành.'}
                </p>
                <button className="button button-secondary" onClick={() => onOpenTopic(s.topic_id)}>
                  {s.state === 'weak'
                    ? 'Ôn chủ đề'
                    : s.state === 'mastered'
                      ? 'Xem lại chủ đề'
                      : 'Mở chủ đề'}
                </button>
              </div>
            </details>
          ))}
      </div>
      {!states.some((s) => filter === 'all' || s.state === filter) && (
        <p className="workspace-empty">Không có chủ đề trong nhóm này.</p>
      )}
    </section>
  )
}
