import type { LearningPath } from './learningTypes'

export const skillStateLabels = {
  mastered: 'Đã có đủ bằng chứng đạt kỹ năng', needs_review: 'Cần ôn thêm', insufficient_evidence: 'Chưa đủ bằng chứng',
}
export const skillReasons: Record<string, string> = {
  skill_prerequisite: 'Học kỹ năng nền tảng này trước khi chuyển sang kỹ năng phụ thuộc.',
  skill_needs_review: 'Các câu trả lời gần nhất cho thấy kỹ năng này cần được ôn thêm.',
  skill_insufficient: 'Làm thêm những câu hỏi được gắn với kỹ năng để có đủ cơ sở đánh giá.',
}
export default function AdaptiveSkills({ path, readOnly, onRead, onQuiz, onAsk }: {
  path: LearningPath; readOnly: boolean
  onRead: (material: { document_version_id: string; title: string; page_start: number }, topicId?: string) => void
  onQuiz: (topicId: string, quizVersionId?: string) => void
  onAsk: (topicId: string) => void
}) {
  const skills = path.skill_states ?? []
  return <section className="skill-progress" aria-labelledby="skill-progress-title">
    <h3 id="skill-progress-title">Tiến bộ kỹ năng</h3>
    {!skills.length ? <p>Giảng viên chưa cấu hình kỹ năng cho học phần. Bạn có thể tiếp tục học và làm quiz theo chủ đề.</p> : <>
    <p>Đánh giá dựa trên câu trả lời quiz đã chấm. Cần ít nhất 3 câu hỏi khác nhau và đúng từ 80% để ghi nhận đạt kỹ năng.</p>
    <p role="status">{skills.filter(skill => skill.state === 'mastered').length}/{skills.length} kỹ năng đã có đủ bằng chứng đạt.</p>
    <ul className="path-steps">{skills.map(skill => {
      const step = path.skill_steps?.find(step => step.skill_id === skill.skill_id)
      return <li key={skill.skill_id}>
        <h4>{skill.code} · {skill.title}</h4>
        <p><strong>{skillStateLabels[skill.state]}</strong></p>
        <p>{skill.evidence_count} câu hỏi khác nhau đã được đánh giá · {skill.correct_count} câu đúng.</p>
        {skill.state === 'insufficient_evidence' && <p>Cần thêm {Math.max(0, skill.min_questions - skill.evidence_count)} câu hỏi khác nhau để đủ cơ sở đánh giá.</p>}
        {skill.mapped_question_count < skill.min_questions && <p>Giảng viên cần gắn thêm câu hỏi cho kỹ năng này.</p>}
        {step && <>
          <p>{skillReasons[step.reason]}</p>
          {step.materials.map(material => <button className="text-button"
            key={material.document_version_id + ':' + material.page_start}
            onClick={() => onRead(material, step.topic_id)}>
            Ôn {material.document_code} · trang {material.page_start}–{material.page_end}
          </button>)}
          {!step.materials.length && <p>Chưa có tài liệu ôn tập được công bố cho kỹ năng này.</p>}
          {!readOnly && step.quiz_version_id
            ? <button className="button button-secondary" onClick={() => onQuiz(step.topic_id, step.quiz_version_id!)}>Luyện kỹ năng {skill.code}</button>
            : !readOnly && <p>Chưa có quiz đang công bố với câu hỏi của kỹ năng này.</p>}
          {!readOnly && <button className="text-button" onClick={() => onAsk(step.topic_id)}>Hỏi trợ giảng về {skill.code}</button>}
        </>}
      </li>
    })}</ul></>}
  </section>
}
