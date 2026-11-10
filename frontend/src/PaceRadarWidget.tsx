import type { PredictionResult } from './learningTypes'

export default function PaceRadarWidget({ prediction, onRead }: { prediction: PredictionResult; onRead?: () => void }) {
  const labels = { ON_TRACK: 'Vững vàng', MODERATE: 'Tốc độ trung bình', NEEDS_ACCELERATION: 'Cần tăng tốc' }
  if (prediction.status !== 'ok' || !prediction.pace_status || prediction.predicted_score == null) return null
  return <section aria-label="Nhịp học tham khảo" className={`pace-radar pace-${prediction.pace_status}`}>
    <h4>{labels[prediction.pace_status]}</h4>
    <p>Điểm nhịp học tham khảo: <strong>{(prediction.predicted_score * 100).toLocaleString('vi-VN', {maximumFractionDigits: 1})}/100</strong>.</p>
    <p>Đây là điểm đảo chiều từ cảnh báo thử nghiệm, chưa được hiệu chỉnh trên sinh viên StudyHub. Điểm này không đánh giá mức hiểu bài hoặc bảo đảm đạt học phần.</p>
    <details><summary>Tại sao?</summary>
      <p>Các yếu tố dưới đây góp phần tăng hoặc giảm điểm so với mức tham chiếu của mô hình, tính bằng điểm trên thang 100. Đây là mối liên hệ của mô hình, không chứng minh nguyên nhân.</p>
      {prediction.shap_explanation?.length ? <ul>{prediction.shap_explanation.map(item => <li key={item.feature}>
        <strong className={item.is_positive ? 'pace-positive' : 'pace-negative'}>{item.impact}</strong> · {item.label}
      </li>)}</ul> : <p>Chưa có giải thích chi tiết cho dự báo này.</p>}
      {onRead && <button className="button button-secondary" onClick={onRead}>Xem tài liệu học tập</button>}
    </details>
  </section>
}
