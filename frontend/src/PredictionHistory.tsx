import { useEffect, useState } from 'react'
import { ApiError, errorMessage, request } from './api'
import type { PredictionResult } from './learningTypes'

export default function PredictionHistory({ runId, timezone, updatedAt, modelCode, onExpired }: {
  runId: string; timezone: string; updatedAt?: string; modelCode?: string; onExpired: () => void
}) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<PredictionResult[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    let stopped = false
    setLoading(true)
    setError('')
    setItems([])
    request<{ items: PredictionResult[] }>('/course-runs/' + runId + '/prediction-history')
      .then(result => { if (!stopped) setItems(result.items) })
      .catch(value => {
        if (stopped) return
        setError(errorMessage(value))
        if (value instanceof ApiError && value.status === 401) onExpired()
      })
      .finally(() => { if (!stopped) setLoading(false) })
    return () => { stopped = true }
  }, [open, runId, updatedAt])
  const selectedModel = modelCode || items[0]?.model_code
  const comparable = items.filter(item => item.model_code === selectedModel)
  return <details className="progress-details" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Lịch sử dự báo</summary>
    {loading && <p role="status">Đang tải lịch sử dự báo…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && (!comparable.length ? <p>Chưa có dự báo đã lưu.</p> : <>
      <p>Các lần dự báo dưới đây dùng cùng một mô hình. Mỗi điểm phản ánh dữ liệu tại mốc tương ứng.</p>
      <ul>{comparable.map(item => <li key={item.cutoff_end_at}>
        {item.cutoff_end_at && new Date(item.cutoff_end_at).toLocaleDateString('vi-VN', { timeZone: timezone })} · {' '}
        {item.status === 'ok' && item.risk_score != null
          ? 'Điểm cảnh báo ' + (item.risk_score * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + '/100'
          : 'Chưa đủ dữ liệu'}
      </li>)}</ul>
    </>)}
  </details>
}
