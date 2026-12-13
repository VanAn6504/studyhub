import { StudyStatus } from './ui/StudyStatus'
import { useEffect, useState } from 'react'
import UploadScanStatus, { failedScan } from './UploadScanStatus'
import type { UploadScan } from './UploadScanStatus'
import type { FormEvent } from 'react'
import { errorMessage, listAll, request } from './api'
import type { QuizMetadata, Session, Topic } from './api'
import type { LearningDocument, QuestionContent, QuestionVersion } from './learningTypes'
import SkillEditor from './SkillEditor'

const quizLimit = 250

type ImportRow = {
  line: number
  topic: string
  stem?: string
  answer?: string
  difficulty?: string
  options?: Record<string, string>
  status: 'ready' | 'existing' | 'duplicate' | 'conflict' | 'error' | 'saved'
  issue?: string
  version_id?: string
}
type ImportResult = { rows: ImportRow[]; saved_by_topic: Record<string, number> }
const importLabels = {
  ready: 'Hợp lệ',
  existing: 'Đã có',
  duplicate: 'Trùng trong tệp',
  conflict: 'Xung đột',
  error: 'Lỗi',
  saved: 'Đã lưu',
}

const blank = () => ({
  code: '',
  stem: '',
  A: '',
  B: '',
  C: '',
  D: '',
  correct: 'A' as QuestionContent['correct_option'],
  explanation: '',
  source: '',
  page: 1,
})

