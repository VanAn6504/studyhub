import { StudyStatus } from './ui/StudyStatus'
import { useState } from 'react'
import SkillPractice, { type Practice } from './SkillPractice'
import type { LearningPath, SkillStep } from './learningTypes'

export const skillStateLabels = {
  mastered: 'Đã có đủ bằng chứng đạt kỹ năng',
  needs_review: 'Cần ôn thêm',
  insufficient_evidence: 'Chưa đủ bằng chứng',
}
export const skillReasons: Record<string, string> = {
  skill_prerequisite: 'Học kỹ năng nền tảng này trước khi chuyển sang kỹ năng phụ thuộc.',
  skill_needs_review: 'Các câu trả lời gần nhất cho thấy kỹ năng này cần được ôn thêm.',
  skill_insufficient: 'Làm thêm những câu hỏi được gắn với kỹ năng để có đủ cơ sở đánh giá.',
}
type Props = {
  bench?: boolean
  runId: string
  csrfToken: string
  completedSkills: ReadonlySet<string>
  onDone: (skillId: string, title: string, result: Practice) => void
  onExpired: () => void
  path: LearningPath
  readOnly: boolean
  onRead: (
    material: { document_version_id: string; title: string; page_start: number },
    topicId?: string,
  ) => void
  onQuiz: (topicId: string, quizVersionId?: string) => void
  onAsk: (
    topicId: string,
    skill?: {
      id: string
      title: string
      material: { document_version_id: string; page_start: number }
    },
  ) => void
}

