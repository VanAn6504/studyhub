import { StudyStatus } from './ui/StudyStatus'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage, request } from './api'
import type { Topic } from './api'
import RagScopeEditor from './RagScopeEditor'
import type { RagPage, RagStatus } from './ragTypes'
const PdfViewer = lazy(() => import('./PdfViewer'))

const stateLabels: Record<RagStatus['status'], string> = {
  unprepared: 'Chưa bật',
  queued: 'Đang chờ xử lý',
  cancelled: 'Đã hủy chuẩn bị',
  processing: 'Đang chuẩn bị nguồn',
  ready: 'Sẵn sàng',
  needs_review: 'Có trang cần kiểm tra',
  failed: 'Chuẩn bị chưa thành công',
  disabled: 'Đã tắt',
}
const pageLabels: Record<RagPage['state'], string> = {
  automatic: 'Hệ thống xử lý tự động',
  checked: 'Giảng viên đã kiểm tra',
  needs_review: 'Cần kiểm tra',
  excluded: 'Đã loại',
}
const issueLabels: Record<string, string> = {
  contains_images: 'Có ảnh cần đối chiếu',
  short_or_empty: 'Ít hoặc không có chữ',
  extraction_failed: 'Không trích được chữ',
  possible_toc: 'Có thể là mục lục',
  possible_cover: 'Có thể là trang bìa',
  excluded_kind: 'Loại nội dung không dùng tự động',
  manual_transcription: 'Bản phiên chép cần kiểm tra',
  ocr_transcription: 'Phiên chép từ OCR đã được giảng viên kiểm tra',
  page_text_limit:
    'Trang quá dày chữ để dùng tự động; cần chọn hoặc phiên chép nội dung đã kiểm tra',
}

