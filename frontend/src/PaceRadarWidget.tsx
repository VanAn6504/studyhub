import type { PredictionResult } from './learningTypes'
import ForecastSummary from './ForecastSummary'

export default function PaceRadarWidget({ prediction, onRead, synthetic = prediction.data_origin === 'synthetic' }: {
  prediction: PredictionResult; onRead?: () => void; synthetic?: boolean
}) {
  const risk = prediction.risk_score
  if (prediction.status !== 'ok' || risk == null || !Number.isFinite(risk)) return null
  return <section aria-label="Dự báo rủi ro tham khảo"
    className={'pace-radar' + (prediction.threshold_exceeded ? ' pace-MODERATE' : '')}>
    <ForecastSummary prediction={prediction} synthetic={synthetic} />
    <p>Điểm này chưa được hiệu chỉnh thành xác suất thực tế trên sinh viên StudyHub.</p>
    {onRead && <button className="button button-secondary" onClick={onRead}>Xem tài liệu học tập</button>}
  </section>
}
