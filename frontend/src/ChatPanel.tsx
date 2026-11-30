import { useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage, listAll, request } from './api'
import type { CourseRun } from './api'
import type { ChatSession, ChatTurn, Citation, TutorReading } from './ragTypes'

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
  const sendFlight = useRef(false)
  const [submitted, setSubmitted] = useState('')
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
      .then((value) => {
        if (!stopped) {
          setSessions(value)
          setSessionId((id) => id || value[0]?.id || '')
        }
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
  }, [active, turns, submitted])
  async function newSession() {
    const session = await request<ChatSession>(`/course-runs/${run.id}/chat-sessions`, {
      method: 'POST',
      csrfToken,
    })
    if (alive.current) {
      setSessions((v) => [session, ...v])
      setSessionId(session.id)
      setQuestion('')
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
    setSubmitted(message)
    const requestKey =
      key ||
      (retry.current?.message === message && retry.current.topicId === contextTopicId &&
        retry.current.reading?.document_version_id === contextReading?.document_version_id &&
        retry.current.reading?.pdf_page === contextReading?.pdf_page && retry.current.reading?.skill_id === contextReading?.skill_id
        ? retry.current.key
        : crypto.randomUUID())
    try {
      const id = sessionId || (await newSession())
      retry.current = { message, key: requestKey, topicId: contextTopicId, reading: contextReading }
      await request<ChatTurn>(`/chat-sessions/${id}/messages`, {
        method: 'POST',
        csrfToken,
        body: { skill_id: contextReading?.skill_id || null, message, request_key: requestKey, topic_id: contextTopicId || null,
          document_version_id: contextReading?.document_version_id || null, pdf_page: contextReading?.pdf_page || null },
      })
      if (alive.current) {
        setQuestion('')
        retry.current = null
        setRefresh((v) => v + 1)
      }
    } catch (value) {
      if (alive.current) {
        setQuestion(message)
        fail(value)
      }
    } finally {
      sendFlight.current = false
      if (alive.current) { setBusy(false); setSubmitted('') }
    }
  }
  return (
    <section className="chat-panel" aria-labelledby="chat-title">
      <div className="chat-toolbar">
      <div className="chat-intro">
        <h3 id="chat-title">Trợ giảng AI</h3>
        {(topicTitle || reading) && <p className="muted chat-context" title={reading ? `${readingTitle || 'PDF đang đọc'} · trang ${reading.pdf_page}` : topicTitle}>{reading ? `${readingTitle || 'PDF đang đọc'} · trang ${reading.pdf_page}` : topicTitle}</p>}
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
      {canWrite && (reading || topicTitle) && (
        <details className="chat-sessions">
          <summary>Thao tác nhanh</summary>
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
        </div>
      </details>
      </div>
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
        {turns.map((turn) => (
          <article className="chat-turn" key={turn.id}>
            <p>
              <strong>Bạn:</strong> {turn.question}
            </p>
            <p className="chat-answer">
              <strong>Trợ giảng:</strong>{' '}
              {turn.status === 'pending'
                ? 'Đang xử lý. Hãy tải lại lịch sử sau ít giây.'
                : turn.status === 'provider_error'
                  ? 'Mô hình chưa trả lời được. Có thể thử lại câu hỏi này.'
                  : turn.answer}
            </p>
            <div className="chat-citations">
              {turn.citations.filter((c, i, all) => all.findIndex(other => other.document_version_id === c.document_version_id && other.pdf_page === c.pdf_page) === i).map((citation) => (
                <button key={`${citation.document_version_id}:${citation.pdf_page}`} className="chat-source text-button"
                  title={`Mở PDF bản ${citation.version}`} onClick={() => onRead(citation)}>
                  {citation.title || citation.document_code} · trang {citation.pdf_page}
                </button>
              ))}
            </div>
            {(turn.status === 'provider_error' || turn.status === 'pending') && canWrite && (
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
        {busy && submitted && <article className="chat-turn"><p><strong>Bạn:</strong> {submitted}</p><p role="status">Trợ giảng đang tìm nguồn và trả lời…</p></article>}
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