export default function RagDocumentPanel({
  versionId,
  documentStatus,
  csrfToken,
  onPublished,
  onExpired,
  compact = false,
  onReview,
  topics = [],
  pageCount = 1,
  active = true,
}: {
  versionId: string
  documentStatus: string
  csrfToken: string
  onPublished: () => void
  onExpired: () => void
  compact?: boolean
  onReview?: () => void
  topics?: Topic[]
  pageCount?: number
  active?: boolean
}) {
  const [state, setState] = useState<RagStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState(true)
  const [pages, setPages] = useState<RagPage[]>([])
  const [selected, setSelected] = useState(0)
  const [pagesLoading, setPagesLoading] = useState(false)
  const [pageIndex, setPageIndex] = useState(0)
  const [pageTotal, setPageTotal] = useState(0)
  const [transcription, setTranscription] = useState('')
  const [transcriptionOrigin, setTranscriptionOrigin] = useState<'manual' | 'ocr'>('manual')
  const [ocrDraft, setOcrDraft] = useState<{ confidence: number | null; truncated: boolean } | null>(null)
  const [ocrError, setOcrError] = useState('')
  const transcriptionPanel = useRef<HTMLDetailsElement>(null)
  const ocrFlight = useRef(false)
  const [preview, setPreview] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const statusFlight = useRef<{ key: string; promise: Promise<RagStatus> } | null>(null)
  const page = pages.find((p) => p.pdf_page === selected)
  const ocrSelection = useRef('')
  ocrSelection.current = `${versionId}:${page?.pdf_page}:${page?.revision}`
  const processing = state?.status === 'processing' || state?.status === 'queued'
  const canReview = !!state?.enabled && !state.legacy && !processing && !busy
  useEffect(() => {
    setTranscription(''); setOcrDraft(null); setOcrError(''); setTranscriptionOrigin('manual')
  }, [versionId, selected])
  const fail = useCallback(
    (value: unknown) => {
      setError(errorMessage(value))
      if (value instanceof ApiError && value.status === 401) onExpired()
    },
    [onExpired],
  )
  useEffect(() => {
    if (!active) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    setLoading(true)
    setError('')
    async function load() {
      const key = `${versionId}:${documentStatus}:${refresh}`
      const flight =
        statusFlight.current?.key === key
          ? statusFlight.current
          : { key, promise: request<RagStatus>(`/document-versions/${versionId}/rag`) }
      statusFlight.current = flight
      try {
        const value = await flight.promise
        if (!stopped) {
          setState(value)
          setLoading(false)
          if (value.status === 'processing' || value.status === 'queued')
            timer = setTimeout(load, 2000)
        }
      } catch (value) {
        if (!stopped) {
          fail(value)
          setLoading(false)
        }
      } finally {
        // Reuse only an in-flight read for this version/revision (including StrictMode setup).
        if (statusFlight.current === flight) statusFlight.current = null
      }
    }
    void load()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [active, versionId, documentStatus, refresh, fail])
  useEffect(() => {
    let stopped = false
    if (!active || !open || processing) return
    setPagesLoading(true)
    request<{ items: RagPage[]; total: number }>(
      `/document-versions/${versionId}/rag/pages?needs_review_only=${filter}&limit=10&offset=${pageIndex * 10}`,
    )
      .then((value) => {
        if (!stopped) {
          setPages(value.items)
          setPageTotal(value.total)
          if (value.total > 0 && pageIndex * 10 >= value.total) {
            setPageIndex(Math.max(0, Math.ceil(value.total / 10) - 1))
            return
          }
          setSelected((old) =>
            value.items.some((p) => p.pdf_page === old) ? old : value.items[0]?.pdf_page || 0,
          )
        }
      })
      .catch((value) => {
        if (!stopped) fail(value)
      })
      .finally(() => {
        if (!stopped) setPagesLoading(false)
      })
    return () => {
      stopped = true
    }
  }, [active, open, filter, versionId, refresh, processing, fail, pageIndex])
  async function toggle(enable: boolean) {
    setBusy(true)
    setError('')
    try {
      const value = await request<RagStatus>(
        `/document-versions/${versionId}/rag/${enable ? (state?.enabled && state.status === 'failed' ? 'retry' : 'enable') : 'disable'}`,
        { method: 'POST', csrfToken },
      )
      setState(value)
      setRefresh((v) => v + 1)
      if (enable) onPublished()
    } catch (value) {
      fail(value)
    } finally {
      setBusy(false)
    }
  }
  async function review(action: 'allow' | 'exclude', text?: string) {
    if (!page) return
    setBusy(true)
    setError('')
    try {
      const value = await request<RagStatus>(
        `/document-versions/${versionId}/rag/pages/${page.pdf_page}`,
        {
          method: 'PATCH',
          csrfToken,
          body: { revision: page.revision, action, ...(text ? { transcription: text, transcription_origin: transcriptionOrigin } : {}) },
        },
      )
      setState(value)
      setRefresh((v) => v + 1)
      setTranscription('')
      setOcrDraft(null)
      setOcrError('')
      setTranscriptionOrigin('manual')
    } catch (value) {
      fail(value)
    } finally {
      setBusy(false)
    }
  }
  async function readOcr() {
    if (!page || busy || ocrFlight.current) return
    ocrFlight.current = true
    const target = ocrSelection.current
    setBusy(true)
    setOcrError('')
    try {
      const draft = await request<{ text: string; confidence: number | null; truncated: boolean }>(
        `/document-versions/${versionId}/rag/pages/${page.pdf_page}/ocr`,
        { method: 'POST', csrfToken, body: { revision: page.revision } },
      )
      if (ocrSelection.current !== target) return
      setTranscription(draft.text)
      setOcrDraft(draft)
      setTranscriptionOrigin('ocr')
      setPreview(true)
      if (transcriptionPanel.current) transcriptionPanel.current.open = true
    } catch (value) {
      if (ocrSelection.current === target) {
        setOcrError(errorMessage(value))
        if (value instanceof ApiError && value.status === 401) onExpired()
      }
    }
    finally { ocrFlight.current = false; setBusy(false) }
  }
  return (
    <section className="rag-document" aria-label="Trợ giảng cho phiên bản PDF">
      <p>
        <strong>Trạng thái:</strong>{' '}
        {loading
          ? 'Đang tải trạng thái…'
          : state?.legacy
            ? 'Đang dùng nguồn đã duyệt trước đây'
            : state
              ? <StudyStatus state={state.status==='ready' && documentStatus!=='published'?'unknown':state.status}>{stateLabels[state.status]}</StudyStatus>
              : 'Không tải được trạng thái'}
      </p>
      {state && !processing && (
        <p className="muted">
          {state.usable_pages} trang sẵn sàng · {state.counts.needs_review} trang cần kiểm tra.
        </p>
      )}
      {documentStatus !== 'published' && state?.enabled && (
        <p className="muted">PDF chưa công bố; chatbot hiện không sử dụng tài liệu này.</p>
      )}
      <div className="rag-actions">
        {(!state?.enabled ||
          state?.legacy ||
          state?.status === 'failed' ||
          documentStatus !== 'published') && (
          <button
            className="button button-primary"
            disabled={busy || loading || processing}
            onClick={() => void toggle(true)}
          >
            {state?.status === 'failed' ? 'Thử chuẩn bị lại' : 'Công bố và dùng cho trợ giảng'}
          </button>
        )}
        {state?.enabled && (
          <button
            className="button button-quiet"
            disabled={busy || loading}
            onClick={() => void toggle(false)}
          >
            Tắt trợ giảng cho bản này
          </button>
        )}
        <button
          className="button button-secondary"
          disabled={busy || loading || processing}
          onClick={() => (compact ? onReview?.() : setOpen((v) => !v))}
        >
          {compact ? 'Mở tài liệu' : open ? 'Đóng kiểm tra nguồn' : 'Kiểm tra nguồn'}
        </button>
        {(error || state?.status === 'failed') && (
          <button
            className="text-button"
            disabled={busy}
            onClick={() => {
              setError('')
              setRefresh((v) => v + 1)
            }}
          >
            Tải lại trạng thái
          </button>
        )}
      </div>
      {processing && (
        <p role="status">
          Hệ thống đang trích văn bản và chuẩn bị tìm kiếm. Bạn có thể tiếp tục quản lý học phần.
        </p>
      )}
      {state?.status === 'needs_review' && (
        <p className="rag-review-hint">
          Chỉ các trang đã sẵn sàng được dùng để trả lời. Kiểm tra các trang còn lại trước khi cho
          phép.
        </p>
      )}
      {(state?.progress || state?.status === 'needs_review') && (
        <details className="rag-processing-details" open={processing || undefined}>
          <summary>Chi tiết xử lý nguồn</summary>
          {state?.progress && (
            <div className="rag-progress" role="status" aria-live="polite">
              <p>
                Đã trích chữ: {state.progress.extracted_pages}/{state.progress.selected_pages} trang
                đã chọn · Tổ chức nguồn: {state.progress.chunked_pages}/
                {state.progress.selected_pages} trang.
              </p>
              <p>
                Chuẩn bị tìm kiếm: {state.progress.embedded_chunks}/{state.progress.eligible_chunks}{' '}
                phần nội dung đủ điều kiện · Tổng PDF: {state.total_pages} trang.
              </p>
              {processing && (
                <p>
                  Bạn có thể rời trang. Tiến độ đã lưu sẽ tiếp tục khi dịch vụ hoạt động trở lại.
                </p>
              )}
            </div>
          )}
          {state?.status === 'needs_review' && (
            <p className="notice">
              Nguồn sẵn sàng một phần: chỉ trang đủ điều kiện đã chuẩn bị xong được dùng. Các trang
              ít chữ/scan cần đối chiếu hoặc phiên chép. Có thể dùng OCR local để tạo bản nháp rồi kiểm tra trước khi cho phép.
            </p>
          )}
        </details>
      )}
      {!compact && state && (
        <RagScopeEditor
          versionId={versionId}
          pageCount={pageCount}
          topics={topics}
          state={state}
          csrfToken={csrfToken}
          onSaved={(value) => {
            setState(value)
            setRefresh((v) => v + 1)
          }}
        />
      )}
      {state?.status === 'failed' && (
        <p role="alert" className="notice notice-error">
          {state.error_code === 'EMBEDDING_UNAVAILABLE'
            ? 'Model tìm kiếm trên máy chưa sẵn sàng. Cần kiểm tra cấu hình rồi thử chuẩn bị lại.'
            : 'Nguồn chưa chuẩn bị xong. Hãy thử chuẩn bị lại; PDF vẫn xem được.'}
        </p>
      )}
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
      {open && !compact && (
        <div className="rag-page-review">
          {(!state?.enabled || state.legacy) && (
            <p className="notice">
              Bấm công bố và dùng cho trợ giảng trước khi lưu quyết định theo trang.
            </p>
          )}
          <p className="muted">
            Trang tự động không có nghĩa là đã được giảng viên kiểm tra. Trang có cảnh báo đang tạm
            loại khỏi nguồn trả lời; trang đã kiểm tra có thể sử dụng sau khi xử lý xong.
          </p>
          <label>
            <input
              type="checkbox"
              checked={filter}
              disabled={busy || processing}
              onChange={(e) => {
                setFilter(e.target.checked)
                setPageIndex(0)
                setTranscription('')
              }}
            />{' '}
            Chỉ hiện trang cần kiểm tra
          </label>
          {pagesLoading || processing ? (
            <p role="status">Đang cập nhật nguồn…</p>
          ) : !pages.length ? (
            <p>
              {filter
                ? 'Không có trang cần kiểm tra.'
                : 'Chưa có nguồn. Bấm công bố và dùng cho trợ giảng để chuẩn bị.'}
            </p>
          ) : (
            <>
              <div className="rag-actions" aria-label="Phân trang nguồn">
                <button
                  className="button button-secondary"
                  disabled={pageIndex === 0 || busy}
                  onClick={() => setPageIndex((i) => i - 1)}
                >
                  Trang nguồn trước
                </button>
                <span>
                  Nhóm{pageIndex + 1}/{Math.max(1, Math.ceil(pageTotal / 10))} · {pageTotal} trang
                </span>
                <button
                  className="button button-secondary"
                  disabled={(pageIndex + 1) * 10 >= pageTotal || busy}
                  onClick={() => setPageIndex((i) => i + 1)}
                >
                  Trang nguồn sau
                </button>
              </div>
              <label htmlFor={`rag-page-${versionId}`}>Trang cần đối chiếu</label>
              <select
                id={`rag-page-${versionId}`}
                value={selected}
                disabled={busy}
                onChange={(e) => {
                  setSelected(Number(e.target.value))
                  setTranscription('')
                  setOcrDraft(null)
                  setTranscriptionOrigin('manual')
                }}
              >
                {pages.map((p) => (
                  <option key={p.pdf_page} value={p.pdf_page}>
                    Trang {p.pdf_page} · {pageLabels[p.state]}
                  </option>
                ))}
              </select>
              {page && (
                <>
                  <p>
                    <strong>{pageLabels[page.state]}</strong>
                  </p>
                  {!!page.issues.length && (
                    <p className="notice">
                      {page.issues.map((i) => issueLabels[i] || i).join(' · ')}
                    </p>
                  )}
                  {page.text_only && (
                    <p className="notice">
                      Trang có ảnh: trợ giảng chỉ dùng phần chữ trích được. Nội dung hoặc mã nguồn
                      chỉ nằm trong ảnh cần bản phiên chép đã kiểm tra.
                    </p>
                  )}
                  <button className="text-button" onClick={() => setPreview(true)}>
                    Đối chiếu PDF trang {page.pdf_page}
                  </button>
                  <div className={preview ? 'rag-source-comparison' : ''}>
                    <pre>
                      {page.text || '[Không trích được văn bản; cần phiên chép trang gốc.]'}
                    </pre>
                    {preview && (
                      <Suspense fallback={<p role="status">Đang mở PDF để đối chiếu…</p>}>
                        <PdfViewer
                          key={`${versionId}:${page.pdf_page}`}
                          versionId={versionId}
                          title={`PDF trang ${page.pdf_page}`}
                          teacherPreview
                          initialPage={page.pdf_page}
                          onClose={() => setPreview(false)}
                        />
                      </Suspense>
                    )}
                  </div>
                  <div className="rag-actions">
                    <button
                      className="button button-primary"
                      disabled={!canReview || page.text.trim().length < 20}
                      onClick={() => void review('allow')}
                    >
                      Đã đối chiếu, cho phép trang
                    </button>
                    <button
                      className="button button-secondary"
                      disabled={!canReview}
                      onClick={() => void review('exclude')}
                    >
                      Loại trang khỏi trợ giảng
                    </button>
                  </div>
                  <details ref={transcriptionPanel}>
                    <summary>Thêm bản phiên chép cho trang {page.pdf_page}</summary>
                    <button className="button button-secondary" disabled={!canReview}
                      onClick={() => void readOcr()}>
                      {busy ? 'Đang xử lý…' : 'Đọc chữ từ ảnh (OCR Việt–Anh)'}
                    </button>
                    {ocrError && <p role="alert" className="notice error">{ocrError}</p>}
                    {ocrDraft && <p role="status">
                      Đã tạo bản nháp OCR local, chưa dùng làm nguồn. Hãy đối chiếu PDF và sửa chữ trước khi lưu.
                      {ocrDraft.confidence !== null && ocrDraft.confidence < 65 && ' Chữ có thể chưa rõ, cần kiểm tra kỹ.'}
                      {ocrDraft.truncated && ' Trang dài: bản nháp chỉ chứa 3500 ký tự đầu; hãy kiểm tra phần bị thiếu.'}
                    </p>}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        void review('allow', transcription.trim())
                      }}
                    >
                      <fieldset disabled={!canReview}>
                        <label htmlFor={`ocr-transcription-${versionId}-${page.pdf_page}`}>
                          Văn bản đã đối chiếu (20–3500 ký tự)
                        </label>
                          <textarea
                            id={`ocr-transcription-${versionId}-${page.pdf_page}`}
                            required
                            minLength={20}
                            maxLength={3500}
                            rows={5}
                            value={transcription}
                            onChange={(e) => setTranscription(e.target.value)}
                          />
                        <button className="button button-secondary">
                          Lưu phiên chép và cho phép trang
                        </button>
                      </fieldset>
                    </form>
                  </details>
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}
