import { useEffect, useState } from 'react'
import { errorMessage, request } from './api'
import type { CourseRun } from './api'
import type { QuizDeadline } from './learningTypes'

export default function QuizScheduleEditor({ run, csrfToken }: { run: CourseRun; csrfToken: string }) {
  const [items, setItems] = useState<QuizDeadline[] | null>(null)
  const [dates, setDates] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [reload, setReload] = useState(0)
  const [requirements, setRequirements] = useState<Record<string, boolean>>({})
  const [history, setHistory] = useState<Record<string, {effective_at:string; due_at:string|null; required:boolean}[]>>({})
  const base = `/teaching/runs/${run.id}/quiz-schedule`
  useEffect(() => {
    let stopped = false
    request<{ items: QuizDeadline[] }>(base)
      .then(({ items }) => { if (!stopped) setItems(items) })
      .catch(error => { if (!stopped) setError(errorMessage(error)) })
    return () => { stopped = true }
  }, [base, reload])

  async function save(item: QuizDeadline, value: string | null) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const updated = await request<QuizDeadline>(`${base}/${item.quiz_version_id}`, {
        method: 'PUT', csrfToken, body: { due_local: value, ...(item.required == null ? {} : {required: requirements[item.quiz_version_id] ?? item.required}) },
      })
      setItems(current => current?.map(row => row.quiz_version_id === item.quiz_version_id ? updated : row) ?? null)
      setDates(current => ({ ...current, [item.quiz_version_id]: updated.due_local || '' }))
      setMessage(value ? 'Đã lưu hạn nộp.' : 'Đã bỏ hạn nộp.')
      setHistory({})
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }

  async function showHistory(item: QuizDeadline) {
    try {
      const result = await request<{items:{effective_at:string;due_at:string|null;required:boolean}[]}>(`${base}/${item.quiz_version_id}/history`)
      setHistory(current => ({...current,[item.quiz_version_id]:result.items}))
    } catch (value) { setError(errorMessage(value)) }
  }

  return <section className="class-members">
    <h4>Lịch quiz · {run.code}</h4>
    <p className="muted">Giờ lớp {run.timezone}. Sinh viên vẫn có thể nộp sau hạn.</p>
    {items && items.length > 0 && <p role="status">
      Đã đặt hạn cho {items.filter(item => item.current && item.due_at).length}/{items.filter(item => item.current).length} quiz đang công bố.
    </p>}
    {error && <p role="alert" className="notice notice-error">{error}</p>}
    {message && <p role="status">{message}</p>}
    {!items && (error
      ? <button className="text-button" onClick={() => { setError(''); setReload(value => value + 1) }}>Tải lại lịch quiz</button>
      : <p role="status">Đang tải lịch quiz…</p>)}
    {items?.length === 0 && <p>Chưa có quiz công bố để đặt hạn.</p>}
    {items?.map(item => {
      const value = dates[item.quiz_version_id] ?? item.due_local ?? ''
      const label = `${item.topic_code} · ${item.title} · Quiz v${item.version}`
      return item.current ? <form className="learning-form workspace-row" key={item.quiz_version_id}
        onSubmit={event => { event.preventDefault(); if (value) void save(item, value) }}>
        <label>Hạn nộp {label}<input type="datetime-local" value={value} required disabled={busy}
          onChange={event => setDates(current => ({ ...current, [item.quiz_version_id]: event.target.value }))} /></label>
        <div className="workspace-actions">
          {item.required != null && <label>Yêu cầu bài làm<select aria-label={`Yêu cầu ${label}`} value={String(requirements[item.quiz_version_id] ?? item.required ?? true)}
            disabled={busy} onChange={e=>setRequirements(current=>({...current,[item.quiz_version_id]:e.target.value==='true'}))}>
            <option value="true">Bắt buộc</option><option value="false">Tự chọn</option>
          </select></label>}
          <button className="button button-secondary" disabled={busy || !value || (value === item.due_local && (requirements[item.quiz_version_id] ?? item.required ?? true) === (item.required ?? true))}>Lưu hạn nộp</button>
          {item.required != null && <button type="button" className="text-button" onClick={()=>void showHistory(item)}>Lịch sử thay đổi</button>}
          {item.due_at && <button type="button" className="text-button" disabled={busy}
            onClick={() => void save(item, null)}>Bỏ hạn nộp</button>}
        </div>
        {history[item.quiz_version_id] && <ul aria-label={`Lịch sử ${label}`}>
          {!history[item.quiz_version_id].length && <li>Chưa có thay đổi được ghi nhận.</li>}
          {history[item.quiz_version_id].map((change,index)=><li key={index}>
            {new Date(change.effective_at).toLocaleString('vi-VN',{timeZone:run.timezone})}
            {' · '}{change.due_at ? new Date(change.due_at).toLocaleString('vi-VN',{timeZone:run.timezone}) : 'Đã bỏ hạn'}
            {' · '}{change.required ? 'Bắt buộc' : 'Tự chọn'}
          </li>)}
        </ul>}
      </form> : <p key={item.quiz_version_id}>{label} · Phiên bản cũ · {new Date(item.due_at!).toLocaleString('vi-VN', { timeZone: run.timezone })}</p>
    })}
  </section>
}
