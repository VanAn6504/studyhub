import { useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage, request } from './api'
import type { CourseRun, Topic } from './api'
import type { Attempt, LearningActivity, LearningPath, PredictionResult } from './learningTypes'
import PredictionHistory from './PredictionHistory'
import PaceRadarWidget from './PaceRadarWidget'
import SkillPractice, { type Practice } from './SkillPractice'
import AdaptiveSkills, { skillReasons } from './AdaptiveSkills'

export const stateLabels: Record<string, string> = {
  weak: 'Cần ôn tập', mastered: 'Đã đạt', not_assessed: 'Chưa đánh giá', not_available: 'Chưa có quiz',
}
const reasons: Record<string, string> = {
  ...skillReasons,
  low_quiz_score: 'Điểm quiz chưa đạt ngưỡng.', no_current_assessment: 'Bạn chưa làm quiz hiện tại.',
  content_changed: 'Có quiz mới; cần đánh giá lại.', unassessed_prerequisite: 'Học chủ đề tiên quyết trước.',
}
const deadlineLabels = {
  upcoming: 'Chưa đến hạn', due_soon: 'Sắp đến hạn', overdue: 'Quá hạn chưa nộp', archived: 'Phiên bản cũ',
  submitted_on_time: 'Đã nộp đúng hạn', submitted_late: 'Đã nộp muộn',
}

