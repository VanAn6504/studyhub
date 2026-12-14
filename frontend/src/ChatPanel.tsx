import { Icon } from './ui/AcademicUI'
import { useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage, listAll, request } from './api'
import type { CourseRun } from './api'
import type { ChatSession, ChatTurn, Citation, TutorReading } from './ragTypes'

type SendQuestion = { message: string; key: string; topicId: string | null; reading: TutorReading | null }

export default function ChatPanel({
  run,
  csrfToken,
  onExpired,
  onRead,
  topicId,
  topicTitle,
  reading,
  readingTitle,
  active = true,
  initialPrompt,
}: {
  run: CourseRun
  csrfToken: string
  onExpired: () => void
  onRead: (citation: Citation) => void
  topicId?: string
  topicTitle?: string
  reading?: TutorReading
  readingTitle?: string
  active?: boolean
  initialPrompt?: { key: string; text: string }
}) {
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [sessionId, setSessionId] = useState('')
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [question, setQuestion] = useState('')
  const [error, setError] = useState('')
  const [loadingSessions, setLoadingSessions] = useState(true)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const loading = loadingSessions || loadingHistory
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const alive = useRef(true)
  const input = useRef<HTMLTextAreaElement>(null)
  const historyBox = useRef<HTMLDivElement>(null)
  const optionsMenu = useRef<HTMLDetailsElement>(null)
  const historySession = useRef('')
  const selectedSession = useRef('')
  selectedSession.current = sessionId
  const initialHistory = useRef<{id: string; turns: ChatTurn[]} | null>(null)
  const sendFlight = useRef(false)
  const [outgoing, setOutgoing] = useState<{
    message: string; key: string; topicId: string | null; reading: TutorReading | null
    status: 'pending' | 'failed'
  } | null>(null)
  const [failedQuestions, setFailedQuestions] = useState<SendQuestion[]>([])
  const submitted = outgoing?.message || ''
  const retry = useRef<{ message: string; key: string; topicId: string | null; reading: TutorReading | null } | null>(null)
  const canWrite = run.status === 'active' && run.data_origin === 'real'
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  useEffect(() => {
    function closeOptions(event: PointerEvent) {
      if (optionsMenu.current && event.target instanceof Node && !optionsMenu.current.contains(event.target))
        optionsMenu.current.open = false
    }
    document.addEventListener('pointerdown', closeOptions)
    return () => document.removeEventListener('pointerdown', closeOptions)
  }, [])
  useEffect(() => { if (initialPrompt) setQuestion(initialPrompt.text) }, [initialPrompt?.key])
  function fail(value: unknown) {
    if (!alive.current) return
    setError(errorMessage(value))
    if (value instanceof ApiError && value.status === 401) onExpired()
  }
  useEffect(() => {
    let stopped = false
    setLoadingSessions(true)
    setError('')
    listAll<ChatSession>(`/course-runs/${run.id}/chat-sessions`)
      .then(async (value) => {
        if (stopped) return
        setSessions(value)
        if (selectedSession.current) return
        // Skip abandoned empty sessions, while keeping explicit session choices on refresh.
        for (const candidate of value) {
          const messages = await listAll<ChatTurn>(`/chat-sessions/${candidate.id}/messages`)
          if (stopped) return
          if (messages.length) {
            initialHistory.current = {id: candidate.id, turns: messages}
            setSessionId(candidate.id)
            return
          }
        }
        setSessionId(value[0]?.id || '')
      })
      .catch((value) => {
        if (!stopped) fail(value)
      })
      .finally(() => {
        if (!stopped) setLoadingSessions(false)
      })
    return () => {
      stopped = true
    }
  }, [run.id, refresh])
  useEffect(() => {
    let stopped = false
    if (historySession.current !== sessionId) {
      historySession.current = sessionId
      setTurns([])
    }
    if (!sessionId || !active) {
      setLoadingHistory(false)
      return
    }
    if (initialHistory.current?.id === sessionId) {
      setTurns(initialHistory.current.turns)
      initialHistory.current = null
      setLoadingHistory(false)
      return
    }
    setLoadingHistory(true)
    listAll<ChatTurn>(`/chat-sessions/${sessionId}/messages`)
      .then((value) => {
        if (!stopped) setTurns(value)
      })
      .catch((value) => {
        if (!stopped) fail(value)
      })
      .finally(() => {
        if (!stopped) setLoadingHistory(false)
      })
    return () => {
      stopped = true
    }
  }, [sessionId, refresh, active])
  useEffect(() => {
    if (active && !loading && window.matchMedia('(min-width: 1025px)').matches)
      input.current?.focus({ preventScroll: true })
  }, [active, loading])
  useEffect(() => {
    if (active && historyBox.current) historyBox.current.scrollTop = historyBox.current.scrollHeight
  }, [active, turns, submitted, failedQuestions])
  async function newSession(clearDraft = true) {
    const session = await request<ChatSession>(`/course-runs/${run.id}/chat-sessions`, {
      method: 'POST',
      csrfToken,
    })
    if (alive.current) {
      setSessions((v) => [session, ...v])
      setSessionId(session.id)
      if (clearDraft) { setQuestion(''); setOutgoing(null); setFailedQuestions([]) }
      retry.current = null
    }
    return session.id
  }
  async function send(
    message = question.trim(),
    key?: string,
    contextTopicId: string | null = topicId || null,
    contextReading: TutorReading | null = reading || null,
  ) {
    if (!message || busy || sendFlight.current || loading || !canWrite) return
    sendFlight.current = true
    if (optionsMenu.current) optionsMenu.current.open = false
    setBusy(true)
    setError('')
    const requestKey =
      key ||
      (retry.current?.message === message && retry.current.topicId === contextTopicId &&
        retry.current.reading?.document_version_id === contextReading?.document_version_id &&
        retry.current.reading?.pdf_page === contextReading?.pdf_page && retry.current.reading?.skill_id === contextReading?.skill_id
        ? retry.current.key
        : crypto.randomUUID())
    if (message === question.trim()) setQuestion('')
    setOutgoing({ message, key: requestKey, topicId: contextTopicId, reading: contextReading, status: 'pending' })
    try {
      const id = sessionId || (await newSession(false))
      retry.current = { message, key: requestKey, topicId: contextTopicId, reading: contextReading }
      const result = await request<ChatTurn>(`/chat-sessions/${id}/messages`, {
        method: 'POST',
        csrfToken,
        body: { skill_id: contextReading?.skill_id || null, message, request_key: requestKey, topic_id: contextTopicId || null,
          document_version_id: contextReading?.document_version_id || null, pdf_page: contextReading?.pdf_page || null },
      })
      if (alive.current) {
        setTurns(values => values.some(turn => turn.id === result.id || (result.request_key && turn.request_key === result.request_key))
          ? values.map(turn => turn.id === result.id || (result.request_key && turn.request_key === result.request_key) ? result : turn)
          : [...values, result])
        setFailedQuestions(values => values.filter(value => value.key !== requestKey))
        setOutgoing(null)
        retry.current = null
        setRefresh((v) => v + 1)
      }
    } catch (value) {
      if (alive.current) {
        setFailedQuestions(values => [...values.filter(value => value.key !== requestKey),
          { message, key: requestKey, topicId: contextTopicId, reading: contextReading }])
        setOutgoing(null)
        fail(value)
      }
    } finally {
      sendFlight.current = false
      if (alive.current) setBusy(false)
    }
  }
  return (
    <section className="chat-panel" aria-labelledby="chat-title">
      <div className="chat-toolbar">
      <div className="chat-intro">
        <div className="chat-heading"><span className="chat-avatar"><Icon name="chat" size={21} /></span><div><span className="chat-eyebrow">STUDYHUB TUTOR</span><h3 id="chat-title">Trợ giảng AI</h3></div></div>
        {(topicTitle || reading) && (
          <p className="muted chat-context" title={reading ? `${readingTitle || 'PDF đang đọc'} · trang ${reading.pdf_page}` : topicTitle}>
            <span>{reading ? readingTitle || 'PDF đang đọc' : topicTitle}</span>
            {reading && <span> · trang {reading.pdf_page}</span>}
          </p>
        )}
      </div>
      <details ref={optionsMenu} className="chat-options" onKeyDown={(e) => {
        if (e.key === 'Escape' && optionsMenu.current?.open) {
          optionsMenu.current.open = false
          optionsMenu.current.querySelector('summary')?.focus()
          e.stopPropagation()
        }
      }}>
        <summary aria-label="Tùy chọn trợ giảng" title="Tùy chọn trợ giảng">···</summary>
        <div className="chat-options-menu">
        <details className="chat-help">
          <summary>Về trợ giảng</summary>
          <p>Trợ giảng dựa vào bài đang học và các lượt hỏi gần đây còn nguồn hợp lệ. Bấm vào nguồn để mở đúng trang PDF.</p>
          <p>Câu hỏi và các đoạn tài liệu được phép có thể được gửi đến Gemini. Tránh nhập thông tin cá nhân. Với quiz chưa nộp, trợ giảng chỉ hướng dẫn cách học.</p>
        </details>
      <details className="chat-sessions">
        <summary>Cuộc trò chuyện</summary>
        <div className="rag-actions">
          <label>
            Phiên trò chuyện
            <select
              value={sessionId}
              disabled={busy || loading}
              onChange={(e) => {
                setSessionId(e.target.value)
                setQuestion('')
                setOutgoing(null)
                setFailedQuestions([])
                setError('')
                retry.current = null
              }}
            >
              {!sessions.length && <option value="">Chưa có phiên</option>}
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {new Date(s.created_at).toLocaleString('vi-VN')}
                </option>
              ))}
            </select>
          </label>
          <button
            className="button button-secondary"
            disabled={busy || !canWrite || loading}
            onClick={async () => {
              setBusy(true)
              setError('')
              try {
                await newSession()
              } catch (value) {
                fail(value)
              } finally {
                if (alive.current) setBusy(false)
              }
            }}
          >
            Phiên mới
          </button>
          <button
            className="text-button"
            disabled={busy || loading}
            onClick={() => setRefresh((v) => v + 1)}
          >
            Tải lại chat
          </button>
        </div>
      </details>
        </div>
      </details>
      </div>
      {canWrite && (reading || topicTitle) && (
        <details className="study-prompts">
          <summary>Thao tác nhanh</summary>
          {reading && <p>Giải thích và tóm tắt trang chỉ dùng trang {reading.pdf_page}. Tóm tắt bài giảng dựa trên các đoạn được chọn trong tài liệu.</p>}
          <div className="rag-actions">
            {(reading ? [
              'Giải thích nội dung trang này', 'Tóm tắt trang này', 'Tóm tắt bài giảng này',
            ] : [
              'Giải thích nội dung bài học', 'Tóm tắt chủ đề này',
            ]).concat('Cho mình một câu hỏi ôn tập').map((prompt) => (
              <button key={prompt} type="button" className="button button-secondary"
                disabled={busy || loading} onClick={() => void send(prompt)}>
                {prompt}
              </button>
            ))}
          </div>
        </details>
      )}
      {!canWrite && (
        <p className="notice">
          Lớp học {run.data_origin === 'synthetic' ? 'mô phỏng' : 'đã đóng/chưa mở'}: chỉ xem lịch
          sử, không gửi câu hỏi mới.
        </p>
      )}
      {loading && <p role="status">Đang tải lịch sử chat…</p>}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      <div ref={historyBox} className="chat-history" aria-label="Tin nhắn trợ giảng" tabIndex={0} aria-live="polite">
        {!loading && !error && !turns.length && !submitted && <div className="chat-empty"><span className="chat-empty-icon"><Icon name="cap" size={34} /></span><strong>Cùng gỡ rối bài học</strong><p>Bạn muốn hiểu rõ điều gì?<br />Hỏi về kiến thức hoặc trang tài liệu đang đọc.</p><span className="chat-empty-note"><Icon name="file" size={15} />Kiểm tra lại kiến thức qua nguồn trích dẫn</span></div>}
        {turns.map((turn) => (
          <article className="chat-turn" key={turn.id}>
            <p>
              <strong>Bạn:</strong> {turn.question}
            </p>
            <p className="chat-answer">
              <strong>Trợ giảng:</strong>{' '}
              {outgoing && outgoing.key === turn.request_key && outgoing.status === 'pending'
                ? 'Trợ giảng đang tìm nguồn và trả lời…'
                : turn.status === 'pending'
                ? 'Đang xử lý. Hãy tải lại lịch sử sau ít giây.'
                : turn.status === 'provider_error'
                  ? 'Mô hình chưa trả lời được. Có thể thử lại câu hỏi này.'
                  : turn.answer}
            </p>
            <div className="chat-citations">
              {!!turn.citations.length && <strong className="study-citation"><Icon name="book" size={15}/> Nguồn trích dẫn</strong>}
              {turn.citations.filter((c, i, all) => all.findIndex(other => other.document_version_id === c.document_version_id && other.pdf_page === c.pdf_page) === i).map((citation) => (
                <button key={`${citation.document_version_id}:${citation.pdf_page}`} className="chat-source text-button"
                  title={`Mở PDF bản ${citation.version}`} onClick={() => onRead(citation)}>
                  {citation.title || citation.document_code} · trang {citation.pdf_page}
                </button>
              ))}
            </div>
            {(turn.status === 'provider_error' || turn.status === 'pending') && canWrite && !busy && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => void send(turn.question, turn.request_key, turn.topic_id || null,
                  turn.document_version_id && turn.pdf_page ? { skill_id: turn.skill_id || undefined, document_version_id: turn.document_version_id, pdf_page: turn.pdf_page } : null)}
              >
                Thử lại câu hỏi này
              </button>
            )}
          </article>
        ))}
        {failedQuestions.filter(value => value.key !== outgoing?.key && !turns.some(turn => turn.request_key === value.key)).map(value => (
          <article className="chat-turn" key={value.key}>
            <p><strong>Bạn:</strong> {value.message}</p>
            <p>Chưa nhận được câu trả lời. Bạn có thể thử lại câu hỏi này.</p>
            {canWrite && <button className="text-button" disabled={busy}
              onClick={() => void send(value.message, value.key, value.topicId, value.reading)}>
              Thử lại câu hỏi này
            </button>}
          </article>
        ))}
        {outgoing && !turns.some(turn => turn.request_key === outgoing.key) && (
          <article className="chat-turn">
            <p><strong>Bạn:</strong> {outgoing.message}</p>
            <p role="status">Trợ giảng đang tìm nguồn và trả lời…</p>
          </article>
        )}
      </div>
      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <fieldset disabled={busy || !canWrite || loading}>
          <label>
            <textarea
              ref={input}
              aria-label="Câu hỏi cho trợ giảng · tối đa 2000 ký tự"
              placeholder="Nhập câu hỏi…"
              title="Enter để gửi · Shift+Enter để xuống dòng"
              rows={2}
              required
              maxLength={2000}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                  e.preventDefault()
                  if (question.trim()) e.currentTarget.form?.requestSubmit()
                }
              }}
            />
          </label>
          <button type="submit" className="button button-primary chat-send"
            disabled={busy || !canWrite || loading || !question.trim()}
            aria-label={busy
              ? 'Đang tìm nguồn và trả lời…'
              : retry.current?.message === question.trim()
                ? 'Thử gửi lại câu hỏi'
                : 'Gửi câu hỏi'}
            title="Gửi câu hỏi · Enter">
            <span aria-hidden="true" className={busy ? 'chat-send-spinner' : undefined}>{busy ? '' : '↑'}</span>
          </button>
        </fieldset>
      </form>
    </section>
  )
}
