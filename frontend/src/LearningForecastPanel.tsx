import { useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage, request } from './api'
import type { CourseRun } from './api'
import type { LearningActivity, PredictionResult } from './learningTypes'
import PaceRadarWidget from './PaceRadarWidget'
import PredictionHistory from './PredictionHistory'

type Props = {
  run: CourseRun
  userId: string
  csrfToken: string
  refresh: number
  activityRefresh: number
  activity: LearningActivity | null
  onRead: () => void
  onComputed: () => void
  onExpired: () => void
  onSwitchRun: (run: NonNullable<LearningActivity['linked_run']>) => void
}

// One presentation and action contract, two unchanged model/API contracts.
export function forecastEndpoints(run: Pick<CourseRun, 'id' | 'data_origin'>) {
  const base = `/course-runs/${run.id}/`
  return run.data_origin === 'synthetic'
    ? { read: base + 'prediction', compute: base + 'predictions' }
    : { read: base + 'engagement-forecast', compute: base + 'engagement-forecast' }
}

export default function LearningForecastPanel(props: Props) {
  const { run, userId, csrfToken, refresh, activityRefresh, activity, onRead, onSwitchRun } = props
  const synthetic = run.data_origin === 'synthetic'
  const key = `${userId}:${run.id}:${run.data_origin}`
  const activeKey = useRef(key)
  activeKey.current = key
  const callbacks = useRef(props)
  callbacks.current = props
  const pending = useRef(new Set<string>())
  const readRevision = useRef(new Map<string, number>())
  const [state, setState] = useState<{
    key: string; prediction: PredictionResult | null; loading: boolean; computing: boolean; error: string
  }>({ key, prediction: null, loading: true, computing: false, error: '' })
  const current = state.key === key ? state : {
    key, prediction: null, loading: !pending.current.has(key), computing: pending.current.has(key), error: '',
  }
  useEffect(() => {
    let stopped = false
    if (pending.current.has(key)) {
      setState({ key, prediction: null, loading: false, computing: true, error: '' })
      return
    }
    const revision = (readRevision.current.get(key) ?? 0) + 1
    readRevision.current.set(key, revision)
    setState({ key, prediction: null, loading: true, computing: false, error: '' })
    request<PredictionResult>(forecastEndpoints(run).read)
      .then(prediction => {
        if (!stopped && activeKey.current === key && readRevision.current.get(key) === revision) {
          setState({ key, prediction, loading: false, computing: false, error: '' })
        }
      })
      .catch(error => {
        if (stopped || activeKey.current !== key || readRevision.current.get(key) !== revision) return
        setState({ key, prediction: null, loading: false, computing: false, error: errorMessage(error) })
        if (error instanceof ApiError && error.status === 401) callbacks.current.onExpired()
      })
    return () => { stopped = true }
  }, [key, refresh, activityRefresh])

  async function compute() {
    if (pending.current.has(key)) return
    pending.current.add(key) // Synchronous guard before the first await.
    readRevision.current.set(key, (readRevision.current.get(key) ?? 0) + 1)
    setState({ ...current, key, computing: true, loading: false, error: '' })
    try {
      const prediction = await request<PredictionResult>(forecastEndpoints(run).compute, {
        method: 'POST', csrfToken, body: {},
      })
      if (activeKey.current === key) {
        setState({ key, prediction, computing: true, loading: false, error: '' })
        callbacks.current.onComputed()
      }
    } catch (error) {
      if (activeKey.current !== key) return
      setState(previous => ({
        key, loading: false, computing: true,
        prediction: error instanceof ApiError && error.code === 'MODEL_UNAVAILABLE' && previous.key === key && previous.prediction
          ? { ...previous.prediction, status: 'model_unavailable', risk_score: null }
          : previous.key === key ? previous.prediction : null,
        error: errorMessage(error),
      }))
      if (error instanceof ApiError && error.status === 401) callbacks.current.onExpired()
    } finally {
      pending.current.delete(key)
      if (activeKey.current === key) setState(previous => previous.key === key ? { ...previous, computing: false } : previous)
    }
  }
  const { prediction, loading, computing, error } = current
  const dateTime = (value: string) => new Date(value).toLocaleString('vi-VN', { timeZone: run.timezone })
  const unavailable = prediction?.status === 'not_ready' || prediction?.status === 'outside_range'
  return <section className="insight-card risk-panel" aria-label="Dự báo học tập">
    <div className="forecast-panel-heading">
      <span className="forecast-heading-icon" aria-hidden="true">↗</span>
      <div><span className="eyebrow">GÓC NHÌN TỪ DỮ LIỆU</span><h3>Dự báo học tập</h3></div>
      <span className="forecast-experimental">Thử nghiệm</span>
    </div>
    <p className="muted">Dự báo thử nghiệm, chỉ để tham khảo và không ảnh hưởng đến điểm.</p>
    <p className="forecast-method"><strong>{synthetic ? 'Minh họa theo mốc 42 ngày' : 'Theo hoạt động đọc hằng ngày'}</strong>
      {' · '}{synthetic ? 'Lớp mô phỏng, tách biệt dữ liệu học thật' : 'Dữ liệu đến hết ngày hôm trước'}</p>
    <details className="forecast-help"><summary>Cách hiểu kết quả</summary>
      <p>{synthetic
        ? 'Mô hình dùng cửa sổ 42 ngày của lớp mô phỏng. Không thay ngày bắt đầu hoặc gắn nhãn dữ liệu thật cho hoạt động dựng.'
        : 'Mô hình dùng các ngày lịch đã hoàn tất trong ngày 0–41 của lớp. Cập nhật theo yêu cầu không có nghĩa tính lại sau từng lượt xem hoặc hỗ trợ ngoài cửa sổ này.'}</p>
      <p>Kết quả quiz và mức độ thành thạo được phản ánh riêng ở tiến độ và lộ trình. Điểm mô hình chưa được kiểm định trên kết quả cuối kỳ StudyHub.</p>
    </details>
    {loading && <p role="status">Đang tải trạng thái dự báo…</p>}
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    {!loading && prediction?.status === 'not_ready' && (synthetic ? <>
      <p><strong>Đang thu thập dữ liệu</strong> · Chưa có điểm dự báo.</p>
      {activity && <p>Đã hoàn tất {activity.completed_days}/{activity.window_days} ngày lịch trong cửa sổ dự báo.</p>}
      {prediction.cutoff_end_at && <p>Có thể tính sớm nhất từ {dateTime(prediction.cutoff_end_at)} ({run.timezone}).</p>}
    </> : <p>Chưa hoàn tất ngày học đầu tiên. Bạn vẫn có thể cập nhật tình hình học tập.</p>)}
    {!loading && prediction?.status === 'outside_range' && <p><strong>Không hỗ trợ giai đoạn này.</strong> Mô hình sử dụng hoạt động trong 42 ngày đầu của lớp. Bạn có thể xem các kết quả đã lưu trong lịch sử.</p>}
    {!loading && prediction?.status === 'not_computed' && <p>Chưa có dự báo mới. Bấm Cập nhật đánh giá để xem.</p>}
    {!loading && prediction?.status === 'model_unavailable' && <p>Chưa thể tính dự báo lúc này. Bạn có thể thử lại sau.</p>}
    {!loading && prediction?.status === 'insufficient_data' && <p>Chưa đủ dữ liệu để dự báo vì chưa ghi nhận lượt xem tài liệu trong khoảng thời gian được tính.</p>}
    {!loading && prediction && <PaceRadarWidget prediction={prediction} synthetic={synthetic} onRead={onRead} />}
    <div className="guidance-actions">
      <button className="button button-primary" disabled={loading || computing || unavailable}
        onClick={() => void compute()}>{computing ? 'Đang cập nhật đánh giá…' : 'Cập nhật đánh giá'}</button>
      {activity?.linked_run && <button className="button button-secondary" onClick={() => onSwitchRun(activity.linked_run!)}>
        {synthetic ? 'Quay lại lớp thật' : 'Xem bản demo dự báo'} · {activity.linked_run.code}
      </button>}
    </div>
    {prediction?.status === 'ok' && (prediction.cutoff_end_at || prediction.computed_at) &&
      <details className="progress-details"><summary>Thông tin dự báo</summary>
        {prediction.cutoff_end_at && <p>Dữ liệu đến {dateTime(prediction.cutoff_end_at)} (giờ của lớp).</p>}
        {prediction.computed_at && <p>Cập nhật lúc {dateTime(prediction.computed_at)} (giờ của lớp).</p>}
        <p>Phương pháp: {synthetic ? 'mốc quan sát 42 ngày' : 'theo giai đoạn hoạt động hằng ngày'}. Nguồn huấn luyện: OULAD; chưa hiệu chỉnh xác suất cho StudyHub.</p>
      </details>}
    <PredictionHistory key={key} runId={run.id} timezone={run.timezone} modelCode={prediction?.model_code}
      updatedAt={prediction?.computed_at} onExpired={props.onExpired} />
  </section>
}
