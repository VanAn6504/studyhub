import ProgressPortrait from './ui/ProgressPortrait'
import TopicJourney from './ui/TopicJourney'
import './ui/learningReview.css'
import { useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage, request } from './api'
import type { CourseRun, Topic } from './api'
import type { Attempt, LearningActivity, LearningPath, PredictionResult } from './learningTypes'
import PredictionHistory from './PredictionHistory'
import PaceRadarWidget from './PaceRadarWidget'
import SkillPractice, { type Practice } from './SkillPractice'
import AdaptiveSkills, { skillReasons } from './AdaptiveSkills'

export const stateLabels: Record<string, string> = {
  weak: 'Cần ôn tập',
  mastered: 'Đã đạt',
  not_assessed: 'Chưa đánh giá',
  not_available: 'Chưa có quiz',
}
const reasons: Record<string, string> = {
  ...skillReasons,
  low_quiz_score: 'Điểm quiz chưa đạt ngưỡng.',
  no_current_assessment: 'Bạn chưa làm quiz hiện tại.',
  content_changed: 'Có quiz mới; cần đánh giá lại.',
  unassessed_prerequisite: 'Học chủ đề tiên quyết trước.',
}
const deadlineLabels = {
  upcoming: 'Chưa đến hạn',
  due_soon: 'Sắp đến hạn',
  overdue: 'Quá hạn chưa nộp',
  archived: 'Phiên bản cũ',
  submitted_on_time: 'Đã nộp đúng hạn',
  submitted_late: 'Đã nộp muộn',
}

