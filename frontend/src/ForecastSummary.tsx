import type { PredictionResult } from './learningTypes'
import { forecastFactors } from './forecastExplanation'

const scoreFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 })
export default function ForecastSummary({ prediction, synthetic, compact = false }: {
  prediction: PredictionResult
  synthetic: boolean
  compact?: boolean
}) {
  const score = prediction.risk_score
  if (prediction.status !== 'ok' || score === null || !Number.isFinite(score)) return null
  const attention = prediction.threshold_exceeded
  const contributions = prediction.explanation?.contributions ?? []
  const factors = forecastFactors(prediction)
  const missingQuiz = contributions.some(item => item.feature === 'mean_assessment_score' && item.value === null)
  return <>
    <p className="risk-score">
      {attention === true ? 'Nên chú ý việc học' : attention === false ? 'Ít dấu hiệu cần chú ý' : 'Đã có dự báo tham khảo'}
      <span>{synthetic ? 'Dữ liệu mô phỏng' : 'Dữ liệu học tập của bạn'}</span>
    </p>
    {!compact && <p>Điểm cảnh báo tham khảo <strong>{scoreFormat.format(score * 100)} trên 100</strong>. Điểm càng cao, việc xem lại tiến độ càng đáng ưu tiên.</p>}
    {synthetic && <p>Ví dụ này dùng hoạt động mô phỏng để minh họa cách hệ thống đưa ra dự báo.</p>}
    {factors[0] && <p className="forecast-explanation-summary"><strong>Yếu tố nổi bật:</strong> {factors[0].description} Mô hình đang xếp tín hiệu này vào nhóm {factors[0].raisesRisk ? 'làm điểm cảnh báo tăng' : 'làm điểm cảnh báo giảm'}.</p>}
    {(factors.length > 0 || missingQuiz) && <details className="forecast-explanation">
      <summary>Vì sao có dự báo này?</summary>
      {[true, false].map(raisesRisk => {
        const group = factors.filter(factor => factor.raisesRisk === raisesRisk)
        return group.length > 0 && <div key={String(raisesRisk)}>
          <p><strong>{raisesRisk ? 'Điều làm điểm cảnh báo tăng' : 'Điều làm điểm cảnh báo giảm'}</strong></p>
          <ul>{group.map(factor => <li key={factor.feature}><p>{factor.description}</p><span className="forecast-impact">{factor.impact}</span>{factor.suggestion && <p className="muted">Gợi ý: {factor.suggestion}</p>}</li>)}</ul>
        </div>
      })}
      {missingQuiz && <p>Chưa có điểm quiz để tham khảo.</p>}
      <p className="muted">Đây là tối đa 3 yếu tố nổi bật so với mức tham chiếu của mô hình. Chúng giải thích điểm dự báo, không chứng minh nguyên nhân hoặc bảo đảm kết quả học tập.</p>
    </details>}
  </>
}