export default function AdaptiveSkills({
  bench = false,
  path,
  readOnly,
  onRead,
  onQuiz,
  onAsk,
  runId,
  csrfToken,
  completedSkills,
  onDone,
  onExpired,
}: Props) {
  const skills = path.skill_states ?? []
  const [filter, setFilter] = useState('all')
  const [showAll, setShowAll] = useState(false)
  const [selectedSkill, setSelectedSkill] = useState('')
  const mastered = skills.filter((skill) => skill.state === 'mastered')
  const tiers = path.tiers ?? [{ code: 'WEAK_SKILLS', skills: path.skill_steps ?? [] }]
  const filteredSkills = skills.filter(s => filter === 'all' || s.state === filter)
  const selected = filteredSkills.find(s => s.skill_id === selectedSkill) || filteredSkills.find(s => s.skill_id === tiers[0]?.skills[0]?.skill_id) || filteredSkills[0]
  // Keep backend priority order; pagination only hides rows, preserving active practice forms.
  const visibleIds = new Set(
    tiers
      .flatMap((tier) => tier.skills)
      .filter((skill) => filter === 'all' || skill.state === filter)
      .filter(skill => !bench || skill.skill_id === selected?.skill_id)
      .slice(0, bench || showAll ? undefined : 5)
      .map((skill) => skill.skill_id),
  )
  const filteredCount = tiers
    .flatMap((tier) => tier.skills)
    .filter((skill) => filter === 'all' || skill.state === filter).length

  function materialsByDocument(step: SkillStep) {
    const groups = new Map<
      string,
      { title: string; code: string; materials: SkillStep['materials'] }
    >()
    for (const material of step.materials) {
      const group = groups.get(material.document_version_id)
      if (group) group.materials.push(material)
      else
        groups.set(material.document_version_id, {
          title: material.title,
          code: material.document_code,
          materials: [material],
        })
    }
    return [...groups.entries()]
  }

  return (
    <section className={`skill-progress ${bench ? 'skill-bench' : ''}`} aria-labelledby="skill-progress-title">
      <h3 id="skill-progress-title">Tiến bộ kỹ năng</h3>
      {!skills.length ? (
        <p>
          Giảng viên chưa cấu hình kỹ năng cho học phần. Bạn có thể tiếp tục học và làm quiz theo
          chủ đề.
        </p>
      ) : (
        <>
          <dl className="skill-summary">
            <div>
              <dt>Đã đạt</dt>
              <dd>
                {mastered.length}/{skills.length}
              </dd>
            </div>
            <div>
              <dt>Cần ôn</dt>
              <dd>{skills.filter((skill) => skill.state === 'needs_review').length}</dd>
            </div>
            <div>
              <dt>Chưa đủ bằng chứng</dt>
              <dd>{skills.filter((skill) => skill.state === 'insufficient_evidence').length}</dd>
            </div>
          </dl>
          <progress
            max={skills.length || 1}
            value={mastered.length}
            aria-label="Tỷ lệ đạt kỹ năng"
          />
          <label className="skill-filter">
            Hiển thị kỹ năng
            <select
              aria-label="Hiển thị kỹ năng"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value)
                setShowAll(false)
              }}
            >
              <option value="all">Tất cả</option>
              <option value="needs_review">Cần ôn</option>
              <option value="insufficient_evidence">Chưa đủ bằng chứng</option>
              <option value="mastered">Đã đạt</option>
            </select>
          </label>
          {bench && <label className="skill-bench-mobile-picker">Chọn kỹ năng<select value={selected?.skill_id || ''} onChange={e => setSelectedSkill(e.target.value)}>{filteredSkills.map(s => <option key={s.skill_id} value={s.skill_id}>{s.title}</option>)}</select></label>}
          {bench && <nav className="skill-bench-navigation" aria-label="Chọn kỹ năng để ôn tập">
            {filteredSkills.map(s => <button key={s.skill_id} aria-pressed={selected?.skill_id === s.skill_id} onClick={() => setSelectedSkill(s.skill_id)}><small>{s.code}</small><strong>{s.title}</strong><StudyStatus state={s.state==='needs_review'?'weak':s.state}>{s.state === 'mastered' ? 'Đã đạt' : s.state === 'needs_review' ? 'Cần ôn' : 'Chưa đánh giá'}</StudyStatus><small>{s.evidence_count ? `${s.correct_count}/${s.evidence_count} câu đúng` : 'Chưa làm bài đánh giá'}</small></button>)}
          </nav>}
          {filter !== 'all' && !skills.some((skill) => skill.state === filter) && (
            <p role="status">Không có kỹ năng phù hợp với bộ lọc.</p>
          )}
          <details className="skill-method">
            <summary>Cách đánh giá kỹ năng</summary>
            <p>
              Bằng chứng lấy từ các câu hỏi khác nhau đã chấm. Mỗi kỹ năng cần đủ số câu theo quy
              tắc hiện hành để kết luận.
            </p>
          </details>
          {tiers
            .filter((tier) => tier.skills.length > 0)
            .map((tier) => (
              <section
                className="skill-tier"
                key={tier.code}
                hidden={!tier.skills.some((skill) => visibleIds.has(skill.skill_id))}
              >
                <h4>
                  {
                    {
                      PREREQUISITES: 'Tầng 1: Củng cố nền tảng',
                      WEAK_SKILLS: 'Tầng 2: Kỹ năng cần làm chủ',
                      ADVANCED: 'Tầng 3: Mở rộng kiến thức',
                    }[tier.code]
                  }
                </h4>
                <ul className="path-steps">
                  {tier.skills.map((skill) => {
                    const step = path.skill_steps?.find((item) => item.skill_id === skill.skill_id)
                    return (
                      <li key={skill.skill_id} hidden={!visibleIds.has(skill.skill_id)}>
                        <details className="skill-row-details" open={bench ? selected?.skill_id === skill.skill_id : undefined}>
                          <summary>
                            <strong>{skill.title}</strong>
                            <small>{skill.code}</small>
                            <span className={`skill-state skill-${skill.state}`}>
                              {skillStateLabels[skill.state]}
                            </span>
                            <span>
                              {skill.evidence_count ? `Đúng ${skill.correct_count}/${skill.evidence_count} câu đã đánh giá` : 'Chưa làm bài đánh giá'}
                            </span>
                          </summary>
                          <div className="skill-expanded">
                            <p>
                              {skill.evidence_count} câu hỏi khác nhau đã được đánh giá ·{' '}
                              {skill.correct_count} câu đúng.
                            </p>
                            {skill.state === 'insufficient_evidence' && (
                              <p>
                                Cần thêm {Math.max(0, skill.min_questions - skill.evidence_count)}{' '}
                                câu hỏi khác nhau để đủ cơ sở đánh giá.
                              </p>
                            )}
                            {skill.mapped_question_count < skill.min_questions && (
                              <p>Giảng viên cần gắn thêm câu hỏi cho kỹ năng này.</p>
                            )}
                            {step && (
                              <>
                                <p className="muted">{skillReasons[step.reason]}</p>
                                <div className="skill-material-groups">
                                  {materialsByDocument(step).map(([version, group]) => (
                                    <div className="skill-material-chips" key={version}>
                                      <strong title={group.title}>Ôn {group.code}</strong>
                                      {group.materials.map((material) => (
                                        <button
                                          className="text-button"
                                          key={`${version}:${material.page_start}:${material.page_end}`}
                                          onClick={() => onRead(material, step.topic_id)}
                                        >
                                          Trang {material.page_start}
                                          {material.page_end !== material.page_start &&
                                            `–${material.page_end}`}
                                        </button>
                                      ))}
                                    </div>
                                  ))}
                                </div>
                                {!step.materials.length && <p>Chưa có tài liệu ôn tập.</p>}
                                <div className="skill-actions">
                                  {!readOnly &&
                                    skill.practice_available !== false &&
                                    !completedSkills.has(skill.skill_id) && (
                                      <SkillPractice
                                        runId={runId}
                                        skillId={skill.skill_id}
                                        csrfToken={csrfToken}
                                        onDone={(result) =>
                                          onDone(skill.skill_id, skill.title, result)
                                        }
                                        onExpired={onExpired}
                                      />
                                    )}
                                  {!readOnly && step.quiz_version_id && (
                                    <button
                                      className="button button-secondary"
                                      onClick={() => onQuiz(step.topic_id, step.quiz_version_id!)}
                                    >
                                      Quiz chủ đề {step.topic_code}
                                    </button>
                                  )}
                                  {!readOnly && (
                                    <button
                                      className="text-button"
                                      aria-label={`Hỏi trợ giảng về ${skill.code}`}
                                      onClick={() =>
                                        onAsk(
                                          step.topic_id,
                                          step.materials[0]
                                            ? {
                                                id: skill.skill_id,
                                                title: skill.title,
                                                material: step.materials[0],
                                              }
                                            : undefined,
                                        )
                                      }
                                    >
                                      Hỏi AI
                                    </button>
                                  )}
                                </div>
                                {!readOnly && skill.practice_available === false && (
                                  <p className="muted">Chưa có bài luyện tập.</p>
                                )}
                              </>
                            )}
                          </div>
                        </details>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          {!bench && filteredCount > 5 && (
            <button
              className="text-button skill-show-all"
              onClick={() => setShowAll((value) => !value)}
              aria-expanded={showAll}
            >
              {showAll ? 'Thu gọn danh sách' : `Xem tất cả ${filteredCount} kỹ năng`}
            </button>
          )}
          {bench && selected?.state === 'mastered' && <section className="skill-bench-mastered"><span className="skill-state">Đã đạt</span><h3>{selected.title}</h3><p>Đúng {selected.correct_count}/{selected.evidence_count} câu khác nhau đã được đánh giá. Đã đủ bằng chứng đạt kỹ năng.</p><p className="muted">Kết quả luyện tập đã nộp vẫn có thể xem ở phần kết quả của lớp.</p></section>}
          {!bench && (filter === 'all' || filter === 'mastered') && mastered.length > 0 && (
            <details className="mastered-skills">
              <summary>Kỹ năng đã đạt</summary>
              <ul>
                {mastered.map((skill) => (
                  <li key={skill.skill_id}>
                    <strong>{skill.title}</strong>
                    <small>
                      {skill.code} · Đúng {skill.correct_count}/{skill.evidence_count} câu
                    </small>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  )
}
