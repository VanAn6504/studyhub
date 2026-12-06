import type { PredictionResult } from './learningTypes'

type Contribution = NonNullable<PredictionResult['explanation']>['contributions'][number]
const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 })

function description({ feature, value }: Contribution, activeDays: number | null | undefined) {
  if (value === null || !Number.isFinite(value)) return null
  const count = number.format(value)
  switch (feature) {
    case 'active_days': return value ? `Có lượt xem tài liệu vào ${count} ngày kể từ đầu lớp.` : 'Chưa có lượt xem tài liệu kể từ đầu lớp.'
    case 'active_days_7': return value ? `Có lượt xem tài liệu vào ${count} ngày trong 7 ngày gần mốc tính.` : 'Chưa có lượt xem tài liệu trong 7 ngày gần mốc tính.'
    case 'days_since_last_activity': return !activeDays ? null : value ? `Lần xem gần nhất cách ngày cuối được tính ${count} ngày.` : 'Có xem tài liệu vào ngày cuối được tính.'
    case 'distinct_resources': return value ? `Đã xem ${count} tài liệu khác nhau.` : 'Chưa có tài liệu nào được ghi nhận là đã xem.'
    case 'material_interactions': return `Có ${count} lượt xem trang tài liệu.`
    case 'assessment_count': return value ? `Có bài quiz đã chấm ở ${count} chủ đề.` : 'Chưa có bài quiz nào được chấm.'
    case 'mean_assessment_score': return `Điểm trung bình của các lần làm quiz đầu tiên là ${count} trên 100.`
    case 'elapsed_days': return `Đã qua ${count} ngày kể từ đầu lớp.`
    default: return null
  }
}

const suggestions: Record<string, string> = {
  active_days: 'Sắp xếp một buổi học phù hợp và tiếp tục đọc tài liệu.',
  active_days_7: 'Dành một khoảng thời gian phù hợp để duy trì việc học.',
  days_since_last_activity: 'Quay lại nội dung đang học và xem bước tiếp theo trong lộ trình.',
  distinct_resources: 'Xem các tài liệu được gợi ý trong lộ trình của bạn.',
  material_interactions: 'Tiếp tục đọc tài liệu, rồi dùng quiz để tự kiểm tra kiến thức.',
  assessment_count: 'Xem lại kết quả quiz và chọn nội dung cần luyện tập.',
  mean_assessment_score: 'Ôn nội dung có kết quả thấp và làm bài luyện tập phù hợp.',
}

export function forecastFactors(prediction: PredictionResult) {
  if (prediction.status !== 'ok') return []
  const contributions = prediction.explanation?.contributions ?? []
  const activeDays = contributions.find(item => item.feature === 'active_days')?.value
  const seen = new Set<string>()
  return contributions.flatMap(item => {
    const text = description(item, activeDays)
    if (!text || !Number.isFinite(item.contribution) || !item.contribution || seen.has(item.feature)) return []
    seen.add(item.feature)
    const magnitude = Math.abs(item.contribution) * 100
    return [{ feature: item.feature, description: text, contribution: item.contribution,
      raisesRisk: item.contribution > 0,
      impact: magnitude < 0.1 ? 'Tác động dưới 0,1 điểm cảnh báo' : `${item.contribution > 0 ? '+' : '−'}${number.format(magnitude)} điểm cảnh báo`,
      suggestion: item.contribution > 0 ? suggestions[item.feature] : undefined }]
  }).sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution) || a.feature.localeCompare(b.feature)).slice(0, 3)
}
