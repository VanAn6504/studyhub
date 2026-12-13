import { useEffect, useRef, useState } from 'react'
import { request } from './api'
import type { CourseRun, QuizMetadata } from './api'
import type { Attempt } from './learningTypes'

export default function QuizPlayer({
  run,
  topicId,
  quiz,
  csrfToken,
  attempt,
  history,
  historyLoading,
  onBack,
  onAttempt,
  onFailure,
  onCompleted,
  onDirtyChange,
  onBusyChange,
}: {
  run: CourseRun
  topicId: string
  quiz: QuizMetadata | null
  csrfToken: string
  attempt: Attempt | null
  history: Attempt[]
  historyLoading: boolean
  onBack: () => void
  onAttempt: (attempt: Attempt | null) => void
  onFailure: (failure: unknown) => void
  onCompleted: () => void
  onDirtyChange?: (value: boolean) => void
  onBusyChange?: (value: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const pendingSubmit = useRef<{ id: string; revision: number } | null>(null)
  const [questionIndex, setQuestionIndex] = useState(0)
  const questionCards = useRef<Record<string, HTMLFieldSetElement | null>>({})
  const [tab, setTab] = useState<'result' | 'review' | 'history'>('result')
  const [message, setMessage] = useState('')
  const [answers, setAnswers] = useState<Record<string, string | null>>({})
  const [loadedAttempt, setLoadedAttempt] = useState<Attempt | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const submitDialog = useRef<HTMLDialogElement>(null),
    retrySubmit = useRef(false)
  const dirty =
    !!attempt &&
    attempt.status === 'in_progress' &&
    attempt.items.some(
      (item) => (answers[item.quiz_version_item_id] ?? null) !== item.selected_option,
    )
  const unanswered =
    attempt?.items.filter((item) => !answers[item.quiz_version_item_id]).length || 0
  useEffect(() => {
    if (dirty && saveState === 'saved') {
      setSaveState('idle')
      setMessage('')
    }
  }, [dirty, saveState])
  const key = useRef('')
  useEffect(
    () => () => {
      onDirtyChange?.(false)
      onBusyChange?.(false)
    },
    [onDirtyChange, onBusyChange],
  )
  useEffect(() => {
    onBusyChange?.(busy)
  }, [busy, onBusyChange])
  useEffect(() => {
    onDirtyChange?.(
      !!attempt &&
        attempt.status === 'in_progress' &&
        attempt.items.some(
          (item) => (answers[item.quiz_version_item_id] ?? null) !== item.selected_option,
        ),
    )
  }, [attempt, answers, onDirtyChange])
  // An explicit reload/resume replaces the local answer buffer.
  if (attempt !== loadedAttempt) {
    setLoadedAttempt(attempt)
    if (attempt?.id !== loadedAttempt?.id) setQuestionIndex(0)
    setAnswers(
      Object.fromEntries(
        (attempt?.items || []).map((item) => [item.quiz_version_item_id, item.selected_option]),
      ),
    )
  }
  const canWrite = run.status === 'active' && run.data_origin === 'real'
  const finished = history
    .filter((value) => value.status === 'completed')
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))
  const current = history.find(
    (value) =>
      value.status === 'in_progress' && value.quiz_version_id === quiz?.published_version_id,
  )
  const latest = finished.filter(a=>a.quiz_version_id===quiz?.published_version_id).at(-1)
  const completed = attempt?.status === 'completed'
  const display = completed ? attempt : latest
  const dateLabel = (value: Attempt) => {
    const time = value.completed_at || value.graded_at
    return time
      ? new Date(time).toLocaleString('vi-VN', { timeZone: run.timezone })
      : 'Chưa có thời gian nộp'
  }

  async function openAttempt(value: Attempt, nextTab: typeof tab = 'result') {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    try {
      const saved = await request<Attempt>(`/attempts/${value.id}`)
      setTab(nextTab)
      onAttempt(saved)
    } catch (failure) {
      onFailure(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  async function begin() {
    if (!quiz || !canWrite || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setMessage('')
    if (!key.current) key.current = crypto.randomUUID()
    try {
      const value = await request<Attempt>(`/course-runs/${run.id}/topics/${topicId}/attempts`, {
        method: 'POST',
        csrfToken,
        body: { published_quiz_version_id: quiz.published_version_id, request_key: key.current },
      })
      pendingSubmit.current = null
      setSaveState('idle')
      setTab('result')
      onAttempt(value)
      key.current = ''
    } catch (failure) {
      onFailure(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  async function save(submit: boolean) {
    if (!attempt || inFlight.current || (!submit && pendingSubmit.current)) return
    inFlight.current = true
    retrySubmit.current = submit
    setSaveState('saving')
    setBusy(true)
    setMessage('')
    try {
      let revision =
        submit && pendingSubmit.current?.id === attempt.id
          ? pendingSubmit.current.revision
          : undefined
      if (revision === undefined) {
        const saved = await request<Attempt>(`/attempts/${attempt.id}/answers`, {
          method: 'PUT',
          csrfToken,
          body: {
            expected_revision: attempt.answer_revision,
            answers: Object.entries(answers).map(([id, option]) => ({
              quiz_version_item_id: id,
              selected_option: option,
            })),
          },
        })
        onAttempt(saved)
        revision = saved.answer_revision
      }
      if (submit) {
        pendingSubmit.current = { id: attempt.id, revision }
        const result = await request<Attempt>(`/attempts/${attempt.id}/submit`, {
          method: 'POST',
          csrfToken,
          body: { expected_revision: revision },
        })
        pendingSubmit.current = null
        setTab('result')
        onAttempt(result)
        onCompleted()
      } else setMessage('Đã lưu bài làm. Bạn có thể quay lại làm tiếp.')
      setSaveState('saved')
    } catch (failure) {
      setSaveState('error')
      onFailure(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  async function reload() {
    if (!attempt) return
    if (dirty && !window.confirm('Tải bài đã lưu sẽ bỏ các lựa chọn chưa lưu. Tiếp tục?')) return
    setBusy(true)
    try {
      onAttempt(await request<Attempt>(`/attempts/${attempt.id}`))
      pendingSubmit.current = null
      setSaveState('idle')
      setMessage('Đã tải bài làm được lưu ở server.')
    } catch (failure) {
      onFailure(failure)
    } finally {
      setBusy(false)
    }
  }
  function focusQuestion(index: number) {
    const item = attempt?.items[index]
    if (!item) return
    const card = questionCards.current[item.quiz_version_item_id]
    setQuestionIndex(index)
    requestAnimationFrame(() => {
      card?.focus({ preventScroll: true })
      card?.scrollIntoView({ block: 'nearest' })
    })
  }
  if (completed && display) {
    const correct = display.correct_count ?? 0
    const total = display.total_questions ?? display.items.length
    const skipped = display.items.filter((item) => item.selected_option === null).length
    const entries = finished.some((value) => value.id === display.id)
      ? finished
      : [...finished, display]
    return (
      <section className="quiz-result">
        <nav className="workspace-actions" aria-label="Mục kết quả quiz">
          {(
            [
              ['result', 'Kết quả'],
              ['review', 'Xem lại bài làm'],
              ['history', 'Lịch sử'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              className={`button button-${tab === id ? 'primary' : 'secondary'}`}
              aria-pressed={tab === id}
              disabled={busy}
              onClick={() => id === 'review' ? void openAttempt(display, 'review') : setTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        {tab === 'result' && (
          <section className={'score-card study-result '+(display.passed_for_attempt_version?'tone-success':'tone-review')}>
            <h3>Kết quả bài làm</h3>
            {quiz && quiz.published_version_id===display.quiz_version_id && <p>Ngưỡng đạt {quiz.pass_percent}%</p>}
            <strong>
              {display.score_percent?.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%
            </strong>
            <p>
              {correct}/{total} điểm · {display.passed_for_attempt_version ? 'Đạt' : 'Chưa đạt'}
            </p>
            <p>
              {correct} đúng · {total - correct - skipped} sai · {skipped} bỏ qua
            </p>
            <p>{dateLabel(display)}</p>
            {quiz?.published_version_id !== display.quiz_version_id && (
              <p>Kết quả thuộc phiên bản quiz trước.</p>
            )}
          </section>
        )}
        {tab === 'review' && (
          <section aria-label="Xem lại bài làm" className="quiz-review">
            <p>Bài đã nộp · Bạn đã trả lời {display.items.length - skipped}/{display.items.length} câu.</p>
            {display.items.map((item, index) => (
              <details className="quiz-question" key={item.quiz_version_item_id} open={index === 0}>
                <summary>Câu {index + 1}. {item.stem}</summary>
                {item.selected_option ? (
                  <div className="quiz-review-choice">
                    <strong>{item.selected_option}</strong>
                    <div><b>Bạn đã chọn</b><p>{item.options[item.selected_option]}</p></div>
                  </div>
                ) : <p className="muted">Bỏ qua</p>}
                {item.correct_option && (
                  <div className="quiz-review-choice answer-key">
                    <strong>{item.correct_option}</strong>
                    <div>
                      <b>Đáp án đúng{item.selected_option ? (item.is_correct ? ' · Bạn đã chọn đúng' : ' · Bạn đã chọn sai') : ''}</b>
                      <p>{item.options[item.correct_option]}</p>
                    </div>
                  </div>
                )}
              </details>
            ))}
          </section>
        )}
        {tab === 'history' && (
          <ol className="quiz-attempt-history">
            {entries.map((value, index) => (
              <li key={value.id} className="quiz-question">
                <strong>
                  Lần {index + 1} · {value.correct_count}/{value.total_questions} điểm ·{' '}
                  {value.passed_for_attempt_version ? 'Đạt' : 'Chưa đạt'}
                </strong>
                <p>{dateLabel(value)}</p>
                <button
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => void openAttempt(value, 'review')}
                >
                  Xem lại lần {index + 1}
                </button>
              </li>
            ))}
          </ol>
        )}
        <div className="form-actions">
          <button className="button button-secondary" disabled={busy} onClick={onBack}>
            Về nội dung học phần
          </button>
          {quiz &&
            quiz.status !== 'draft' &&
            quiz.status !== 'retired' &&
            canWrite &&
            (current ? (
              <button
                className="button button-primary"
                disabled={busy}
                onClick={() => void openAttempt(current)}
              >
                Tiếp tục làm
              </button>
            ) : (
              <button className="button button-primary" disabled={busy} onClick={begin}>
                {latest ? 'Làm lại' : 'Mở quiz bản mới'}
              </button>
            ))}
        </div>
      </section>
    )
  }
  if (!attempt && historyLoading) return <p role="status">Đang tải lịch sử quiz…</p>
  if (!attempt)
    return (
      <div className="quiz-start">
        {quiz ? (
          <div className="quiz-brief">
            <strong>{current ? 'Đang làm' : latest ? 'Đã hoàn thành' : 'Chưa làm'}</strong>
            <span>{quiz.question_count} câu hỏi · Ngưỡng đạt {quiz.pass_percent}%</span>
          </div>
        ) : (
          <p className="muted">Giảng viên chưa công bố quiz cho chủ đề này.</p>
        )}
        <div className="form-actions">
          {latest && (
            <button
              className="button button-primary"
              disabled={busy}
              onClick={() => void openAttempt(latest)}
            >
              Xem kết quả
            </button>
          )}
          {quiz &&
            quiz.status !== 'draft' &&
            quiz.status !== 'retired' &&
            canWrite &&
            (current ? (
              <button
                className="button button-primary"
                disabled={busy}
                onClick={() => void openAttempt(current)}
              >
                Tiếp tục làm
              </button>
            ) : (
              <button className="button button-primary" disabled={busy} onClick={begin}>
                {latest ? 'Làm lại' : 'Bắt đầu làm'}
              </button>
            ))}
        </div>
        {!canWrite && <p className="muted">Lớp học này chỉ cho phép xem nội dung và lịch sử.</p>}
      </div>
    )
  return (
    <div className="quiz-player">
      <div className="learning-heading">
        <h3>Bài làm của bạn</h3>
        <button
          className="button button-secondary"
          disabled={busy}
          onClick={() => {
            if (
              dirty &&
              !window.confirm('Bài làm có lựa chọn chưa lưu. Đóng và bỏ các lựa chọn chưa lưu?')
            )
              return
            onAttempt(null)
            setMessage('')
          }}
        >
          Đóng bài làm
        </button>
      </div>
      <div className="academic-quiz-layout">
        <aside className="quiz-question-navigation workspace-card">
          <h4>
            Đã trả lời {attempt.items.length - unanswered}/{attempt.items.length}
          </h4>
          <progress
            max={attempt.items.length}
            value={attempt.items.length - unanswered}
            aria-label="Số câu đã trả lời"
          />
          <div className="quiz-question-grid">
            {attempt.items.map((item, index) => (
              <button
                type="button"
                key={item.quiz_version_item_id}
                className={`button button-${index === questionIndex ? 'primary' : 'secondary'}${answers[item.quiz_version_item_id] ? ' answered' : ''}`}
                aria-current={index === questionIndex ? 'step' : undefined}
                aria-label={`Câu ${index + 1} · ${answers[item.quiz_version_item_id] ? 'Đã trả lời' : 'Chưa trả lời'}`}
                onClick={() => focusQuestion(index)}
              >
                {index + 1}
                {answers[item.quiz_version_item_id] ? ' ✓' : ''}
              </button>
            ))}
          </div>
        </aside>
        <div className="academic-question-stage">
          {attempt.items.map((item, index) => (
            <fieldset
              className={`quiz-question ${!completed && !answers[item.quiz_version_item_id] ? 'is-unanswered' : ''}`}
              key={item.quiz_version_item_id}
              ref={(element) => {
                questionCards.current[item.quiz_version_item_id] = element
              }}
              tabIndex={-1}
              hidden={index !== questionIndex}
              onFocus={() => setQuestionIndex(index)}
              disabled={busy || !canWrite || pendingSubmit.current?.id === attempt.id}
            >
              <legend>
                <span>Câu {index + 1} / {attempt.items.length}</span>
                {item.stem}
              </legend>
              {Object.entries(item.options).map(([option, label]) => (
                <label
                  className="quiz-option"
                  key={option}
                >
                  <input
                    type="radio"
                    name={item.quiz_version_item_id}
                    checked={answers[item.quiz_version_item_id] === option}
                    onChange={() =>
                      setAnswers((current) => ({ ...current, [item.quiz_version_item_id]: option }))
                    }
                  />{' '}
                  <strong>{option}.</strong> <span>{label}</span>
                </label>
              ))}
              <div className="quiz-question-steps">
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={index === 0}
                  onClick={() => focusQuestion(index - 1)}
                >
                  Câu trước
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={index === attempt.items.length - 1}
                  onClick={() => focusQuestion(index + 1)}
                >
                  Câu sau
                </button>
              </div>
              {!completed && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    setAnswers((current) => ({ ...current, [item.quiz_version_item_id]: null }))
                  }
                >
                  Bỏ lựa chọn
                </button>
              )}
            </fieldset>
          ))}
        </div>
      </div>
      {message && (
        <p className="notice notice-success" role="status">
          {message}
        </p>
      )}
      {!completed && (
        <>
          <div className="quiz-save-status" role="status">
            {saveState === 'saving'
              ? 'Đang lưu bài làm…'
              : saveState === 'error'
                ? 'Chưa hoàn tất lưu/nộp. Các lựa chọn vẫn còn trên màn hình.'
                : dirty
                  ? 'Có lựa chọn chưa lưu.'
                  : 'Đã lưu bài làm.'}
            <span>
              {' '}
              Còn {unanswered}/{attempt.items.length} câu chưa trả lời.
            </span>
            {saveState === 'error' && (
              <button
                className="text-button"
                disabled={busy || !canWrite}
                onClick={() => save(retrySubmit.current)}
              >
                Thử lưu/nộp lại
              </button>
            )}
          </div>
          <div className="form-actions">
            <button className="button button-secondary" disabled={busy} onClick={reload}>
              Tải bài đã lưu
            </button>
            <button
              className="button button-secondary"
              disabled={busy || !canWrite || !!pendingSubmit.current}
              onClick={() => save(false)}
            >
              Lưu bài làm
            </button>
            <button
              className="button button-primary"
              disabled={busy || !canWrite}
              onClick={() => submitDialog.current?.showModal()}
            >
              {busy ? 'Đang xử lý…' : 'Nộp và xem kết quả'}
            </button>
          </div>
          <dialog
            className="quiz-submit-dialog"
            ref={submitDialog}
            aria-labelledby={`submit-${topicId}`}
          >
            <h3 id={`submit-${topicId}`}>Xác nhận nộp bài</h3>
            <p>
              {unanswered
                ? `Còn ${unanswered} câu chưa trả lời. Các câu này sẽ được chấm theo quy định hiện tại.`
                : 'Bạn đã chọn đáp án cho mọi câu.'}
            </p>
            <p>Sau khi nộp, bài làm này không thể sửa. Bạn vẫn có thể làm lại bằng lượt mới.</p>
            <div className="form-actions">
              <button
                className="button button-secondary"
                onClick={() => submitDialog.current?.close()}
              >
                Tiếp tục làm bài
              </button>
              <button
                className="button button-primary"
                disabled={busy || !canWrite}
                onClick={() => {
                  submitDialog.current?.close()
                  void save(true)
                }}
              >
                Xác nhận nộp
              </button>
            </div>
          </dialog>
        </>
      )}
    </div>
  )
}
