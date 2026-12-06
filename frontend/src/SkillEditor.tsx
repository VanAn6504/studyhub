import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { errorMessage, request } from './api'
import type { Session, Topic } from './api'
import type { LearningDocument, QuestionVersion } from './learningTypes'

type Pages = { document_version_id: string; page_start: number; page_end: number }
export type Skill = {
  id: string; course_id: string; topic_id: string; code: string; title: string
  prerequisite_ids: string[]; question_version_ids: string[]; materials: Pages[]
}
const empty = () => ({ id: '', code: '', title: '', prerequisite_ids: [] as string[],
  question_version_ids: [] as string[], materials: [] as Pages[] })

export default function SkillEditor({ expanded = false, courseId, topic, questions, documents, session, onChanged, onDirtyChange, onBusyChange }: {
  expanded?: boolean; courseId: string; topic: Topic; questions: QuestionVersion[]; documents: LearningDocument[]; session: Session
  onChanged: () => void; onDirtyChange: (dirty: boolean) => void; onBusyChange: (busy: boolean) => void
}) {
  const [skills, setSkills] = useState<Skill[]>([])
  const [form, setForm] = useState(empty)
  const [original, setOriginal] = useState(JSON.stringify(empty()))
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [open, setOpen] = useState(false)
  const dirty = JSON.stringify(form) !== original
  const versions = documents.flatMap(document => document.versions.map(version => ({ ...version, document })))
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])
  useEffect(() => { onBusyChange(busy) }, [busy, onBusyChange])
  useEffect(() => () => { onDirtyChange(false); onBusyChange(false) }, [onDirtyChange, onBusyChange])
  useEffect(() => {
    if (!open) return
    let stopped = false
    setLoading(true)
    request<{ items: Skill[] }>(`/courses/${courseId}/skills`)
      .then(value => { if (!stopped) { setSkills(value.items); setError('') } })
      .catch(error => { if (!stopped) setError(errorMessage(error)) })
      .finally(() => { if (!stopped) setLoading(false) })
    return () => { stopped = true }
  }, [courseId, reload, open])

  function select(id: string) {
    if (dirty && !window.confirm('Thông tin kỹ năng chưa lưu. Bỏ thay đổi và chọn kỹ năng khác?')) return
    const skill = skills.find(skill => skill.id === id)
    const next = skill ? { id: skill.id, code: skill.code, title: skill.title, prerequisite_ids: skill.prerequisite_ids,
      question_version_ids: skill.question_version_ids, materials: skill.materials } : empty()
    setForm(next); setOriginal(JSON.stringify(next)); setMessage('')
  }
  function toggle(field: 'prerequisite_ids' | 'question_version_ids', id: string) {
    setForm(form => ({ ...form, [field]: form[field].includes(id) ? form[field].filter(value => value !== id) : [...form[field], id] }))
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('')
    try {
      const skill = await request<Skill>(form.id ? `/skills/${form.id}` : `/topics/${topic.id}/skills`, {
        method: form.id ? 'PATCH' : 'POST', csrfToken: session.csrf_token, body: { code: form.code, title: form.title },
      })
      // Preserve the created ID if mapping validation fails, so retry edits the same skill.
      setForm(current => ({ ...current, id: skill.id }))
      const saved = await request<Skill>(`/skills/${skill.id}/mapping`, {
        method: 'PUT', csrfToken: session.csrf_token,
        body: { prerequisite_ids: form.prerequisite_ids, question_version_ids: form.question_version_ids, materials: form.materials },
      })
      const next = { ...form, id: saved.id }
      setOriginal(JSON.stringify(next)); setReload(value => value + 1)
      setMessage('Đã lưu kỹ năng và nguồn học.'); onChanged()
    } catch (error) { setError(errorMessage(error)); setReload(value => value + 1) }
    finally { setBusy(false) }
  }
  useEffect(() => { if (expanded) setOpen(true) }, [expanded])
  return <details open={open} className="skill-editor" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Kỹ năng của chủ đề</summary>
    <p>Gắn câu hỏi để đánh giá kỹ năng và chọn trang tài liệu để hướng dẫn ôn tập.</p>
    {loading && <p role="status">Đang tải kỹ năng…</p>}
    {error && <p role="alert" className="notice notice-error">{error}</p>}
    {message && <p role="status">{message}</p>}
    <form className="learning-form" onSubmit={save}>
      <fieldset disabled={busy || loading}>
        <label>Kỹ năng cần biên tập<select aria-label="Kỹ năng cần biên tập" value={form.id} onChange={event => select(event.target.value)}>
          <option value="">Tạo kỹ năng mới</option>
          {skills.filter(skill => skill.topic_id === topic.id).map(skill =>
            <option key={skill.id} value={skill.id}>{skill.code} · {skill.title}</option>)}
        </select></label>
        <label>Mã kỹ năng<input required pattern="[A-Za-z0-9][A-Za-z0-9_-]*" maxLength={64}
          value={form.code} onChange={event => setForm({ ...form, code: event.target.value })} /></label>
        <label>Tên kỹ năng<input required maxLength={200} value={form.title}
          onChange={event => setForm({ ...form, title: event.target.value })} /></label>
        <details><summary>Kỹ năng cần học trước</summary>
          {skills.filter(skill => skill.id !== form.id).map(skill => <label key={skill.id}>
            <input type="checkbox" checked={form.prerequisite_ids.includes(skill.id)}
              onChange={() => toggle('prerequisite_ids', skill.id)} />{skill.code} · {skill.title}
          </label>)}
          {!skills.filter(skill => skill.id !== form.id).length && <p>Chưa có kỹ năng khác trong học phần.</p>}
        </details>
        <details><summary>Câu hỏi dùng làm bằng chứng</summary>
          <p>Mỗi phiên bản câu hỏi được gắn riêng. Chọn ít nhất 3 câu hỏi khác nhau để có đủ bằng chứng đánh giá.</p>
          {questions.map(question => <label key={question.id}>
            <input type="checkbox" checked={form.question_version_ids.includes(question.id)}
              onChange={() => toggle('question_version_ids', question.id)} />
            {question.code} · bản {question.version} · {question.stem}
          </label>)}
          {!questions.length && <p>Thêm câu hỏi trước khi gắn bằng chứng cho kỹ năng.</p>}
        </details>
        <h4>Trang tài liệu để ôn kỹ năng</h4>
        {form.materials.map((pages, index) => <div className="rag-range" key={index}>
          <label>PDF cho kỹ năng<select aria-label="PDF cho kỹ năng" required value={pages.document_version_id} onChange={event =>
            setForm({ ...form, materials: form.materials.map((row, i) => i === index ? { ...row, document_version_id: event.target.value } : row) })}>
            <option value="">Chọn PDF</option>
            {versions.map(version => <option key={version.id} value={version.id}>
              {version.document.code} · bản {version.version}</option>)}
          </select></label>
          <div className="learning-form-grid">{(['page_start', 'page_end'] as const).map(field => <label key={field}>
            {field === 'page_start' ? 'Từ trang' : 'Đến trang'}
            <input type="number" min={1} max={versions.find(version => version.id === pages.document_version_id)?.page_count || 2000}
              required value={pages[field]} onChange={event => setForm({ ...form, materials: form.materials.map((row, i) =>
                i === index ? { ...row, [field]: Number(event.target.value) } : row) })} />
          </label>)}</div>
          <button type="button" className="text-button" onClick={() =>
            setForm({ ...form, materials: form.materials.filter((_, i) => i !== index) })}>Bỏ khoảng trang</button>
        </div>)}
        <div className="workspace-actions">
          <button type="button" className="button button-secondary" disabled={form.materials.length >= 100} onClick={() =>
            setForm({ ...form, materials: [...form.materials, { document_version_id: '', page_start: 1, page_end: 1 }] })}>Thêm khoảng trang</button>
          <button className="button button-primary">Lưu kỹ năng</button>
        </div>
      </fieldset>
    </form>
  </details>
}
