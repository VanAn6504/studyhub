import { useState } from 'react'
import type { Attempt } from '../learningTypes'
import type { Topic } from '../api'
import { Icon } from './AcademicUI'

export default function ResultsOverview({attempts, topics, onResume}: {
  attempts: Attempt[]; topics: Topic[]; onResume: (attempt: Attempt) => void
}) {
  const [filter, setFilter] = useState('all')
  const completed = attempts.filter(a => a.status === 'completed')
  const scores = completed.flatMap(a => typeof a.score_percent === 'number' && Number.isFinite(a.score_percent) ? [a.score_percent] : [])
  const rows = attempts.filter(a => filter === 'all' || a.status === filter).slice().sort((a,b) => b.started_at.localeCompare(a.started_at))
  return <div className="studio-results">
    <div className="results-intro"><span className="results-icon"><Icon name="quiz" size={28} /></span><div><span className="eyebrow">BÀI LÀM CỦA BẠN</span><h2>Kết quả và lịch sử bài làm</h2><p>Xem lại kết quả hoặc tiếp tục bài đang làm. Mỗi lượt giữ đúng phiên bản quiz đã thực hiện.</p></div></div>
    <dl className="results-stats">
      <div><dt>Lượt đã nộp</dt><dd>{completed.length}</dd></div>
      <div><dt>Bài đang làm</dt><dd>{attempts.length - completed.length}</dd></div>
      <div><dt>Chủ đề đã làm quiz</dt><dd>{new Set(completed.map(a => a.topic_id)).size}</dd></div>
      <div><dt>Điểm cao nhất đã ghi nhận</dt><dd>{scores.length ? Math.max(...scores).toLocaleString('vi-VN',{maximumFractionDigits:1}) + '%' : '—'}</dd></div>
    </dl>
    <section className="results-list"><div className="section-heading"><h3>Lịch sử quiz</h3><label>Lọc bài làm<select aria-label="Lọc bài làm" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Tất cả bài làm</option><option value="in_progress">Đang làm</option><option value="completed">Đã nộp</option></select></label></div>
      {!rows.length && <div className="workspace-empty"><Icon name="quiz" size={28} /><p>{attempts.length ? 'Không có bài làm phù hợp với bộ lọc.' : 'Chưa có bài làm. Hãy mở một chủ đề và bắt đầu quiz khi sẵn sàng.'}</p></div>}
      {rows.map(a => {
        const topic = topics.find(t=>t.id === a.topic_id), done = a.status === 'completed'
        const oldVersion = done && topic?.quiz?.published_version_id && topic.quiz.published_version_id !== a.quiz_version_id
        return <article className="history-row results-attempt" key={a.id}>
          <span className={`result-mark ${done && a.passed_for_attempt_version ? 'passed' : ''}`}><Icon name={done ? a.passed_for_attempt_version ? 'check' : 'rotate' : 'quiz'} size={20} /></span>
          <div className="result-description"><span className="eyebrow">{topic?.code || 'QUIZ'}</span><h4>{topic?.title || 'Bài quiz đã lưu'}</h4><p>{new Date(a.graded_at || a.completed_at || a.started_at).toLocaleString('vi-VN')} · {done ? 'Đã nộp' : 'Đang làm'}</p>{oldVersion && <small>Kết quả của phiên bản trước · không đại diện quiz hiện hành</small>}</div>
          <div className="result-score"><strong>{done && typeof a.score_percent === 'number' ? a.score_percent.toLocaleString('vi-VN',{maximumFractionDigits:1}) + '%' : '—'}</strong><span className={`result-status ${done ? a.passed_for_attempt_version ? 'passed' : 'review' : ''}`}>{done ? a.passed_for_attempt_version ? 'Đạt' : 'Chưa đạt' : 'Chưa nộp'}</span></div>
          <button className={`button ${done ? 'button-secondary' : 'button-primary'}`} onClick={()=>onResume(a)}>{done ? 'Xem kết quả' : 'Làm tiếp'}<Icon name="arrow" size={16}/></button>
        </article>
      })}
      <p className="results-note">Điểm và trạng thái thuộc từng lượt quiz; mức độ làm chủ kỹ năng được xem riêng ở Tiến độ và Bàn học kỹ năng.</p>
    </section>
  </div>
}