export default function TeacherQuizEditor({
  mode = 'quiz',
  courseId,
  topic,
  documents,
  session,
  onChanged,
  onFailure,
  onActionStart,
  onDirtyChange,
  onBusyChange,
}: {
  mode?: 'quiz' | 'skills'
  courseId: string
  topic: Topic
  documents: LearningDocument[]
  session: Session
  onChanged: () => void
  onFailure: (error: unknown) => void
  onActionStart?: () => void
  onDirtyChange?: (value: boolean) => void
  onBusyChange?: (value: boolean) => void
}) {
  const [questions, setQuestions] = useState<QuestionVersion[]>([])
  const [quizzes, setQuizzes] = useState<QuizMetadata[]>([])
  const [draftId, setDraftId] = useState('')
  const [preview, setPreview] = useState<(QuizMetadata & { items: QuestionVersion[] }) | null>(null)
  const [reviewed, setReviewed] = useState(false)
  const [form, setForm] = useState(blank)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [importError, setImportError] = useState('')
  const [importScan, setImportScan] = useState<UploadScan | null>(null)
  const [importRows, setImportRows] = useState<ImportRow[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [saved, setSaved] = useState<Record<string, number> | null>(null)
  const [filter, setFilter] = useState('all')
  const [page, setPage] = useState(0)
  const [reload, setReload] = useState(0)
  const [skillDirty, setSkillDirty] = useState(false)
  const [skillBusy, setSkillBusy] = useState(false)
  const csrfToken = session.csrf_token
  useEffect(() => {
    onBusyChange?.(busy || skillBusy)
  }, [busy, skillBusy, onBusyChange])
  useEffect(() => {
    onDirtyChange?.(
      skillDirty ||
        Object.entries(blank()).some(([key, value]) => form[key as keyof typeof form] !== value),
    )
  }, [form, skillDirty, onDirtyChange])
  useEffect(
    () => () => {
      onDirtyChange?.(false)
      onBusyChange?.(false)
    },
    [onDirtyChange, onBusyChange],
  )
  useEffect(() => {
    let stopped = false
    setLoading(true)
    Promise.all([
      listAll<QuestionVersion>(`/topics/${topic.id}/question-versions`),
      listAll<QuizMetadata>(`/topics/${topic.id}/quiz-versions`),
    ])
      .then(([q, v]) => {
        if (!stopped) {
          setQuestions(q)
          setQuizzes(v)
        }
      })
      .catch(onFailure)
      .finally(() => {
        if (!stopped) setLoading(false)
      })
    return () => {
      stopped = true
    }
  }, [topic.id, reload])
  useEffect(() => {
    let stopped = false
    setReviewed(false)
    setPreview(null)
    if (draftId)
      request<QuizMetadata & { items: QuestionVersion[] }>(`/quiz-versions/${draftId}`)
        .then((value) => {
          if (!stopped) setPreview(value)
        })
        .catch(onFailure)
    return () => {
      stopped = true
    }
  }, [draftId, reload])
  const versions = documents.flatMap((document) =>
    document.versions.map((version) => ({ ...version, document })),
  )
  const importUrl = `/courses/${courseId}/question-import`
  const readyCount = importRows.filter((row) => row.status === 'ready').length
  const quizIds = [
    ...new Set(
      importRows.flatMap((row) =>
        row.topic === topic.code && row.version_id ? [row.version_id] : [],
      ),
    ),
  ]
  const eligible = importRows.filter(
    (row) => row.topic === topic.code && ['ready', 'existing'].includes(row.status),
  ).length
  const matching = importRows.filter(
    (row) =>
      filter === 'all' ||
      (filter === 'duplicate'
        ? ['duplicate', 'existing'].includes(row.status)
        : filter === 'error'
          ? ['error', 'conflict'].includes(row.status)
          : row.status === filter),
  )
  const lastPage = Math.max(0, Math.ceil(matching.length / 20) - 1)
  async function saveQuestion(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    const body: QuestionContent = {
      stem: form.stem,
      options: { A: form.A, B: form.B, C: form.C, D: form.D },
      correct_option: form.correct,
      explanation: form.explanation,
      sources: [{ document_version_id: form.source, pdf_page: form.page }],
    }
    try {
      await request(`/topics/${topic.id}/questions`, {
        method: 'POST',
        csrfToken,
        body: { ...body, code: form.code },
      })
      setForm(blank())
      setReload((value) => value + 1)
      setMessage('Đã lưu bản câu hỏi. Quiz đã công bố vẫn giữ nội dung cũ.')
    } catch (failure) {
      onFailure(failure)
    } finally {
      setBusy(false)
    }
  }
  async function importFile(selected: File, confirm: boolean, createDraft = false) {
    let scanConfirmed = false
    onActionStart?.()
    setBusy(true)
    setMessage('')
    setImportError('')
    setImportScan({ filename: selected.name, status: 'checking' })
    if (!confirm) {
      setFile(null)
      setImportRows([])
      setSaved(null)
    }
    try {
      if (selected.size > 10 * 1024 * 1024) throw new Error('Tệp tối đa 10 MiB.')
      const body = new FormData()
      body.append('file', selected)
      body.append('confirm', String(confirm))
      const result = await request<ImportResult>(importUrl, { method: 'POST', csrfToken, body })
      scanConfirmed = true
      setImportScan({ filename: selected.name, status: 'clean' })
      setFile(selected)
      setImportRows(result.rows)
      setFilter('all')
      setPage(0)
      if (confirm) {
        setSaved(result.saved_by_topic)
        setReload((value) => value + 1)
        if (createDraft)
          await createImportedQuiz(
            result.rows.flatMap((row) =>
              row.topic === topic.code && row.version_id ? [row.version_id] : [],
            ),
          )
      }
    } catch (error) {
      if (!scanConfirmed) setImportScan(failedScan(selected.name, error))
      setImportError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  async function createImportedQuiz(values: string[]) {
    const ids = [...new Set(values)]
    if (ids.length < 3 || ids.length > quizLimit) return
    setBusy(true)
    try {
      const draft = await request<QuizMetadata>(`/topics/${topic.id}/quiz-versions`, {
        method: 'POST',
        csrfToken,
        body: { question_version_ids: ids },
      })
      setDraftId(draft.id)
      setReload((value) => value + 1)
      setMessage(`Đã tạo quiz nháp ${ids.length} câu. Rà soát trước khi công bố.`)
    } catch (failure) {
      onFailure(failure)
    } finally {
      setBusy(false)
    }
  }
  async function changeVisibility() {
    if (!preview || busy || preview.id !== draftId) return
    setBusy(true)
    try {
      const updated = await request<QuizMetadata>(`/quiz-versions/${preview.id}/answer-visibility`, {
        method: 'PUT', csrfToken, body: { show_answers: !preview.show_answers },
      })
      setPreview(old => old?.id === updated.id ? { ...old, ...updated } : old)
      setQuizzes(list => list.map(q => q.id === updated.id ? updated : q))
    } catch (failure) {
      onFailure(failure)
    } finally {
      setBusy(false)
    }
  }
  async function publish() {
    if (!reviewed || !preview) return
    setBusy(true)
    try {
      await request(`/quiz-versions/${preview.id}/publish`, { method: 'POST', csrfToken })
      setReload((value) => value + 1)
      onChanged()
      setMessage('Đã công bố quiz cho sinh viên.')
    } catch (failure) {
      onFailure(failure)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="teacher-quiz-editor" data-editor-mode={mode}>
      <h3>
        {mode === 'skills' ? 'Kỹ năng' : 'Biên soạn quiz'} · {topic.code}
      </h3>
      <nav className="quiz-editor-navigation" aria-label="Công cụ biên soạn">
        <a href="#editor-skills">Kỹ năng</a>
        <a href="#editor-question">Thêm câu hỏi</a>
        <a href="#editor-import">Nhập Excel / JSON</a>
        <a href="#editor-versions">Phiên bản quiz</a>
      </nav>
      <div id="editor-skills" />
      <SkillEditor
        expanded={mode === 'skills'}
        key={topic.id}
        courseId={courseId}
        topic={topic}
        questions={questions}
        documents={documents}
        session={session}
        onChanged={onChanged}
        onDirtyChange={setSkillDirty}
        onBusyChange={setSkillBusy}
      />
      {loading && <p role="status">Đang tải dữ liệu quiz…</p>}
      <details>
        <summary id="editor-question">Thêm câu hỏi cho kỹ năng</summary>
        <form className="learning-form" onSubmit={saveQuestion}>
          <fieldset disabled={busy}>
            <label>
              Mã câu hỏi
              <input
                required
                value={form.code}
                maxLength={64}
                pattern="[A-Za-z0-9]([A-Za-z0-9_]|-)*"
                onChange={(event) => setForm({ ...form, code: event.target.value })}
              />
            </label>
            <label>
              Câu hỏi
              <textarea
                aria-label="Câu hỏi"
                required
                maxLength={4000}
                value={form.stem}
                onChange={(event) => setForm({ ...form, stem: event.target.value })}
              />
            </label>
            <div className="learning-form-grid">
              {(['A', 'B', 'C', 'D'] as const).map((option) => (
                <label key={option}>
                  Lựa chọn {option}
                  <input
                    required
                    maxLength={200}
                    value={form[option]}
                    onChange={(event) => setForm({ ...form, [option]: event.target.value })}
                  />
                </label>
              ))}
            </div>
            <label>
              Đáp án đúng
              <select
                aria-label="Đáp án đúng"
                value={form.correct}
                onChange={(event) =>
                  setForm({
                    ...form,
                    correct: event.target.value as QuestionContent['correct_option'],
                  })
                }
              >
                {['A', 'B', 'C', 'D'].map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label>
              Giải thích
              <textarea
                aria-label="Giải thích"
                required
                maxLength={4000}
                value={form.explanation}
                onChange={(event) => setForm({ ...form, explanation: event.target.value })}
              />
            </label>
            <div className="learning-form-grid">
              <label>
                PDF nguồn
                <select
                  aria-label="PDF nguồn"
                  required
                  value={form.source}
                  onChange={(event) => setForm({ ...form, source: event.target.value })}
                >
                  <option value="">Chọn phiên bản PDF</option>
                  {versions.map((version) => (
                    <option key={version.id} value={version.id}>
                      {version.document.code} · bản {version.version}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Trang nguồn
                <input
                  required
                  type="number"
                  min={1}
                  max={2000}
                  value={form.page}
                  onChange={(event) => setForm({ ...form, page: Number(event.target.value) })}
                />
              </label>
            </div>
            <div className="form-actions">
              <button
                className="button button-secondary"
                type="button"
                onClick={() => {
                  setForm(blank())
                }}
              >
                Hủy biên soạn
              </button>
              <button className="button button-primary">Lưu câu hỏi nháp</button>
            </div>
          </fieldset>
        </form>
      </details>
      <section id="editor-import" className="quiz-import-card" aria-labelledby="quiz-import-title">
        <div className="import-section-heading">
          <h3 id="quiz-import-title">Nhập câu hỏi từ tệp</h3>
          <a href={`/api/v1${importUrl}/template`}>Tải file Excel mẫu</a>
        </div>
        <UploadScanStatus scan={importScan} />
        <div className="academic-import-layout">
          <div className="academic-import-file">
            <label className="draft-import">
              Chọn hoặc đổi tệp câu hỏi
              <input
                type="file"
                accept=".xlsx,.json"
                disabled={busy || loading}
                onChange={(event) => {
                  const selected = event.target.files?.[0]
                  event.target.value = ''
                  if (selected) void importFile(selected, false)
                }}
              />
            </label>
            <details className="import-help">
              <summary>Định dạng và yêu cầu tệp</summary>
              <p>
                Excel (.xlsx) hoặc JSON · tối đa 10 MiB, 2.000 câu. Câu hỏi được lưu theo mã chủ đề
                trong tệp.
              </p>
              <p>
                Tệp được kiểm tra mã độc trước khi xem trước và xác nhận nhập. Tệp không an toàn
                hoặc chưa kiểm tra được sẽ bị chặn.
              </p>
            </details>
          </div>
          <div className="academic-import-preview">
            {importError && (
              <p className="notice notice-error" role="alert">
                {importError}
              </p>
            )}
            {file && (
              <>
                <p>
                  <strong>{file.name}</strong> ·{' '}
                  {(file.size / 1024).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} KiB ·{' '}
                  {importRows.length} câu
                </p>
                <div className="workspace-actions">
                  {(Object.keys(importLabels) as ImportRow['status'][])
                    .filter(
                      (status) =>
                        status === 'ready' || importRows.some((row) => row.status === status),
                    )
                    .map((status) => (
                      <StudyStatus key={status} state={status}>
                        {importLabels[status]}:{' '}
                        {importRows.filter((row) => row.status === status).length}
                      </StudyStatus>
                    ))}
                  {importRows.some((row) => row.topic && row.topic !== topic.code) && (
                    <span>
                      Khác chủ đề đang mở:{' '}
                      {importRows.filter((row) => row.topic && row.topic !== topic.code).length}
                    </span>
                  )}
                </div>
                {saved && (
                  <p role="status">
                    Đã nhập thành công {Object.values(saved).reduce((sum, value) => sum + value, 0)}{' '}
                    câu vào {Object.keys(saved).length} chủ đề.
                    {Object.entries(saved).map(([code, count]) => ` ${code}: ${count} câu.`)}
                  </p>
                )}
                <label>
                  Lọc dòng xem trước
                  <select
                    value={filter}
                    onChange={(event) => {
                      setFilter(event.target.value)
                      setPage(0)
                    }}
                  >
                    <option value="all">Tất cả</option>
                    <option value="ready">Hợp lệ</option>
                    <option value="duplicate">Trùng</option>
                    <option value="error">Lỗi và xung đột</option>
                  </select>
                </label>
                <div
                  className="quiz-import-scroll"
                  tabIndex={0}
                  aria-label="Bảng xem trước câu hỏi"
                >
                  <table>
                    <thead>
                      <tr>
                        <th>Dòng</th>
                        <th>Chủ đề</th>
                        <th>Câu hỏi</th>
                        <th>Đáp án</th>
                        <th>Độ khó</th>
                        <th>Trạng thái</th>
                      </tr>
                    </thead>
                    <tbody>
                      {matching.slice(page * 20, page * 20 + 20).map((row) => (
                        <tr key={row.line}>
                          <td>{row.line}</td>
                          <td>{row.topic || '—'}</td>
                          <td>
                            {row.stem ? (
                              <details>
                                <summary>{row.stem}</summary>
                                {Object.entries(row.options ?? {}).map(([key, value]) => (
                                  <p key={key}>
                                    {key}. {value}
                                  </p>
                                ))}
                              </details>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td>{row.answer || '—'}</td>
                          <td>{row.difficulty || '—'}</td>
                          <td>
                            <StudyStatus state={row.status}>{importLabels[row.status]}</StudyStatus>
                            {row.issue && <p>{row.issue}</p>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!matching.length && <p>Không có dòng phù hợp.</p>}
                </div>
                {lastPage > 0 && (
                  <div className="workspace-actions">
                    <button
                      className="button button-secondary"
                      disabled={page === 0}
                      onClick={() => setPage(page - 1)}
                    >
                      Trang trước
                    </button>
                    <span>
                      Trang {page + 1}/{lastPage + 1}
                    </span>
                    <button
                      className="button button-secondary"
                      disabled={page >= lastPage}
                      onClick={() => setPage(page + 1)}
                    >
                      Trang sau
                    </button>
                  </div>
                )}
                <div className="workspace-actions">
                  {!saved && (
                    <button
                      className="button button-primary"
                      disabled={busy || !readyCount}
                      onClick={() => void importFile(file, true)}
                    >
                      Nhập {readyCount} câu hợp lệ
                    </button>
                  )}
                  {!saved && eligible >= 3 && eligible <= quizLimit && (
                    <button
                      className="button button-secondary"
                      disabled={busy}
                      onClick={() => void importFile(file, true, true)}
                    >
                      Nhập và tạo quiz nháp ({eligible} câu)
                    </button>
                  )}
                  {saved && quizIds.length >= 3 && quizIds.length <= quizLimit && (
                    <button
                      className="button button-secondary"
                      disabled={busy}
                      onClick={() => void createImportedQuiz(quizIds)}
                    >
                      Tạo quiz nháp cho {topic.code} ({quizIds.length} câu)
                    </button>
                  )}
                </div>
                {(saved ? quizIds.length : eligible) > quizLimit && (
                  <p>
                    Mỗi quiz tối đa {quizLimit} câu. Có thể nhập toàn bộ, sau đó dùng tệp nhỏ hơn để
                    tạo quiz.
                  </p>
                )}
              </>
            )}
            {!file && !busy && (
              <p className="muted">Chọn tệp để xem số câu hợp lệ và lỗi trước khi nhập.</p>
            )}
          </div>
        </div>
      </section>
      <label id="editor-versions" className="quiz-version-select">
        Phiên bản quiz
        <select
          aria-label="Phiên bản quiz"
          value={draftId}
          disabled={busy}
          onChange={(event) => setDraftId(event.target.value)}
        >
          <option value="">Chọn để rà soát</option>
          {quizzes.map((value) => (
            <option key={value.id} value={value.id}>
              Bản {value.version} ·{' '}
              {value.status === 'draft'
                ? 'Nháp'
                : value.status === 'published'
                  ? 'Đã công bố'
                  : 'Đã nghỉ'}{value.show_answers ? ' · Hiện đáp án' : ' · Ẩn đáp án'}
            </option>
          ))}
        </select>
      </label>
      {preview && (
        <div className="quiz-review">
          <h4>Rà soát quiz bản {preview.version}</h4>
          <div className="answer-policy">
            <div>
              <strong>Cho sinh viên xem đáp án sau khi nộp</strong>
              <p id="answer-policy-info">Áp dụng cho mọi lớp dùng bản {preview.version}, kể cả bài đã nộp. Khi tắt, sinh viên chỉ xem được lựa chọn của mình.</p>
            </div>
            <button type="button" role="switch" aria-label="Cho sinh viên xem đáp án sau khi nộp"
              aria-describedby="answer-policy-info" aria-checked={!!preview.show_answers}
              disabled={busy || preview.id !== draftId} onClick={changeVisibility}>
              {preview.show_answers ? 'Đang bật' : 'Đang tắt'}
            </button>
          </div>
          {preview.items.map((question, index) => (
            <details key={question.id}>
              <summary>
                {index + 1}. {question.stem}
              </summary>
              {Object.entries(question.options).map(([key, value]) => (
                <p key={key}>
                  {key}. {value}
                </p>
              ))}
              <p>
                <strong>Đáp án {question.correct_option}</strong> · {question.explanation}
              </p>
              {question.sources.map((source) => (
                <p key={`${source.document_version_id}:${source.pdf_page}`}>
                  Nguồn:{' '}
                  {versions.find((value) => value.id === source.document_version_id)?.document
                    .code || 'PDF'}
                  {' · bản '}
                  {versions.find((value) => value.id === source.document_version_id)?.version}
                  {' · trang '}
                  {source.pdf_page}
                </p>
              ))}
            </details>
          ))}
          {preview.status === 'draft' && (
            <>
              <label className="review-confirm">
                <input
                  type="checkbox"
                  checked={reviewed}
                  disabled={busy}
                  onChange={(event) => setReviewed(event.target.checked)}
                />
                Tôi đã kiểm tra câu hỏi, đáp án và trang nguồn.
              </label>
              <button
                className="button button-primary"
                disabled={busy || !reviewed}
                onClick={publish}
              >
                Công bố quiz cho sinh viên
              </button>
            </>
          )}
        </div>
      )}
      {message && (
        <p className="notice notice-success" role="status">
          {message}
        </p>
      )}
    </section>
  )
}