export default function GuidancePanel({ run, csrfToken, refresh, activityRefresh, topics, view, history, firstMaterial, onTopic, onRead, onAsk, onLibrary, onSwitchRun, onExpired }: {
  run: CourseRun; csrfToken: string; refresh: number; activityRefresh: number; topics: Topic[];
  view: 'progress' | 'roadmap'; history: Attempt[];
  onTopic: (id: string, quizVersionId?: string) => void;
  onRead: (material: { document_version_id: string; title: string; page_start: number }, topicId?: string) => void;
  onAsk: (topicId: string, skill?: { id: string; title: string; material: { document_version_id: string; page_start: number } }) => void;
  firstMaterial?: { document_version_id: string; title: string; page_start: number };
  onLibrary: () => void;
  onSwitchRun: (target: NonNullable<LearningActivity['linked_run']>) => void;
  onExpired: () => void;
}) {
  const [practiceResults, setPracticeResults] = useState<{
    runId: string; skillId: string; title: string; result: Practice
  }[]>([])
  const [repeatPractice, setRepeatPractice] = useState<{ runId: string; skillId: string } | null>(null)
  const classResults = practiceResults.filter(entry => entry.runId === run.id)
  const completedSkills = new Set(classResults.map(entry => entry.skillId))
  function recordPracticeResult(skillId: string, title: string, result: Practice) {
    setRepeatPractice(null)
    setPracticeResults(current => [
      ...current.filter(entry => entry.runId !== run.id || entry.skillId !== skillId),
      { runId: run.id, skillId, title, result },
    ])
    setReload(value => value + 1)
  }
  const [path, setPath] = useState<LearningPath | null>(null)
  const [activity, setActivity] = useState<LearningActivity | null>(null)
  const [activityError, setActivityError] = useState('')
  const [prediction, setPrediction] = useState<PredictionResult | null>(null)
  const [pathError, setPathError] = useState('')
  const [predictionError, setPredictionError] = useState('')
  const [loading, setLoading] = useState(true)
  const [predictionLoading, setPredictionLoading] = useState(true)
  const [computing, setComputing] = useState(false)
  const [reload, setReload] = useState(0)
  const forecastSequence = useRef(0)
  const forecastBusy = useRef(false)
  const synthetic = run.data_origin === 'synthetic'
  const forecastUrl = `/course-runs/${run.id}/${synthetic ? 'prediction' : 'engagement-forecast'}`
  useEffect(() => {
    let stopped = false
    setLoading(true)
    setPathError('')
    request<LearningPath>(`/course-runs/${run.id}/learning-path`)
      .then(value => { if (!stopped) setPath(value) })
      .catch(error => {
        if (stopped) return
        setPathError(errorMessage(error))
        if (error instanceof ApiError && error.status === 401) onExpired()
      })
      .finally(() => { if (!stopped) setLoading(false) })
    return () => { stopped = true }
  }, [run.id, refresh, reload, topics])
  useEffect(() => {
    let stopped = false
    setActivityError('')
    request<LearningActivity>(`/course-runs/${run.id}/learning-activity`)
      .then(value => { if (!stopped) setActivity(value) })
      .catch(error => {
        if (stopped) return
        setActivity(null)
        setActivityError(errorMessage(error))
        if (error instanceof ApiError && error.status === 401) onExpired()
      })
    return () => { stopped = true }
  }, [run.id, refresh, reload, activityRefresh])
  useEffect(() => {
    if (forecastBusy.current) return
    let stopped = false
    const sequence = ++forecastSequence.current
    setPredictionLoading(true)
    setPredictionError('')
    request<PredictionResult>(forecastUrl)
      .then(value => { if (!stopped && sequence === forecastSequence.current) setPrediction(value) })
      .catch(error => {
        if (stopped || sequence !== forecastSequence.current) return
        setPrediction(null)
        setPredictionError(errorMessage(error))
        if (error instanceof ApiError && error.status === 401) onExpired()
      })
      .finally(() => { if (!stopped && sequence === forecastSequence.current) setPredictionLoading(false) })
    return () => { stopped = true }
  }, [forecastUrl, refresh, activityRefresh])
  async function compute() {
    if (forecastBusy.current) return
    forecastBusy.current = true
    ++forecastSequence.current
    setComputing(true)
    setPredictionLoading(false)
    setPredictionError('')
    if (!synthetic) setReload(value => value + 1)
    try {
      setPrediction(await request<PredictionResult>(synthetic ? forecastUrl + 's' : forecastUrl, {
        method: 'POST', csrfToken, body: {},
      }))
    } catch (error) {
      if (error instanceof ApiError && error.code === 'MODEL_UNAVAILABLE')
        setPrediction(current => current ? { ...current, status: 'model_unavailable', risk_score: null } : null)
      else setPredictionError(errorMessage(error))
      if (error instanceof ApiError && error.status === 401) onExpired()
    } finally { forecastBusy.current = false; setComputing(false) }
  }
  const mastered = path?.topic_states.filter(item => item.state === 'mastered').length ?? 0
  const weak = path?.topic_states.filter(item => item.state === 'weak').length ?? 0
  const unassessed = path?.topic_states.filter(item => item.state === 'not_assessed').length ?? 0
  const assessed = mastered + weak
  const dateTime = (value: string) => new Date(value).toLocaleString('vi-VN', { timeZone: run.timezone })
  const warnings = path?.warnings.map(warning => topics.find(topic => topic.id === warning.topic_id)?.code).join(', ')
  const overdue = activity?.schedule.find(item => item.status === 'overdue')
  const lastRead = activity?.last_read
  const firstStep = path?.steps[0]
  const viewedStep = lastRead && path?.steps.find(step => step.state === 'not_assessed' &&
    step.prerequisite_topic_ids?.every(id => path.topic_states.some(state =>
      state.topic_id === id && ['mastered', 'not_available'].includes(state.state))) &&
    step.materials.some(material => material.document_version_id === lastRead.document_version_id &&
      material.page_start <= lastRead.page && material.page_end >= lastRead.page))
  const next = firstStep?.reason === 'no_current_assessment' && viewedStep ? viewedStep : firstStep
  const readNext = next?.materials[0]
  const seenNext = lastRead && next?.materials.some(material => material.document_version_id === lastRead.document_version_id &&
    material.page_start <= lastRead.page && material.page_end >= lastRead.page)
  const skillStep = path?.skill_steps?.[0]
  let skillAction: { title: string; reason: string; action: () => void } | undefined
  if (skillStep) {
    const material = skillStep.materials[0]
    const seen = lastRead && skillStep.materials.some(material => material.document_version_id === lastRead.document_version_id &&
      material.page_start <= lastRead.page && material.page_end >= lastRead.page)
    const reason = skillReasons[skillStep.reason]
    if (material && !seen) {
      skillAction = { title: `Học kỹ năng ${skillStep.code}`, reason,
        action: () => onRead(material, skillStep.topic_id) }
    } else if (skillStep.quiz_version_id) {
      skillAction = { title: `Làm quiz ${skillStep.topic_code}`, reason,
        action: () => onTopic(skillStep.topic_id, skillStep.quiz_version_id!) }
    } else {
      skillAction = { title: 'Xem tài liệu học phần',
        reason: 'Kỹ năng ưu tiên chưa có tài liệu hoặc quiz phù hợp được công bố. Bạn có thể xem các nội dung khác của học phần.',
        action: onLibrary }
    }
  }
  const nextAction = run.status !== 'active' ? {
    title: 'Xem lại tài liệu', reason: 'Lớp đang ở chế độ chỉ xem.', action: onLibrary,
  } : skillAction ?? (overdue ? {
    title: `Làm quiz ${overdue.topic_code}`, reason: `Hạn nộp ${dateTime(overdue.due_at)} đã qua. Bạn vẫn có thể nộp bài.`,
    action: () => onTopic(overdue.topic_id),
  } : activity && activity.page_views === 0 && assessed === 0 && (firstMaterial || readNext) ? {
    title: 'Mở tài liệu đầu tiên', reason: 'Chưa ghi nhận hoạt động học trong lớp này.',
    action: () => onRead((readNext || firstMaterial)!),
  } : next && next.reason === 'low_quiz_score' && readNext ? {
    title: `Ôn ${next.topic_code}`, reason: reasons[next.reason], action: () => onRead(readNext),
  } : next?.quiz_version_id ? {
    title: `Làm quiz ${next.topic_code}`,
    reason: seenNext ? 'Bạn đã xem tài liệu của chủ đề này. Hãy kiểm tra mức độ hiểu bằng quiz.' : reasons[next.reason],
    action: () => onTopic(next.topic_id, next.quiz_version_id!),
  } : lastRead ? {
    title: 'Tiếp tục đọc', reason: `${lastRead.title} · trang ${lastRead.page}`,
    action: () => onRead({ ...lastRead, page_start: lastRead.page }),
  } : {
    title: 'Xem tài liệu học phần', reason: 'Xem tài liệu đã công bố để chọn nội dung học tiếp.', action: onLibrary,
  })
  const roadmap = view === 'roadmap'
  const states = !loading && !pathError ? path?.topic_states : undefined
  const scores = states?.flatMap(item => item.score_percent === null ? [] : [item.score_percent]) ?? []
  const priority = new Map(path?.steps.map((step, index) => [step.topic_id, index]) ?? [])
  const orderedTopics = [...topics].sort((a, b) =>
    (priority.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (priority.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
    a.order_index - b.order_index)
  const graded = history.filter(attempt => attempt.status === 'completed')
  const percent = states && assessed ? 100 * mastered / assessed : null
  const formatScore = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 1 })
  return <section className="learning-insights" aria-labelledby="guidance-title">
    <header className="section-heading">
      <div>
        <h2 id="guidance-title">{roadmap ? 'Lộ trình học tập' : 'Tiến độ học tập'}</h2>
        <p className="muted">{roadmap ? 'Theo dõi các chủ đề và tiếp tục học theo lộ trình.' : 'Theo dõi quá trình học và kết quả của bạn.'}</p>
      </div>
      {roadmap && <button className="button button-secondary" disabled={loading}
        onClick={() => setReload(value => value + 1)}>Cập nhật lộ trình</button>}
    </header>
    {synthetic && <p className="notice"><strong>Dữ liệu mô phỏng</strong> · Lớp {run.code} · chỉ xem và thử dự báo.</p>}
    {activityError && <p role="alert" className="notice notice-error">{activityError}</p>}
    {loading && <p role="status">Đang cập nhật lộ trình…</p>}
    {pathError && <p role="alert" className="notice notice-error">{pathError}</p>}
    {!activity && !activityError && <p role="status">Đang tải thống kê học tập…</p>}
    {states && <section className="insight-card insight-overview" aria-label="Tổng quan học tập">
      <div className="insight-completion">
        {percent !== null && <div className="insight-ring" style={{ background: `conic-gradient(var(--primary) ${percent}%, #e8e9f5 0)` }}>
          <strong>{formatScore(percent)}%</strong>
        </div>}
        <div><h3>Tỷ lệ đạt trong các chủ đề đã đánh giá</h3><p>{assessed ? `${mastered} / ${assessed} chủ đề` : 'Chưa có chủ đề được đánh giá'}</p></div>
      </div>
      <dl className="insight-kpis">
        <div><dt>{roadmap ? 'Tổng số chủ đề' : 'Chủ đề đã đạt'}</dt><dd>{roadmap ? states.length : mastered}</dd></div>
        <div><dt>Cần ôn</dt><dd>{weak}</dd></div>
        <div><dt>Chưa đánh giá</dt><dd>{unassessed}</dd></div>
        {!!path?.unavailable_topics.length && <div><dt>Chưa có quiz</dt><dd>{path.unavailable_topics.length}</dd></div>}
        {!roadmap && !synthetic && <div><dt>Lượt quiz đã nộp</dt><dd>{graded.length}</dd></div>}
        {!roadmap && scores.length > 0 && <div><dt>Điểm quiz trung bình hiện hành</dt><dd>{formatScore(scores.reduce((sum, value) => sum + value, 0) / scores.length)}%</dd></div>}
      </dl>
    </section>}
    {!roadmap && states && <section className="insight-card" aria-labelledby="topic-scores">
      <h3 id="topic-scores">Kết quả quiz theo chủ đề</h3>
      {scores.length ? <ul className="insight-scores">
        {states.filter(item => item.score_percent !== null).map(item => <li key={item.topic_id}>
          <span>{item.title}</span>
          <progress max={100} value={item.score_percent!} aria-label={item.title} />
          <strong>{formatScore(item.score_percent!)}%</strong>
        </li>)}
      </ul> : <p className="muted">Chưa có điểm quiz hiện hành.</p>}
    </section>}
    {!roadmap && activity && <section className="insight-card">
      <h3>Hoạt động học tập</h3>
      {(!activity.started || synthetic) && <p>Lớp {activity.started ? 'bắt đầu' : 'chưa bắt đầu. Ngày bắt đầu'} {dateTime(activity.starts_at)} ({activity.timezone}).</p>}
      <details className="progress-details" open={synthetic || undefined}>
      <summary>Chi tiết hoạt động</summary>
      <dl className="guidance-stats">
        <div><dt>Ngày có xem trang · {synthetic ? 'từ đầu lớp' : '7 ngày'}</dt><dd>{synthetic ? activity.active_days : activity.active_days_7}</dd></div>
        <div><dt>Lượt xem trang hợp lệ · {synthetic ? 'từ đầu lớp' : '7 ngày'}</dt><dd>{synthetic ? activity.page_views : activity.page_views_7}</dd></div>
        {!synthetic && <div><dt>Tài liệu khác nhau đã xem · 7 ngày</dt><dd>{activity.documents_7}</dd></div>}
        {!loading && !pathError && path && <>
          <div><dt>Chủ đề đã đánh giá</dt><dd>{assessed}</dd></div>
          <div><dt>Chủ đề đã đạt</dt><dd>{mastered}</dd></div>
          {!synthetic && <>
            <div><dt>Chủ đề cần ôn</dt><dd>{weak}</dd></div>
            <div><dt>Chủ đề chưa đánh giá</dt><dd>{unassessed}</dd></div>
            <div><dt>Chủ đề chưa có quiz</dt><dd>{path.unavailable_topics.length}</dd></div>
          </>}
        </>}
      </dl>
      </details>
      {!synthetic && <>
        {activity.last_activity_at
          ? <p>Học gần nhất: {dateTime(activity.last_activity_at)}</p>
          : activity.started && <p>{assessed ? 'Chưa ghi nhận lượt xem trang.' : 'Chưa bắt đầu học trên StudyHub.'}</p>}
        {!!activity.schedule.length && <>
        <h4>Lịch quiz của lớp</h4>
        <ul className="path-steps">{activity.schedule.map(item => <li key={item.quiz_version_id}>
          <strong>{item.topic_code} · {item.title} · v{item.version}</strong>
          <p>Hạn {dateTime(item.due_at)} ({run.timezone}) · {deadlineLabels[item.status]}
            {item.graded && ' · Đã chấm'}{!item.current && item.status !== 'archived' && ' · Phiên bản cũ'}</p>
          {item.current && !item.submitted_at && <button className="text-button" onClick={() => onTopic(item.topic_id)}>Mở quiz {item.topic_code}</button>}
        </li>)}</ul></>}
      </>}
    </section>}
    {activity && states && !synthetic && <section className="insight-card">
      <h3>{roadmap ? 'Việc nên làm tiếp' : 'Tình hình học tập hiện tại'}</h3>
      <p>{assessed
        ? `Đã đạt ${mastered}/${states.length} chủ đề của học phần. ${weak ? `Còn ${weak} chủ đề cần ôn thêm.` : 'Các chủ đề đã đánh giá đều đạt ngưỡng hiện hành.'}`
        : 'Chưa có kết quả để đánh giá mức độ hiểu bài. Hãy bắt đầu bằng tài liệu và quiz của chủ đề đầu tiên.'}</p>
      <p>{nextAction.reason}</p>
      <button className="button button-primary" onClick={nextAction.action}>{nextAction.title}</button>
    </section>}
    <div hidden={!roadmap} className="insight-roadmap">
    {classResults.map(({ skillId, title, result }) => <section key={result.id} className="skill-practice"
      aria-labelledby={`practice-result-${skillId}`}>
      <h3 id={`practice-result-${skillId}`}>Kết quả luyện tập · {title}</h3>
      <p role="status">Đúng {result.correct_count}/{result.items.length} câu.</p>
      <ol>{result.items.map(item => <li key={item.id}>
        <strong>{item.stem}</strong> · {item.correct ? 'Đúng' : 'Cần ôn thêm'}
        {item.explanation && <p>{item.explanation}</p>}
      </li>)}</ol>
      {!synthetic && run.status === 'active' && (repeatPractice?.runId === run.id && repeatPractice.skillId === skillId
        ? <SkillPractice runId={run.id} skillId={skillId} csrfToken={csrfToken}
            onDone={value => recordPracticeResult(skillId, title, value)} onExpired={onExpired} />
        : <button className="button button-secondary" onClick={() => setRepeatPractice({runId: run.id, skillId})}>
            Luyện thêm kỹ năng này
          </button>)}
    </section>)}
    {path && <div hidden={loading || !!pathError}>
      <AdaptiveSkills path={path} readOnly={synthetic || run.status !== 'active'}
        onRead={onRead} onQuiz={onTopic} onAsk={onAsk} runId={run.id} csrfToken={csrfToken}
        completedSkills={completedSkills} onDone={recordPracticeResult} onExpired={onExpired} />
    </div>}
    {roadmap && states && <section aria-labelledby="roadmap-topics">
      <h3 id="roadmap-topics">Lộ trình theo chủ đề</h3>
      <p className="muted">Ưu tiên nền tảng cần ôn, rồi đến chủ đề cần củng cố và chủ đề chưa được đánh giá.</p>
      {warnings && <p className="notice">Chủ đề tiên quyết {warnings} chưa có quiz.</p>}
      {!topics.length && <p className="muted">Học phần chưa có chủ đề.</p>}
      <ol className="insight-timeline">
        {orderedTopics.map(topic => {
          const state = states.find(item => item.topic_id === topic.id)
          const step = path?.steps.find(item => item.topic_id === topic.id)
          const resume = lastRead && topic.materials.some(material =>
            material.document_version_id === lastRead.document_version_id &&
            material.page_start <= lastRead.page && material.page_end >= lastRead.page) ? lastRead : null
          return <li key={topic.id} className={`insight-topic ${state?.state ?? ''}`}>
            <details>
              <summary>
                <strong>{topic.code} · {topic.title}</strong>
                <span className={`path-state path-${state?.state ?? 'unknown'}`}>{stateLabels[state?.state ?? ''] ?? 'Chưa có dữ liệu'}</span>
                {state?.score_percent != null && <span>Quiz {formatScore(state.score_percent)}%</span>}
              </summary>
              {step && <p>{reasons[step.reason] || 'Xem tài liệu và quiz của chủ đề.'}</p>}
              {!topic.materials.length && <p className="muted">Chưa có tài liệu gắn với chủ đề.</p>}
              <div className="guidance-actions">
                {resume && <button className="button button-primary"
                  onClick={() => onRead({ ...resume, page_start: resume.page }, topic.id)}>Tiếp tục học · trang {resume.page}</button>}
                {topic.materials.map(material => <button className="button button-secondary"
                  key={`${material.document_version_id}:${material.page_start}:${material.order_index}`}
                  onClick={() => onRead(material, topic.id)}>Đọc {material.title} · trang {material.page_start}–{material.page_end}</button>)}
                {!synthetic && state?.quiz_version_id && <button className="button button-secondary"
                  onClick={() => onTopic(topic.id, state.quiz_version_id!)}>Mở quiz {topic.code}</button>}
              </div>
            </details>
          </li>
        })}
      </ol>
    </section>}
    </div>
    {!roadmap && <section className="insight-card risk-panel">
      <h3>Dự báo học tập</h3>
      <p className="muted">Dự báo thử nghiệm, chỉ để tham khảo và không ảnh hưởng đến điểm.</p>
      {!synthetic && <p>Mô hình dùng hoạt động đọc đến hết hôm trước trong 42 ngày đầu của lớp. Kết quả quiz được phản ánh ở tình hình học tập và lộ trình phía trên.</p>}
      {predictionLoading && <p role="status">Đang tải trạng thái dự báo…</p>}
      {predictionError && <p className="notice notice-error" role="alert">{predictionError}</p>}
      {synthetic && prediction?.status === 'not_ready' && <>
        <p><strong>Đang thu thập dữ liệu</strong> · Chưa có điểm dự báo.</p>
        {activity && <p>Đã hoàn tất {activity.completed_days}/{activity.window_days} ngày lịch trong cửa sổ dự báo.</p>}
        {prediction.cutoff_end_at && <p>Có thể tính sớm nhất từ {dateTime(prediction.cutoff_end_at)} ({run.timezone}).</p>}
      </>}
      {!synthetic && prediction?.status === 'not_ready' && <p>Chưa hoàn tất ngày học đầu tiên. Bạn vẫn có thể cập nhật tình hình học tập.</p>}

      {prediction?.status === 'outside_range' && <p>Mô hình hiện chưa hỗ trợ giai đoạn này của lớp. Tình hình học tập và lộ trình vẫn được cập nhật theo bài làm; bạn có thể xem các dự báo cũ trong lịch sử.</p>}
      {prediction?.status === 'not_computed' && <p>{synthetic ? 'Bấm Tính dự báo để xem kết quả của lớp mô phỏng.' : 'Chưa có dự báo mới. Bấm Cập nhật đánh giá để xem.'}</p>}
      {prediction?.status === 'model_unavailable' && <p>Chưa thể tính dự báo lúc này. Bạn có thể thử lại sau.</p>}
      {prediction?.status === 'insufficient_data' && <p>Chưa đủ dữ liệu để dự báo vì chưa ghi nhận lượt xem tài liệu trong khoảng thời gian được tính.</p>}
      {synthetic && activity && <p className="muted">Dự báo dùng hoạt động mô phỏng trước {dateTime(activity.cutoff_end_at)} (giờ của lớp).</p>}
      {prediction && <PaceRadarWidget prediction={prediction} synthetic={synthetic} onRead={onLibrary} />}
      <PredictionHistory runId={run.id} timezone={run.timezone} modelCode={prediction?.model_code}
        updatedAt={prediction?.computed_at} onExpired={onExpired} />
      {prediction?.status === 'ok' && (prediction.computed_at || (!synthetic && prediction.cutoff_end_at)) && (
        <details className="progress-details">
          <summary>Thông tin dự báo</summary>
          {!synthetic && prediction.cutoff_end_at && <p>Dữ liệu đến {dateTime(prediction.cutoff_end_at)} (giờ của lớp).</p>}
          {prediction.computed_at && <p>Cập nhật lúc {dateTime(prediction.computed_at)} (giờ của lớp).</p>}
        </details>
      )}
      <div className="guidance-actions">
        {!synthetic && <button className="button button-secondary" disabled={loading || computing}
          onClick={() => void compute()}>{computing ? 'Đang cập nhật đánh giá…' : 'Cập nhật đánh giá'}</button>}
        {synthetic && !predictionLoading && prediction && prediction.status !== 'not_ready' && <button className="button button-secondary" disabled={computing} onClick={() => void compute()}>{computing ? 'Đang tính dự báo…' : 'Tính dự báo'}</button>}
        {activity?.linked_run && <button className="button button-secondary" onClick={() => onSwitchRun(activity.linked_run!)}>
          {synthetic ? 'Quay lại lớp thật' : 'Xem bản demo dự báo'} · {activity.linked_run.code}
        </button>}
      </div>
    </section>}
  </section>
}
