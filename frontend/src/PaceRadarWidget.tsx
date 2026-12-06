import type { PredictionResult } from './learningTypes'
import ForecastSummary from './ForecastSummary'
import type { CSSProperties } from 'react'
import { Icon } from './ui/AcademicUI'

export default function PaceRadarWidget({ prediction, onRead, synthetic = prediction.data_origin === 'synthetic' }: {
  prediction: PredictionResult; onRead?: () => void; synthetic?: boolean
}) {
  const risk = prediction.risk_score
  if (prediction.status !== 'ok' || risk == null || !Number.isFinite(risk)) return null
  return <section aria-label="Dự báo rủi ro tham khảo"
    className={'pace-radar' + (prediction.threshold_exceeded === true ? ' pace-MODERATE' : prediction.threshold_exceeded === false ? ' pace-CALM' : '')}>
    <div className="forecast-reading">
      <div className="forecast-score" style={{'--score': `${Math.max(0, Math.min(100, risk * 100))}%`} as CSSProperties}>
        <span><strong>{(risk * 100).toLocaleString('vi-VN', {maximumFractionDigits:1})}</strong><small>/ 100</small></span>
      </div>
      <div className="forecast-interpretation"><span className="eyebrow">ĐIỂM CẢNH BÁO THAM KHẢO</span><ForecastSummary prediction={prediction} synthetic={synthetic} compact /></div>
    </div>
    <div className="forecast-footnote"><p>Điểm càng cao, càng nên xem lại nhịp học. Đây chưa phải xác suất không đạt học phần trên sinh viên StudyHub.</p>
    {onRead && <button className="button button-secondary" onClick={onRead}><Icon name="book" size={17} />Xem tài liệu học tập<Icon name="arrow" size={17} /></button>}</div>
  </section>
}
