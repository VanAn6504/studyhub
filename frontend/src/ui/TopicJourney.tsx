import type { Topic } from '../api'
import type { LearningPath } from '../learningTypes'
import { Icon } from './AcademicUI'

export default function TopicJourney({
  topics,
  path,
  readOnly,
  labels,
  reasons,
  onQuiz,
  onOpenTopic,
  onSkills,
  selected,
  onSelect,
}: {
  selected: string
  onSelect: (id: string) => void
  topics: Topic[]
  path: LearningPath
  readOnly: boolean
  labels: Record<string, string>
  reasons: Record<string, string>
  onQuiz: (id: string, version?: string) => void
  onOpenTopic: (id: string) => void
  onSkills: () => void
}) {
  const current =
    topics.find((t) => t.id === selected) ||
    topics.find((t) => t.id === path.steps[0]?.topic_id) ||
    topics[0]
  if (!current) return <p className="workspace-empty">Học phần chưa có chủ đề.</p>
  const state = path.topic_states.find((s) => s.topic_id === current.id)
  const step = path.steps.find((s) => s.topic_id === current.id)
  const skills = path.skill_states?.filter((s) => s.topic_id === current.id) || []
  return (
    <section className="studio-journey roadmap-topics" aria-labelledby="roadmap-topics">
      <div className="studio-journey-heading">
        <h3 id="roadmap-topics">Lộ trình theo chủ đề</h3>
        <p>
          Chọn một điểm dừng để xem nội dung và kỹ năng liên quan. Thứ tự là gợi ý; quyền học giữ
          theo lớp.
        </p>
      </div>
      {path.warnings.length > 0 && (
        <p className="notice">Có chủ đề tiên quyết chưa có quiz để đánh giá.</p>
      )}
      <div className="studio-journey-map" aria-label="Các điểm dừng học tập">
        {topics.map((t, index) => {
          const s = path.topic_states.find((s) => s.topic_id === t.id)
          return (
            <button
              key={t.id}
              className={`studio-station ${s?.state || ''}`}
              aria-pressed={current.id === t.id}
              onClick={() => onSelect(t.id)}
            >
              <span className="studio-station-index">
                {s?.state === 'mastered' ? (
                  <Icon name="check" size={16} />
                ) : (
                  String(index + 1).padStart(2, '0')
                )}
              </span>
              <strong>{t.title}</strong>
              <span className={`path-state path-${s?.state || 'unknown'}`}>
                {s?.state === 'mastered' ? 'Đạt quiz' : labels[s?.state || ''] || 'Chưa có dữ liệu'}
              </span>
            </button>
          )
        })}
      </div>
      <div className="studio-journey-detail">
        <div>
          <span className="eyebrow">ĐIỂM DỪNG · {current.code}</span>
          <h3>{current.title}</h3>
          <p>
            {step
              ? reasons[step.reason] || 'Xem tài liệu và quiz của chủ đề.'
              : 'Tiếp tục đọc và kiểm tra kiến thức của chủ đề này.'}
          </p>
          {state?.score_percent !== null && state?.score_percent !== undefined && (
            <p>
              Quiz hiện hành:{' '}
              {state.score_percent.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%.
            </p>
          )}
          <div className="guidance-actions">
            <button className="button button-primary" onClick={() => onOpenTopic(current.id)}>
              Mở nội dung <Icon name="arrow" size={16} />
            </button>
            {!readOnly && state?.quiz_version_id && (
              <button
                className="button button-secondary"
                onClick={() => onQuiz(current.id, state.quiz_version_id!)}
              >
                Mở quiz {current.code}
              </button>
            )}
          </div>

        </div>
        <div className="studio-journey-skills">
          <span className="eyebrow">KỸ NĂNG TRONG CHỦ ĐỀ</span>
          {skills.length ? (
            skills.map((s) => (
              <div key={s.skill_id}>
                <strong>{s.title}</strong>
                <p>
                  {s.state === 'mastered'
                    ? 'Đã đạt'
                    : s.state === 'needs_review'
                      ? 'Cần ôn'
                      : 'Chưa đủ dữ liệu đánh giá'}
                  {s.evidence_count > 0 ? ` · ${s.correct_count}/${s.evidence_count} câu đúng` : ''}
                </p>
              </div>
            ))
          ) : (
            <p>Giảng viên chưa cấu hình kỹ năng cho chủ đề này.</p>
          )}
          <button className="button button-secondary" onClick={onSkills}>
            Mở bàn học kỹ năng <Icon name="arrow" size={16} />
          </button>
        </div>
      </div>
    </section>
  )
}
