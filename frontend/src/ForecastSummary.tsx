import type { CSSProperties } from 'react'
import type { PredictionResult } from './learningTypes'
import { Icon } from './ui/AcademicUI'

export default function ForecastSummary({ prediction, course }: { prediction: PredictionResult; course: string }) {
  const attention = prediction.threshold_exceeded
  const score = prediction.risk_score
  if (score == null || !Number.isFinite(score)) return null
  const status = attention === true ? 'high' : attention === false ? 'low' : 'unknown'
  return <div className={'outlook-banner ' + status} role="status">
    <div>
      <strong className="outlook-label">
        {attention === true ? <><span aria-hidden="true">⚠︎</span> Cảnh báo cao</> :
          attention === false ? <><Icon name="shield" /> Nguy cơ thấp</> : 'Dự báo tham khảo'}
      </strong>
      <h4>{attention === true ? 'Bạn có nguy cơ cao không đạt học phần ' :
        attention === false ? 'Nguy cơ không đạt học phần hiện ở mức thấp · ' : 'Chưa xác định mức cảnh báo · '}{course}</h4>
      <p>{attention === true ? 'Hãy kiểm tra ngay những bài còn thiếu và ưu tiên bài sắp đến hạn.' :
        attention === false ? 'Hãy tiếp tục giữ nhịp học và theo dõi kết quả quiz.' : 'Chưa có ngưỡng để phân loại điểm dự báo này.'}</p>
    </div>
    <div className="forecast-score" style={{ '--score': Math.max(0, Math.min(100, score * 100)) + '%' } as CSSProperties}>
      <span><span>Điểm cảnh báo</span><strong>{(score * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}</strong><small>/ 100</small></span>
    </div>
  </div>
}
