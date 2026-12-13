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
  const dailyQuiz = prediction?.feature_schema_version === 'engagement_daily_v2'
  const dateTime = (value: string) => new Date(value).toLocaleString('vi-VN', { timeZone: run.timezone })
  const unavailable = prediction?.status === 'not_ready' || prediction?.status === 'outside_range'
  return <section className="insight-card risk-panel" aria-label="Dự báo học tập">
    <div className="forecast-panel-heading">
      <span className="forecast-heading-icon" aria-hidden="true">↗</span>
      <div><span className="eyebrow">GÓC NHÌN TỪ DỮ LIỆU</span><h3>Dự báo kết quả học tập</h3></div>
      <span className="forecast-experimental">Thử nghiệm</span>
    </div>
    <div className="forecast-source">
      <strong>{synthetic ? 'Dữ liệu mô phỏng' : 'Dữ liệu học tập của bạn'}</strong>
      <span>{synthetic ? 'Minh họa theo mốc 42 ngày' : dailyQuiz ? 'Theo hoạt động đọc và điểm quiz' : 'Theo hoạt động đọc hằng ngày'}</span>
      {!synthetic && <span>Đến hết hôm qua</span>}
    </div>
    {loading && <p role="status">Đang tải trạng thái dự báo…</p>}
    {error && <p className="notice notice-error" role="alert">{error}</p>}
    {!loading && prediction?.status === 'not_ready' && <div className="outlook-banner" role="status">
      <div><strong className="outlook-label">Đang thu thập dữ liệu</strong>
        {!synthetic ? <p>Chưa hoàn tất ngày học đầu tiên. Bạn vẫn có thể xem tiến độ học tập.</p> : <>
          {activity && activity.window_days > activity.completed_days ? <>
            <h4>Còn {activity.window_days - activity.completed_days} ngày trước khi có thể dự báo</h4>
            <progress aria-label="Thời gian theo dõi" value={activity.completed_days} max={activity.window_days} />
            <p>Đã qua {activity.completed_days}/{activity.window_days} ngày theo dõi.</p>
          </> : <p>Chưa đến thời điểm dự báo cho lớp mô phỏng.</p>}
          {prediction.cutoff_end_at && <p>Có thể kiểm tra lại từ {dateTime(prediction.cutoff_end_at)} ({run.timezone}).</p>}
        </>}
      </div>
    </div>}
    {!loading && prediction?.status === 'outside_range' && <p><strong>Không hỗ trợ giai đoạn này.</strong> Mô hình sử dụng hoạt động trong 42 ngày đầu của lớp. Bạn có thể xem các kết quả đã lưu trong lịch sử.</p>}
    {!loading && prediction?.status === 'not_computed' && <p>Chưa có dự báo mới. Bấm Cập nhật đánh giá để xem.</p>}
    {!loading && prediction?.status === 'model_unavailable' && <p>Chưa thể tính dự báo lúc này. Bạn có thể thử lại sau.</p>}
    {!loading && prediction?.status === 'insufficient_data' && <div className="outlook-banner" role="status">
      <div><strong className="outlook-label">Thiếu dữ liệu</strong>
        <h4>Chưa thể đánh giá nguy cơ không đạt học phần {run.course_title}</h4>
        <p>Chưa ghi nhận lượt đọc tài liệu trong thời gian theo dõi.</p>
        {synthetic ? <p>Hoạt động của lớp thật được lưu riêng. Hãy xem tiến độ tại lớp thật của bạn.</p> :
          <button className="button button-secondary" onClick={onRead}>Mở tài liệu học tập</button>}
      </div>
    </div>}
    {!loading && prediction && <PaceRadarWidget prediction={prediction} onRead={onRead} course={run.course_title} />}
    <div className="outlook-note">
      {!synthetic && activity && activity.completed_days < 14 && prediction?.status === 'ok' && 'Dự báo trong hai tuần đầu còn ít dữ liệu. '}
      Dự báo thử nghiệm, không ảnh hưởng đến điểm học phần.
    </div>
    <details className="forecast-help"><summary>Cách hiểu kết quả</summary>
      <p>Điểm cảnh báo càng cao, nguy cơ không đạt học phần càng lớn. Điểm trên thang 100 chưa được hiệu chỉnh thành xác suất không đạt tại StudyHub.</p>
      <p>Mức tăng, giảm được so với mốc tham chiếu của mô hình, không phải chênh lệch so với hôm qua.</p>
      {dailyQuiz && <p>Mỗi chủ đề chỉ tính lần chấm đầu tiên. Cần hai chủ đề có điểm để so sánh kết quả và 14 ngày để so sánh hai tuần học.</p>}
      <p>{synthetic
        ? 'Mô hình dùng cửa sổ 42 ngày của lớp mô phỏng. Hoạt động ở lớp thật được lưu riêng.'
        : 'Mô hình dùng các ngày lịch đã hoàn tất trong ngày 0–41 của lớp. Cập nhật theo yêu cầu không có nghĩa tính lại sau từng lượt xem hoặc hỗ trợ ngoài cửa sổ này.'}</p>
      <p>Kết quả quiz và mức độ thành thạo được phản ánh riêng ở tiến độ và lộ trình. Điểm mô hình chưa được kiểm định trên kết quả cuối kỳ StudyHub.</p>
    </details>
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
