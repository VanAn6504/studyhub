import { useState } from 'react'
import type { TopicState } from '../learningTypes'
import { Icon } from './AcademicUI'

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
    ['mastered', 'Đạt quiz'],
    ['weak', 'Cần ôn'],
    ['not_assessed', 'Chưa đánh giá'],
    ['not_available', 'Chưa có quiz'],
  ]
  return (
    <section className="studio-progress-portrait">
      <div className="studio-portrait">
        <div className="studio-portrait-main">
          <span className="eyebrow">TOÀN BỘ HỌC PHẦN</span>
          <h3>Mỗi chủ đề là một bước tiến.</h3>
          <div className="studio-big-figure">
            <strong>
              {passed}
              <small> / {states.length}</small>
            </strong>
            <p>
              chủ đề đã đạt quiz
              <br />
              <small>{weak ? `${weak} chủ đề cần ôn` : 'Theo quiz hiện hành đã chấm'}</small>
            </p>
          </div>
          <div className="studio-segments" aria-label={`${passed}/${states.length} chủ đề đã đạt`}>
            {states.map((s) => (
              <span
                key={s.topic_id}
                className={s.state}
                title={`${s.title}: ${labels[s.state] || 'Chưa có dữ liệu'}`}
              />
            ))}
          </div>
          <p className="studio-small-note">
            Đạt quiz chủ đề và làm chủ từng kỹ năng là hai kết quả riêng.
          </p>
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
              <dt>Điểm quiz hiện hành</dt>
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
      <div className="studio-topic-grid">
        {states
          .filter((s) => filter === 'all' || s.state === filter)
          .map((s, index) => (
            <article className={`studio-topic-card ${s.state}`} key={s.topic_id}>
              <small>
                {s.topic_code} · {String(index + 1).padStart(2, '0')}
              </small>
              <h4>{s.title}</h4>
              <span className={`path-state path-${s.state}`}>
                {s.state === 'mastered' ? 'Đạt quiz' : labels[s.state] || 'Chưa có dữ liệu'}
              </span>
              <button
                className="studio-topic-open"
                aria-label={`Mở chủ đề ${s.title}`}
                onClick={() => onOpenTopic(s.topic_id)}
              >
                <Icon name="arrow" size={18} />
              </button>
            </article>
          ))}
      </div>
      {!states.some((s) => filter === 'all' || s.state === filter) && (
        <p className="workspace-empty">Không có chủ đề trong nhóm này.</p>
      )}
    </section>
  )
}
