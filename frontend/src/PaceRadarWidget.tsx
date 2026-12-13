import type { PredictionResult } from './learningTypes'
import ForecastSummary from './ForecastSummary'
import { forecastFactors } from './forecastExplanation'
import { Icon } from './ui/AcademicUI'
import './forecast.css'

export default function PaceRadarWidget({ prediction, onRead, course }: {
  prediction: PredictionResult; onRead: () => void; course: string
}) {
  const risk = prediction.risk_score
  if (prediction.status !== 'ok' || risk == null || !Number.isFinite(risk)) return null
  const attention = prediction.threshold_exceeded
  const factors = forecastFactors(prediction)
  const missingQuiz = prediction.explanation?.contributions.some(item =>
    item.feature === 'mean_assessment_score' && item.value === null)
  const next = attention === true ? factors.find(item => item.raisesRisk && item.suggestion)?.suggestion : null
  return <section aria-label="Dự báo rủi ro tham khảo" className="outlook">
    <ForecastSummary prediction={prediction} course={course} />
    {(factors.length > 0 || missingQuiz) && <div className="forecast-explanation">
      <h4>Vì sao có dự báo này?</h4>
      <ul>{factors.map((factor, index) => <li key={factor.feature} className={factor.raisesRisk ? 'raises' : 'lowers'}>
        <span className="outlook-icon"><Icon name={/assessment/.test(factor.feature) ? 'quiz' : factor.feature === 'elapsed_days' ? 'chart' : 'book'} /></span>
        <div><strong className={index === 0 ? 'forecast-explanation-summary' : undefined}>{factor.description}</strong>
          {factor.suggestion && factor.suggestion !== next && <p>{factor.suggestion}</p>}
        </div>
        <span className="outlook-impact">{factor.raisesRisk ? '↑ Tăng' : '↓ Giảm'} {factor.impact}</span>
      </li>)}</ul>
      {missingQuiz && <p>Chưa có điểm quiz để tham khảo.</p>}
      <small>Các yếu tố này giải thích điểm dự báo, không chứng minh nguyên nhân.</small>
    </div>}
    <div className="outlook-next">
      <div><strong>{attention === true ? 'Việc cần làm hôm nay' : attention === false ? 'Duy trì nhịp học' : 'Bước tiếp theo'}</strong>
      <p>{next || (attention === true ? 'Mở lại bài đang học và kiểm tra hạn nộp quiz.' : 'Tiếp tục đọc bài theo lịch và làm quiz để kiểm tra kiến thức.')}</p></div>
      <button className="button button-secondary" onClick={onRead}><Icon name="book" size={17} />Xem tài liệu học tập</button>
    </div>
  </section>
}