export default function GuidancePanel({
  run,
  userId,
  csrfToken,
  refresh,
  activityRefresh,
  topics,
  view,
  firstMaterial,
  onTopic,
  onOpenTopic,
  onRead,
  onAsk,
  onLibrary,
  onSkills,
  onSwitchRun,
  onExpired,
}: {
  run: CourseRun
  userId: string
  csrfToken: string
  refresh: number
  activityRefresh: number
  topics: Topic[]
  view: 'progress' | 'roadmap' | 'skills'
  history: Attempt[]
  onTopic: (id: string, quizVersionId?: string) => void
  onOpenTopic: (topicId: string) => void
  onRead: (
    material: { document_version_id: string; title: string; page_start: number },
    topicId?: string,
  ) => void
  onAsk: (
    topicId: string,
    skill?: {
      id: string
      title: string
      material: { document_version_id: string; page_start: number }
    },
  ) => void
  firstMaterial?: { document_version_id: string; title: string; page_start: number }
  onSkills: () => void
  onLibrary: () => void
  onSwitchRun: (target: NonNullable<LearningActivity['linked_run']>) => void
  onExpired: () => void
}) {
  const [journeySelection, setJourneySelection] = useState<{ runId: string; topicId: string } | null>(null)

  const [practiceResults, setPracticeResults] = useState<
    {
      runId: string
      skillId: string
      title: string
      result: Practice
    }[]
  >(() => {
    try {
      const saved = JSON.parse(
        sessionStorage.getItem(`studyhub:practice-results:${userId}`) || '[]',
      )
      return Array.isArray(saved)
        ? saved.filter(
            (entry) =>
              entry?.result?.graded_at &&
              Array.isArray(entry.result.items) &&
              entry.runId &&
              entry.skillId,
          )
        : []
    } catch {
      return []
    }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(`studyhub:practice-results:${userId}`, JSON.stringify(practiceResults))
    } catch {
      /* Results remain available in memory when browser storage is unavailable. */
    }
  }, [practiceResults, userId])
  const [repeatPractice, setRepeatPractice] = useState<{ runId: string; skillId: string } | null>(
    null,
  )
  const classResults = practiceResults.filter((entry) => entry.runId === run.id)
  const completedSkills = new Set(classResults.map((entry) => entry.skillId))
  function recordPracticeResult(skillId: string, title: string, result: Practice) {
    setRepeatPractice(null)
    setPracticeResults((current) => [
      ...current.filter((entry) => entry.runId !== run.id || entry.skillId !== skillId),
      { runId: run.id, skillId, title, result },
    ])
    setReload((value) => value + 1)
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
      .then((value) => {
        if (!stopped) setPath(value)
      })
      .catch((error) => {
        if (stopped) return
        setPathError(errorMessage(error))
        if (error instanceof ApiError && error.status === 401) onExpired()
      })
      .finally(() => {
        if (!stopped) setLoading(false)
      })
    return () => {
      stopped = true
    }
  }, [run.id, refresh, reload, topics])
  useEffect(() => {
    let stopped = false
    setActivityError('')
    request<LearningActivity>(`/course-runs/${run.id}/learning-activity`)
      .then((value) => {
        if (!stopped) setActivity(value)
      })
      .catch((error) => {
        if (stopped) return
        setActivity(null)
        setActivityError(errorMessage(error))
        if (error instanceof ApiError && error.status === 401) onExpired()
      })
    return () => {
      stopped = true
    }
  }, [run.id, refresh, reload, activityRefresh])
  useEffect(() => {
    if (forecastBusy.current) return
    let stopped = false
    const sequence = ++forecastSequence.current
    setPredictionLoading(true)
    setPredictionError('')
    request<PredictionResult>(forecastUrl)
      .then((value) => {
        if (!stopped && sequence === forecastSequence.current) setPrediction(value)
      })
      .catch((error) => {
        if (stopped || sequence !== forecastSequence.current) return
        setPrediction(null)
        setPredictionError(errorMessage(error))
        if (error instanceof ApiError && error.status === 401) onExpired()
      })
      .finally(() => {
        if (!stopped && sequence === forecastSequence.current) setPredictionLoading(false)
      })
    return () => {
      stopped = true
    }
  }, [forecastUrl, refresh, activityRefresh])
  async function compute() {
    if (forecastBusy.current) return
    forecastBusy.current = true
    ++forecastSequence.current
    setComputing(true)
    setPredictionLoading(false)
    setPredictionError('')
    if (!synthetic) setReload((value) => value + 1)
    try {
      setPrediction(
        await request<PredictionResult>(synthetic ? forecastUrl + 's' : forecastUrl, {
          method: 'POST',
          csrfToken,
          body: {},
        }),
      )
    } catch (error) {
      if (error instanceof ApiError && error.code === 'MODEL_UNAVAILABLE')
        setPrediction((current) =>
          current ? { ...current, status: 'model_unavailable', risk_score: null } : null,
        )
      else setPredictionError(errorMessage(error))
      if (error instanceof ApiError && error.status === 401) onExpired()
    } finally {
      forecastBusy.current = false
      setComputing(false)
    }
  }
  const mastered = path?.topic_states.filter((item) => item.state === 'mastered').length ?? 0
  const weak = path?.topic_states.filter((item) => item.state === 'weak').length ?? 0
  const unassessed = path?.topic_states.filter((item) => item.state === 'not_assessed').length ?? 0
  const assessed = mastered + weak
  const dateTime = (value: string) =>
    new Date(value).toLocaleString('vi-VN', { timeZone: run.timezone })
  const overdue = activity?.schedule.find((item) => item.status === 'overdue')
  const lastRead = activity?.last_read
  const firstStep = path?.steps[0]
  const viewedStep =
    lastRead &&
    path?.steps.find(
      (step) =>
        step.state === 'not_assessed' &&
        step.prerequisite_topic_ids?.every((id) =>
          path.topic_states.some(
            (state) => state.topic_id === id && ['mastered', 'not_available'].includes(state.state),
          ),
        ) &&
        step.materials.some(
          (material) =>
            material.document_version_id === lastRead.document_version_id &&
            material.page_start <= lastRead.page &&
            material.page_end >= lastRead.page,
        ),
    )
  const next = firstStep?.reason === 'no_current_assessment' && viewedStep ? viewedStep : firstStep
  const readNext = next?.materials[0]
  const seenNext =
    lastRead &&
    next?.materials.some(
      (material) =>
        material.document_version_id === lastRead.document_version_id &&
        material.page_start <= lastRead.page &&
        material.page_end >= lastRead.page,
    )
  const skillStep = path?.skill_steps?.[0]
  let skillAction: { title: string; reason: string; action: () => void } | undefined
  if (skillStep) {
    const material = skillStep.materials[0]
    const seen =
      lastRead &&
      skillStep.materials.some(
        (material) =>
          material.document_version_id === lastRead.document_version_id &&
          material.page_start <= lastRead.page &&
          material.page_end >= lastRead.page,
      )
    const reason = skillReasons[skillStep.reason]
    if (material && !seen) {
      skillAction = {
        title: `Ôn tập: ${skillStep.title}`,
        reason,
        action: () => onRead(material, skillStep.topic_id),
      }
    } else if (skillStep.quiz_version_id) {
      skillAction = {
        title: `Làm quiz ${skillStep.topic_code}`,
        reason,
        action: () => onTopic(skillStep.topic_id, skillStep.quiz_version_id!),
      }
    } else {
      skillAction = {
        title: 'Xem tài liệu học phần',
        reason:
          'Kỹ năng ưu tiên chưa có tài liệu hoặc quiz phù hợp được công bố. Bạn có thể xem các nội dung khác của học phần.',
        action: onLibrary,
      }
    }
  }
  const nextAction =
    run.status !== 'active'
      ? {
          title: 'Xem lại tài liệu',
          reason: 'Lớp đang ở chế độ chỉ xem.',
          action: onLibrary,
        }
      : (skillAction ??
        (overdue
          ? {
              title: `Làm quiz ${overdue.topic_code}`,
              reason: `Hạn nộp ${dateTime(overdue.due_at)} đã qua. Bạn vẫn có thể nộp bài.`,
              action: () => onTopic(overdue.topic_id),
            }
          : activity && activity.page_views === 0 && assessed === 0 && (firstMaterial || readNext)
            ? {
                title: 'Mở tài liệu đầu tiên',
                reason: 'Chưa ghi nhận hoạt động học trong lớp này.',
                action: () => onRead((readNext || firstMaterial)!),
              }
            : next && next.reason === 'low_quiz_score' && readNext
              ? {
                  title: `Ôn ${next.topic_code}`,
                  reason: reasons[next.reason],
                  action: () => onRead(readNext),
                }
              : next?.quiz_version_id
                ? {
                    title: `Làm quiz ${next.topic_code}`,
                    reason: seenNext
                      ? 'Bạn đã xem tài liệu của chủ đề này. Hãy kiểm tra mức độ hiểu bằng quiz.'
                      : reasons[next.reason],
                    action: () => onTopic(next.topic_id, next.quiz_version_id!),
                  }
                : lastRead
                  ? {
                      title: 'Tiếp tục đọc',
                      reason: `${lastRead.title} · trang ${lastRead.page}`,
                      action: () => onRead({ ...lastRead, page_start: lastRead.page }),
                    }
                  : {
                      title: 'Xem tài liệu học phần',
                      reason: 'Xem tài liệu đã công bố để chọn nội dung học tiếp.',
                      action: onLibrary,
                    }))
  const roadmap = view !== 'progress'
  const skillsView = view === 'skills'
  const states = !loading && !pathError ? path?.topic_states : undefined
  const priority = new Map(path?.steps.map((step, index) => [step.topic_id, index]) ?? [])
  const orderedTopics = [...topics].sort(
    (a, b) =>
      (priority.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (priority.get(b.id) ?? Number.MAX_SAFE_INTEGER) || a.order_index - b.order_index,
  )
  const formatScore = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 1 })
  return (
    <section
      className={`learning-insights learning-review-v3 ${skillsView ? 'is-skills' : roadmap ? 'is-roadmap' : 'is-progress'}`}
      aria-labelledby="guidance-title"
    >
      <header className="section-heading">
        <div>
          <h2 id="guidance-title" className="sr-only">
            {roadmap ? 'Lộ trình học tập' : 'Tiến độ học tập'}
          </h2>
          <p className="sr-only">
            {roadmap
              ? 'Theo dõi các chủ đề và tiếp tục học theo lộ trình.'
              : 'Theo dõi quá trình học và kết quả của bạn.'}
          </p>
        </div>
        {roadmap && (
          <button
            className="button button-secondary"
            disabled={loading}
            onClick={() => setReload((value) => value + 1)}
          >
            Cập nhật lộ trình
          </button>
        )}
      </header>
      <div
        className={roadmap ? 'guidance-layout roadmap-layout' : 'guidance-layout progress-layout'}
      >
        {synthetic && (
          <p className="notice">
            <strong>Dữ liệu mô phỏng</strong> · Lớp {run.code} · chỉ xem và thử dự báo.
          </p>
        )}
        {activityError && (
          <p role="alert" className="notice notice-error">
            {activityError}
          </p>
        )}
        {loading && <p role="status">Đang cập nhật lộ trình…</p>}
        {pathError && (
          <p role="alert" className="notice notice-error">
            {pathError}
          </p>
        )}
        {!activity && !activityError && <p role="status">Đang tải thống kê học tập…</p>}
        {states && !roadmap && <ProgressPortrait states={states} masteredSkills={path?.skill_states?.filter(s=>s.state==='mastered').length || 0} totalSkills={path?.skill_states?.length || 0} next={nextAction} labels={stateLabels} onOpenTopic={onOpenTopic} />}
        {!roadmap && (states || activity) && (
          <section className="insight-card progress-activity">
            <h3>Tiến độ &amp; hoạt động học tập</h3>
            {activity && !activity.started && (
              <p>
                Lớp chưa bắt đầu. Ngày bắt đầu {dateTime(activity.starts_at)} ({activity.timezone}).
              </p>
            )}
            {states && (
              <details className="studio-progress-table"><summary>Xem bảng điểm theo chủ đề</summary><div className="progress-table-scroll" tabIndex={0} aria-label="Tiến độ theo chủ đề">
                <table>
                  <thead>
                    <tr>
                      <th>Chủ đề</th>
                      <th>Trạng thái</th>
                      <th>Điểm quiz hiện hành</th>
                      <th>Hành động</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderedTopics.map((topic) => {
                      const state = states.find((item) => item.topic_id === topic.id)
                      return (
                        <tr key={topic.id}>
                          <th scope="row">
                            {topic.code} · {topic.title}
                          </th>
                          <td>
                            <span className={`path-state path-${state?.state ?? 'unknown'}`}>
                              {stateLabels[state?.state ?? ''] ?? 'Chưa có dữ liệu'}
                            </span>
                          </td>
                          <td>
                            {state?.score_percent != null ? (
                              <>
                                <progress
                                  max={100}
                                  value={state.score_percent}
                                  aria-label={topic.title}
                                />
                                <strong>{formatScore(state.score_percent)}%</strong>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>
                            <button className="text-button" onClick={() => onOpenTopic(topic.id)}>
                              Mở chủ đề
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div></details>
            )}
            {activity && (
              <>
                <dl className="activity-inline">
                  <div>
                    <dt>Ngày có xem trang · {synthetic ? 'từ đầu lớp' : '7 ngày'}</dt>
                    <dd>{synthetic ? activity.active_days : activity.active_days_7}</dd>
                  </div>
                  <div>
                    <dt>Lượt xem trang hợp lệ · {synthetic ? 'từ đầu lớp' : '7 ngày'}</dt>
                    <dd>{synthetic ? activity.page_views : activity.page_views_7}</dd>
                  </div>
                  {!synthetic && (
                    <div>
                      <dt>Tài liệu khác nhau · 7 ngày</dt>
                      <dd>{activity.documents_7}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Học gần nhất</dt>
                    <dd>
                      {activity.last_activity_at
                        ? dateTime(activity.last_activity_at)
                        : 'Chưa ghi nhận'}
                    </dd>
                  </div>
                </dl>
                <p className="muted">
                  Hoạt động đọc được tổng hợp theo lớp; lượt xem không chứng minh đã hiểu bài.
                </p>
                {!synthetic && (
                  <>
                    {!!activity.schedule.length && (
                      <>
                        <h4>Lịch quiz của lớp</h4>
                        <ul className="path-steps">
                          {activity.schedule.map((item) => (
                            <li key={item.quiz_version_id}>
                              <strong>
                                {item.topic_code} · {item.title} · v{item.version}
                              </strong>
                              <p>
                                Hạn {dateTime(item.due_at)} ({run.timezone}) ·{' '}
                                {deadlineLabels[item.status]}
                                {item.graded && ' · Đã chấm'}
                                {!item.current && item.status !== 'archived' && ' · Phiên bản cũ'}
                              </p>
                              {item.current && !item.submitted_at && (
                                <button
                                  className="text-button"
                                  onClick={() => onTopic(item.topic_id)}
                                >
                                  Mở quiz {item.topic_code}
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </section>
        )}
        {roadmap && states && (
          <dl className="roadmap-summary" aria-label="Tổng quan lộ trình">
            <div>
              <dt>Chủ đề</dt>
              <dd>{states.length}</dd>
            </div>
            <div>
              <dt>Chủ đề cần ôn</dt>
              <dd>{weak}</dd>
            </div>
            <div>
              <dt>Chưa đánh giá</dt>
              <dd>{unassessed}</dd>
            </div>
            <div>
              <dt>Chưa có quiz</dt>
              <dd>{path?.unavailable_topics.length ?? 0}</dd>
            </div>
          </dl>
        )}
        {roadmap && !skillsView && activity && states && !synthetic && (
          <section className="next-study-strip">
            <div>
              <h3>{roadmap ? 'Việc nên làm tiếp' : 'Tình hình học tập hiện tại'}</h3>
              <p className="next-study-title">
                {roadmap
                  ? (skillStep?.title ?? next?.title ?? 'Tiếp tục học')
                  : assessed
                    ? `Đã đạt ${mastered}/${states.length} chủ đề`
                    : 'Bắt đầu đánh giá kiến thức của bạn'}
              </p>
              <p>
                {roadmap
                  ? nextAction.reason
                  : skillStep
                    ? `Ưu tiên ôn: ${skillStep.title}`
                    : nextAction.reason}
              </p>
            </div>
            <button className="button button-primary" onClick={nextAction.action}>
              {nextAction.title}
            </button>
          </section>
        )}
        <div hidden={!roadmap} className="insight-roadmap">
          {classResults.length > 0 && (
            <section className="practice-results" aria-label="Kết quả luyện tập">
              {classResults.map(({ skillId, title, result }) => (
                <section
                  key={result.id}
                  className="skill-practice practice-result"
                  aria-labelledby={`practice-result-${skillId}`}
                >
                  <h3 id={`practice-result-${skillId}`}>Kết quả luyện tập · {title}</h3>
                  <p role="status">
                    Đúng {result.correct_count}/{result.items.length} câu.
                  </p>
                  <details>
                    <summary>Xem lại câu trả lời</summary>
                    <ol>
                      {result.items.map((item) => (
                        <li key={item.id}>
                          <strong>{item.stem}</strong> · {item.correct ? 'Đúng' : 'Cần ôn thêm'}
                          {item.explanation && <p>{item.explanation}</p>}
                        </li>
                      ))}
                    </ol>
                  </details>
                  {!synthetic &&
                    run.status === 'active' &&
                    (repeatPractice?.runId === run.id && repeatPractice.skillId === skillId ? (
                      <SkillPractice
                        runId={run.id}
                        skillId={skillId}
                        csrfToken={csrfToken}
                        onDone={(value) => recordPracticeResult(skillId, title, value)}
                        onExpired={onExpired}
                      />
                    ) : (
                      <button
                        className="button button-secondary"
                        onClick={() => setRepeatPractice({ runId: run.id, skillId })}
                      >
                        Luyện thêm kỹ năng này
                      </button>
                    ))}
                </section>
              ))}
            </section>
          )}
          {roadmap && !skillsView && path && <TopicJourney selected={journeySelection?.runId === run.id ? journeySelection.topicId : ''} onSelect={topicId => setJourneySelection({ runId: run.id, topicId })} topics={orderedTopics} path={path} readOnly={synthetic || run.status !== 'active'} labels={stateLabels} reasons={reasons} onQuiz={onTopic} onOpenTopic={onOpenTopic} onSkills={onSkills} />}
          {path && (
            <div hidden={loading || !!pathError}><details className="studio-roadmap-skill-details" open={skillsView ? true : undefined}><summary>Tiến bộ kỹ năng · xem chi tiết</summary>
              <AdaptiveSkills
                bench={skillsView}
                path={path}
                readOnly={synthetic || run.status !== 'active'}
                onRead={onRead}
                onQuiz={onTopic}
                onAsk={onAsk}
                runId={run.id}
                csrfToken={csrfToken}
                completedSkills={completedSkills}
                onDone={recordPracticeResult}
                onExpired={onExpired}
              />
            </details></div>
          )}
        </div>
        {!roadmap && (
          <section className="insight-card risk-panel">
            <div className="forecast-panel-heading"><span className="forecast-heading-icon" aria-hidden="true">↗</span><div><span className="eyebrow">GÓC NHÌN TỪ DỮ LIỆU</span><h3>Dự báo học tập</h3></div><span className="forecast-experimental">Thử nghiệm</span></div>
            <p className="muted">
              Dự báo thử nghiệm, chỉ để tham khảo và không ảnh hưởng đến điểm.
            </p>
            {!synthetic && <details className="forecast-help">
              <summary>Cách hiểu kết quả</summary>
                <p>
                  Mô hình dùng hoạt động đọc đến hết hôm trước trong 42 ngày đầu của lớp. Kết quả
                  quiz được phản ánh ở tình hình học tập và lộ trình phía trên.
                </p>
            </details>}
            {predictionLoading && <p role="status">Đang tải trạng thái dự báo…</p>}
            {predictionError && (
              <p className="notice notice-error" role="alert">
                {predictionError}
              </p>
            )}
            {synthetic && prediction?.status === 'not_ready' && (
              <>
                <p>
                  <strong>Đang thu thập dữ liệu</strong> · Chưa có điểm dự báo.
                </p>
                {activity && (
                  <p>
                    Đã hoàn tất {activity.completed_days}/{activity.window_days} ngày lịch trong cửa
                    sổ dự báo.
                  </p>
                )}
                {prediction.cutoff_end_at && (
                  <p>
                    Có thể tính sớm nhất từ {dateTime(prediction.cutoff_end_at)} ({run.timezone}).
                  </p>
                )}
              </>
            )}
            {!synthetic && prediction?.status === 'not_ready' && (
              <p>Chưa hoàn tất ngày học đầu tiên. Bạn vẫn có thể cập nhật tình hình học tập.</p>
            )}

            {prediction?.status === 'outside_range' && (
              <p>
                <strong>Không hỗ trợ giai đoạn này.</strong> Mô hình sử dụng hoạt động trong 42 ngày
                đầu của lớp. Bạn có thể xem các kết quả đã lưu trong lịch sử.
              </p>
            )}
            {prediction?.status === 'not_computed' && (
              <p>
                {synthetic
                  ? 'Bấm Tính dự báo để xem kết quả của lớp mô phỏng.'
                  : 'Chưa có dự báo mới. Bấm Cập nhật đánh giá để xem.'}
              </p>
            )}
            {prediction?.status === 'model_unavailable' && (
              <p>Chưa thể tính dự báo lúc này. Bạn có thể thử lại sau.</p>
            )}
            {prediction?.status === 'insufficient_data' && (
              <p>
                Chưa đủ dữ liệu để dự báo vì chưa ghi nhận lượt xem tài liệu trong khoảng thời gian
                được tính.
              </p>
            )}
            {synthetic && activity && (
              <p className="muted">
                Dự báo dùng hoạt động mô phỏng trước {dateTime(activity.cutoff_end_at)} (giờ của
                lớp).
              </p>
            )}
            {prediction && (
              <PaceRadarWidget prediction={prediction} synthetic={synthetic} onRead={onLibrary} />
            )}
            <PredictionHistory
              runId={run.id}
              timezone={run.timezone}
              modelCode={prediction?.model_code}
              updatedAt={prediction?.computed_at}
              onExpired={onExpired}
            />
            {prediction?.status === 'ok' &&
              (prediction.computed_at || (!synthetic && prediction.cutoff_end_at)) && (
                <details className="progress-details">
                  <summary>Thông tin dự báo</summary>
                  {!synthetic && prediction.cutoff_end_at && (
                    <p>Dữ liệu đến {dateTime(prediction.cutoff_end_at)} (giờ của lớp).</p>
                  )}
                  {prediction.computed_at && (
                    <p>Cập nhật lúc {dateTime(prediction.computed_at)} (giờ của lớp).</p>
                  )}
                </details>
              )}
            <div className="guidance-actions">
              {!synthetic && (
                <button
                  className="button button-primary"
                  disabled={loading || computing}
                  onClick={() => void compute()}
                >
                  {computing ? 'Đang cập nhật đánh giá…' : 'Cập nhật đánh giá'}
                </button>
              )}
              {synthetic &&
                !predictionLoading &&
                prediction &&
                prediction.status !== 'not_ready' && (
                  <button
                    className="button button-primary"
                    disabled={computing}
                    onClick={() => void compute()}
                  >
                    {computing ? 'Đang tính dự báo…' : 'Tính dự báo'}
                  </button>
                )}
              {activity?.linked_run && (
                <button
                  className="button button-secondary"
                  onClick={() => onSwitchRun(activity.linked_run!)}
                >
                  {synthetic ? 'Quay lại lớp thật' : 'Xem bản demo dự báo'} ·{' '}
                  {activity.linked_run.code}
                </button>
              )}
            </div>
          </section>
        )}
      </div>
    </section>
  )
}
