import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ApiError, errorMessage, listAll, request } from './api'
import type { CourseRun, Material, QuizMetadata, Session, Topic } from './api'
import type {
  ActivityEvent,
  Attempt,
  LearningDocument,
  LearningEventInput,
  StudentReport,
} from './learningTypes'
const PdfViewer = lazy(() => import('./PdfViewer'))
import QuizPlayer from './QuizPlayer'
import TeacherQuizEditor from './TeacherQuizEditor'
import GuidancePanel, { stateLabels } from './GuidancePanel'
import RagDocumentPanel from './RagDocumentPanel'
import ChatPanel from './ChatPanel'
import TopicEditor from './TopicEditor'
import DocumentActions from './DocumentActions'
import DocumentSettings, { defaultDocumentSettings, documentTypeLabels } from './DocumentSettings'
import type { NavigationGuard, WorkspaceRoute, WorkspaceView } from './workspaceNavigation'
import './learning.css'
import { replacePosition } from './website/navigation'
import { routeHash } from './workspaceNavigation'
import { savedPosition } from './pdf/readerState'
import type { ReadingSession } from './pdf/readerState'
import { useNarrowReader } from './workspace/CourseNavigation'

export default function LearningWorkspace({
  courseId,
  run,
  topics,
  session,
  onChanged,
  onExpired,
  route,
  onNavigate,
  onRegisterGuard,
  topicsLoading,
  chatSignal,
}: {
  courseId: string
  run?: CourseRun
  topics: Topic[]
  session: Session
  onChanged: () => void
  onExpired: () => void
  route: WorkspaceRoute
  onNavigate: (route: WorkspaceRoute) => Promise<boolean>
  onRegisterGuard: (guard: NavigationGuard | null) => void
  topicsLoading: boolean
  chatSignal: number
}) {
  const teacher = session.user.role === 'teacher'
  const reportVisible = teacher && route.view === 'report'
  const [documents, setDocuments] = useState<LearningDocument[]>([])
  const [citationDocument, setCitationDocument] = useState<LearningDocument | null>(null)
  const [topicId, setTopicId] = useState(topics[0]?.id || '')
  const topic = route.topicId
    ? topics.find((value) => value.id === route.topicId)
    : topics.find((value) => value.id === topicId) || topics[0]
  const [history, setHistory] = useState<Attempt[]>([])
  const [events, setEvents] = useState<ActivityEvent[]>([])
  const [eventCount, setEventCount] = useState(0)
  const [report, setReport] = useState<StudentReport[]>([])
  const [attempt, setAttempt] = useState<Attempt | null>(null)
  const [skillChat, setSkillChat] = useState<{ id: string; version: string; topic: string; prompt: {key: string; text: string} } | null>(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [citationTarget, setCitationTarget] = useState<{ versionId: string; page: number }>()
  const [chatVisited, setChatVisited] = useState(false)
  const [chatReading, setChatReading] = useState<{ document_version_id: string; pdf_page: number } | null>(null)
  const [fromCitation, setFromCitation] = useState(false)
  const narrow = useNarrowReader()
  const readingSessions = useRef(new Map<string, ReadingSession>())
  const positionScope = `${session.user.id}:${teacher ? 'preview' : run?.id}`
  const [guidanceVisited, setGuidanceVisited] = useState(false)
  const [quizVisited, setQuizVisited] = useState('')
  const [editorVisited, setEditorVisited] = useState('')
  const [quizDirty, setQuizDirty] = useState(false)
  const [quizBusy, setQuizBusy] = useState(false)
  const viewerReturn = useRef<WorkspaceRoute['view']>(
    route.returnView || (route.topicId ? 'topic' : 'materials'),
  )
  if (route.view === 'pdf' && route.returnView) viewerReturn.current = route.returnView
  const [uploadTarget, setUploadTarget] = useState({ topicId: '', start: 1, end: '' })
  const [pendingLink, setPendingLink] = useState<{
    versionId: string
    topicId: string
    start: number
    end: number
  } | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  const [activityReload, setActivityReload] = useState(0)
  const [file, setFile] = useState<File | null>(null)
  const [upload, setUpload] = useState({ code: '', title: '', ...defaultDocumentSettings })
  const [mapping, setMapping] = useState({ version: '', start: 1, end: 1 })
  const [pending, setPending] = useState(0)
  const [logError, setLogError] = useState('')
  const queue = useRef<LearningEventInput[]>([])
  const flushing = useRef(false)
  const flushFlight = useRef<Promise<boolean> | null>(null)
  const mounted = useRef(true)
  const csrfToken = session.csrf_token
  const canWrite = !teacher && run?.status === 'active' && run.data_origin === 'real'
  function go(view: WorkspaceRoute['view'], fields: Partial<WorkspaceRoute> = {}) {
    onNavigate({ ...route, view, ...fields })
  }
  function readPdf(versionId: string, page?: number, citation = false, contextTopicId?: string) {
    if (route.view !== 'pdf') viewerReturn.current = route.view
    if (route.view !== 'pdf' || route.versionId !== versionId)
      readingSessions.current.set(versionId, {
        id: crypto.randomUUID(),
        opened: false,
        lastPage: 0,
      })
    setFromCitation(citation)
    setCitationTarget(citation && page && route.view === 'pdf' && route.versionId === versionId
      ? { versionId, page }
      : undefined)
    if (narrow) setChatOpen(false)
    go('pdf', {
      versionId,
      page: page ?? savedPosition(positionScope, versionId)?.page ?? 1,
      returnView: viewerReturn.current as WorkspaceView,
      topicId: contextTopicId ?? (['materials', 'document'].includes(viewerReturn.current) ? undefined : route.topicId),
    })
  }
  function readMaterial(
    material: Pick<Material, 'document_version_id' | 'page_start'> & { page_end?: number },
    contextTopicId?: string,
  ) {
    if (contextTopicId) {
      readPdf(material.document_version_id, material.page_start, false, contextTopicId)
      return
    }
    const saved = savedPosition(positionScope, material.document_version_id)?.page
    readPdf(
      material.document_version_id,
      saved && saved >= material.page_start && saved <= (material.page_end ?? material.page_start)
        ? saved
        : material.page_start,
    )
  }
  async function openPathQuiz(id: string, expectedVersion?: string) {
    if (expectedVersion && run) {
      try {
        const current = await request<{ quiz: QuizMetadata | null }>(`/course-runs/${run.id}/topics/${id}/quiz`)
        if (current.quiz?.published_version_id !== expectedVersion) {
          setError('Quiz đã thay đổi. Hãy cập nhật đánh giá để chọn phiên bản hiện tại.')
          return
        }
      } catch (value) { fail(value); return }
    }
    go('quiz', { topicId: id })
  }
  function closeChat() {
    setChatOpen(false)
    document.querySelector<HTMLButtonElement>('[data-chat-opener]')?.focus({ preventScroll: true })
  }
  useEffect(() => {
    setChatReading(route.view === 'pdf' && route.versionId
      ? { document_version_id: route.versionId, pdf_page: route.page || 1 } : null)
  }, [route.view, route.versionId, route.page])
  useEffect(() => {
    if (route.view === 'progress' || route.view === 'roadmap') setGuidanceVisited(true)
  }, [route.view])
  useEffect(() => {
    if (chatSignal > 0) {
      setChatVisited(true)
      setChatOpen(true)
    }
  }, [chatSignal])
  useEffect(() => {
    if (route.view === 'quiz' && topic) setQuizVisited(topic.id)
    if (route.view === 'quiz-editor' && topic) setEditorVisited(topic.id)
    setTopicId(topic?.id || '')
    setAttempt((old) => (old?.topic_id === topic?.id ? old : null))
  }, [route.view, topic?.id])
  const fail = useCallback(
    (failure: unknown) => {
      if (!mounted.current) return
      setError(errorMessage(failure))
      if (failure instanceof ApiError && failure.status === 401) onExpired()
    },
    [onExpired],
  )
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    let stopped = false
    if (
      !loading &&
      !teacher &&
      run &&
      route.view === 'pdf' &&
      route.versionId &&
      !documents.some((d) => d.versions.some((v) => v.id === route.versionId))
    ) {
      request<LearningDocument>(`/course-runs/${run.id}/document-versions/${route.versionId}`)
        .then((value) => {
          if (!stopped) setCitationDocument(value)
        })
        .catch((value) => {
          if (!stopped) fail(value)
        })
    }
    return () => {
      stopped = true
    }
  }, [loading, teacher, run?.id, route.view, route.versionId, documents, fail])
  useEffect(() => {
    let stopped = false
    setLoading(true)
    setError('')
    setReport([])
    const path = teacher ? `/courses/${courseId}/documents` : `/course-runs/${run?.id}/documents`
    const tasks = [
      listAll<LearningDocument>(path).then((value) => {
        if (!stopped) setDocuments(value)
      }),
    ]
    if (run && !teacher) {
      tasks.push(
        listAll<Attempt>(`/course-runs/${run.id}/results`).then((value) => {
          if (!stopped) setHistory(value)
        }),
      )
    }
    if (run && reportVisible)
      tasks.push(
        listAll<StudentReport>(`/course-runs/${run.id}/report`).then((value) => {
          if (!stopped) setReport(value)
        }),
      )
    Promise.all(tasks)
      .catch((failure) => {
        if (!stopped) fail(failure)
      })
      .finally(() => {
        if (!stopped) setLoading(false)
      })
    return () => {
      stopped = true
    }
  }, [courseId, run?.id, teacher, reload, reportVisible])
  useEffect(() => {
    if (!run || teacher) return
    let stopped = false
    request<{ items: ActivityEvent[]; total: number }>(`/course-runs/${run.id}/events?limit=10`)
      .then((value) => {
        if (!stopped) {
          setEvents(value.items)
          setEventCount(value.total)
        }
      })
      .catch((failure) => {
        if (!stopped) fail(failure)
      })
    return () => {
      stopped = true
    }
  }, [run?.id, teacher, reload, activityReload])
  function changed() {
    setReload((value) => value + 1)
    onChanged()
  }
  async function mutate(action: () => Promise<unknown>, success: string) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      setMessage(success)
      changed()
    } catch (failure) {
      fail(failure)
    } finally {
      setBusy(false)
    }
  }
  async function uploadPdf(event: FormEvent) {
    event.preventDefault()
    if (!file) return
    if (file.size > 100 * 1024 * 1024) {
      fail(new Error('PDF tối đa 100 MiB.'))
      return
    }
    const body = new FormData()
    body.append('file', file)
    body.append('code', upload.code)
    body.append('title', upload.title)
    body.append('document_type', upload.document_type)
    body.append('show_in_learning', String(upload.show_in_learning))
    setBusy(true)
    setError('')
    try {
      const uploaded = await request<LearningDocument>(`/courses/${courseId}/documents`, {
        method: 'POST',
        csrfToken,
        body,
      })
      const version = uploaded.versions[0]
      setDocuments((old) => [...old, uploaded])
      setFile(null)
      changed()
      if (uploadTarget.topicId)
        setPendingLink({
          versionId: version.id,
          topicId: uploadTarget.topicId,
          start: uploadTarget.start,
          end: Number(uploadTarget.end) || version.page_count,
        })
      go('document', { versionId: version.id })
      setMessage('Đã lưu PDF nháp. Xem trước và công bố khi sẵn sàng.')
    } catch (failure) {
      fail(failure)
    } finally {
      setBusy(false)
    }
  }
  async function addVersion(document: LearningDocument, file?: File) {
    if (!file) return
    if (file.size > 100 * 1024 * 1024) {
      fail(new Error('PDF tối đa 100 MiB.'))
      return
    }
    const body = new FormData()
    body.append('file', file)
    await mutate(
      () => request(`/documents/${document.id}/versions`, { method: 'POST', csrfToken, body }),
      'Đã thêm phiên bản PDF. Liên kết chủ đề vẫn dùng bản đã chọn trước đó.',
    )
  }
  async function mapMaterial(event: FormEvent) {
    event.preventDefault()
    if (!topic) return
    const items = topic.materials.map((value) => ({
      document_version_id: value.document_version_id,
      page_start: value.page_start,
      page_end: value.page_end,
      order_index: value.order_index,
    }))
    items.push({
      document_version_id: mapping.version,
      page_start: mapping.start,
      page_end: mapping.end,
      order_index: Math.max(0, ...items.map((value) => value.order_index)) + 1,
    })
    await mutate(
      () => request(`/topics/${topic.id}/materials`, { method: 'PUT', csrfToken, body: { items } }),
      'Đã gắn tài liệu vào chủ đề.',
    )
  }
  function removeMaterial(material: Material) {
    if (!topic) return
    const items = topic.materials
      .filter((value) => value.order_index !== material.order_index)
      .map((value) => ({
        document_version_id: value.document_version_id,
        page_start: value.page_start,
        page_end: value.page_end,
        order_index: value.order_index,
      }))
    void mutate(
      () => request(`/topics/${topic.id}/materials`, { method: 'PUT', csrfToken, body: { items } }),
      'Đã bỏ liên kết tài liệu; PDF và lịch sử vẫn được giữ.',
    )
  }
  const flush = useCallback((): Promise<boolean> => {
    if (flushFlight.current) return flushFlight.current
    const task = (async () => {
      if (!queue.current.length) return true
      if (!run || !canWrite) return false
      flushing.current = true
      if (mounted.current) setLogError('')
      try {
        while (queue.current.length && mounted.current) {
          const batch = queue.current.slice(0, 50)
          await request(`/course-runs/${run.id}/events`, {
            method: 'POST',
            csrfToken,
            body: { schema_version: 'learning_event_v1', events: batch },
          })
          queue.current.splice(0, batch.length)
          if (mounted.current) setPending(queue.current.length)
        }
        if (mounted.current) setActivityReload((value) => value + 1)
        return queue.current.length === 0
      } catch (failure) {
        if (mounted.current)
          setLogError(
            'Chưa gửi được log. Bấm gửi lại trước khi rời lớp học; ID log được giữ nguyên để tránh ghi trùng.',
          )
        if (failure instanceof ApiError && failure.status === 401) fail(failure)
        return false
      } finally {
        flushing.current = false
      }
    })()
    flushFlight.current = task
    void task.finally(() => {
      if (flushFlight.current === task) flushFlight.current = null
    })
    return task
  }, [run?.id, canWrite, csrfToken, fail])
  const record = useCallback(
    (event: LearningEventInput) => {
      if (!canWrite) return
      queue.current.push(event)
      setPending(queue.current.length)
      void flush()
    },
    [canWrite, flush],
  )
  function updateAttempt(value: Attempt | null) {
    setAttempt(value)
    if (value) setHistory((all) => [value, ...all.filter((item) => item.id !== value.id)])
    if (value?.status === 'completed' && run && !teacher) {
      void request('/me/resume', {
        method: 'PUT',
        csrfToken,
        body: {
          run_id: run.id,
          topic_id: value.topic_id,
          document_version_id: null,
          view: 'results',
          page: 1,
        },
      }).catch(() => {})
    }
  }
  async function resume(value: Attempt) {
    if (quizDirty) {
      setError('Hãy lưu hoặc đóng bài đang làm trước khi mở bài khác từ lịch sử.')
      return
    }
    try {
      const saved = await request<Attempt>(`/attempts/${value.id}`)
      if (!mounted.current) return
      if (await onNavigate({ ...route, view: 'quiz', topicId: value.topic_id })) {
        setAttempt(saved)
        setTopicId(value.topic_id)
        setError('')
      }
    } catch (failure) {
      fail(failure)
    }
  }
  useEffect(() => {
    const guard: NavigationGuard = async (next) => {
      const changingContext = !next || next.courseId !== courseId || next.runId !== (run?.id || '')
      const changingTopic = next?.topicId && next.topicId !== topic?.id
      if (quizBusy || (busy && changingContext)) {
        setError('Đang lưu dữ liệu. Hãy đợi thao tác hoàn tất.')
        return false
      }
      if (
        quizDirty &&
        (changingContext || changingTopic) &&
        !window.confirm('Bài làm có lựa chọn chưa lưu. Rời trang và bỏ các lựa chọn chưa lưu?')
      )
        return false
      if (changingContext && !(await flush())) {
        setError('Log chưa gửi xong. Gửi lại log trước khi đổi lớp hoặc rời học phần.')
        return false
      }
      return true
    }
    onRegisterGuard(guard)
    const unload = (event: BeforeUnloadEvent) => {
      if (queue.current.length || quizDirty || quizBusy) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', unload)
    return () => {
      onRegisterGuard(null)
      window.removeEventListener('beforeunload', unload)
    }
  }, [courseId, run?.id, topic?.id, busy, quizBusy, quizDirty, flush, onRegisterGuard])

  async function afterPublished(versionId: string) {
    changed()
    if (!pendingLink || pendingLink.versionId !== versionId) return
    const selected = topics.find((t) => t.id === pendingLink.topicId)
    if (!selected) {
      setError('Tài liệu đã công bố nhưng chưa tìm thấy chủ đề để gắn.')
      return
    }
    try {
      if (
        selected.materials.some(
          (m) =>
            m.document_version_id === versionId &&
            m.page_start === pendingLink.start &&
            m.page_end === pendingLink.end,
        )
      ) {
        setPendingLink(null)
        return
      }
      await request(`/topics/${selected.id}/materials`, {
        method: 'PUT',
        csrfToken,
        body: {
          items: [
            ...selected.materials.map((m) => ({
              document_version_id: m.document_version_id,
              page_start: m.page_start,
              page_end: m.page_end,
              order_index: m.order_index,
            })),
            {
              document_version_id: versionId,
              page_start: pendingLink.start,
              page_end: pendingLink.end,
              order_index: Math.max(0, ...selected.materials.map((m) => m.order_index)) + 1,
            },
          ],
        },
      })
      setPendingLink(null)
      setMessage('Đã công bố và gắn tài liệu vào chủ đề.')
      onChanged()
    } catch (failure) {
      fail(failure)
    }
  }
  async function setDocumentStatus(document: LearningDocument, versionId: string) {
    setBusy(true)
    setError('')
    try {
      const status = document.status === 'published' ? 'archived' : 'published'
      await request(`/documents/${document.id}`, { method: 'PATCH', csrfToken, body: { status } })
      changed()
      if (status === 'published') await afterPublished(versionId)
      setMessage(status === 'published' ? 'Đã công bố PDF.' : 'Đã lưu trữ PDF.')
    } catch (failure) {
      fail(failure)
    } finally {
      setBusy(false)
    }
  }
  const sourceVersions = documents
    .filter((d) => d.status === 'published')
    .flatMap((document) => document.versions.map((version) => ({ ...version, document })))
  const firstPublished = sourceVersions.find(version => version.document.show_in_learning !== false)
  const versions = [
    ...documents,
    ...(citationDocument && !documents.some((d) => d.id === citationDocument.id)
      ? [citationDocument]
      : []),
  ].flatMap((document) => document.versions.map((version) => ({ ...version, document })))
  const selectedVersion = versions.find((v) => v.id === route.versionId)
  if (selectedVersion && !readingSessions.current.has(selectedVersion.id))
    readingSessions.current.set(selectedVersion.id, {
      id: crypto.randomUUID(),
      opened: false,
      lastPage: 0,
    })
  const chatTopic =
    (skillChat && route.view === 'pdf' && skillChat.version === route.versionId && skillChat.topic === route.topicId) || ['topic', 'quiz'].includes(route.view) ||
    (route.view === 'pdf' && ['topic', 'quiz'].includes(viewerReturn.current))
      ? topic
      : undefined
  const heading = (title: string, actions?: ReactNode) => (
    <div className="section-heading">
      <div>
        <h2 id="learning-workspace-heading">{title}</h2>
      </div>
      {actions}
    </div>
  )
  function quizState(value: Topic) {
    const current = history
      .filter(
        (a) =>
          a.topic_id === value.id &&
          a.status === 'completed' &&
          a.quiz_version_id === value.quiz?.published_version_id,
      )
      .sort((a, b) => (b.graded_at || '').localeCompare(a.graded_at || ''))[0]
    return !value.quiz
      ? 'Chưa có quiz'
      : !current
        ? 'Chưa đánh giá'
        : current.passed_for_attempt_version
          ? 'Đã đạt'
          : 'Cần ôn tập'
  }
  return (
    <section
      className={`learning-workspace ${chatOpen ? 'has-chat' : ''} ${narrow && chatOpen ? 'mobile-chat-active' : ''}`}
      aria-label="Nội dung học phần"
    >
      <div className="learning-content">
        {route.view === 'overview' && (
          <div className="academic-course-overview">
            <section className="academic-course-banner">
              <div>
                <h2>Tổng quan học phần</h2>
                <p>{run?.course_title || 'Nội dung học tập'}{run && ` · Lớp ${run.code}`}</p>
                <button className="button button-primary" onClick={() => go('topics')}>
                  {teacher ? 'Quản lý chủ đề' : 'Mở nội dung học phần'}
                </button>
              </div>
              <dl className="academic-course-counts">
                <div><dt>Chủ đề</dt><dd>{topics.length}</dd></div>
                <div><dt>Tài liệu</dt><dd>{documents.length}</dd></div>
                <div><dt>Chủ đề có quiz</dt><dd>{topics.filter(item => item.quiz).length}</dd></div>
              </dl>
            </section>
            <div className="academic-course-columns">
              <section className="workspace-card">
                <h3>Chủ đề học tập</h3>
                {topics.length ? <ol className="academic-topic-links">
                  {topics.map(item => <li key={item.id}>
                    <button className="text-button" onClick={() => go('topic', { topicId: item.id })}>
                      {item.code} · {item.title}
                    </button>
                    {!teacher && <span className="workspace-badge">{quizState(item)}</span>}
                  </li>)}
                </ol> : <p>Chưa có chủ đề.</p>}
              </section>
              <section className="workspace-card">
                <h3>{teacher ? 'Quản lý học phần' : 'Theo dõi việc học'}</h3>
                <div className="academic-course-shortcuts">
                  <button className="button button-secondary" onClick={() => go('materials')}>Mở tài liệu</button>
                  <button className="button button-secondary" onClick={() => go(teacher ? 'report' : 'progress')}>
                    {teacher ? 'Xem kết quả lớp' : 'Tiến độ học tập'}
                  </button>
                  <button className="button button-secondary" onClick={() => go(teacher ? 'classes' : 'roadmap')}>
                    {teacher ? 'Quản lý lớp' : 'Lộ trình học tập'}
                  </button>
                </div>
              </section>
            </div>
          </div>
        )}
        {error && (
          <p className="notice notice-error" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="notice notice-success" role="status">
            {message}
          </p>
        )}
        {loading && <p role="status">Đang tải tài liệu và bài làm…</p>}
        {pending > 0 && (
          <p className="notice" role="status">
            {logError || `Đang gửi ${pending} log học tập…`}
            {logError && (
              <button className="text-button" onClick={() => void flush()}>
                Gửi lại log
              </button>
            )}
          </p>
        )}
        {route.view === 'topics' && (
          <>
            {heading(
              teacher ? 'Chủ đề' : 'Nội dung học phần',
              <div className="workspace-actions">
                {teacher ? (
                  <button
                    className="button button-primary"
                    onClick={() => go('topic-editor', { topicId: undefined })}
                  >
                    Thêm chủ đề
                  </button>
                ) : null}
              </div>,
            )}
            {topicsLoading ? (
              <p role="status">Đang tải chủ đề…</p>
            ) : !topics.length ? (
              <div className="workspace-empty">
                <h3>Chưa có chủ đề</h3>
                <p>
                  {teacher
                    ? 'Thêm chủ đề đầu tiên hoặc vào Tài liệu để upload PDF.'
                    : 'Giảng viên chưa chuẩn bị chủ đề.'}
                </p>
              </div>
            ) : (
              <div className="workspace-grid">
                {topics.map((value) => (
                  <article className="workspace-card topic-card" key={value.id}>
                    <span className="eyebrow">{value.code}</span>
                    <h3>{value.title}</h3>
                    <p className="muted">
                      {value.materials.length} mục tài liệu ·{' '}
                      {value.quiz ? `${value.quiz.question_count} câu quiz` : 'Chưa có quiz'}
                    </p>
                    <span className="workspace-badge">
                      {teacher
                        ? value.quiz
                          ? 'Quiz đã công bố'
                          : 'Cần chuẩn bị quiz'
                        : quizState(value)}
                    </span>
                    <div className="workspace-actions">
                      <button
                        className="button button-primary"
                        onClick={() => go('topic', { topicId: value.id })}
                      >
                        {teacher ? 'Quản lý chủ đề' : 'Vào học'}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
            {!teacher && topics.some(value => value.quiz) && (
              <section className="workspace-quiz-list" aria-labelledby="course-quizzes">
                <h2 id="course-quizzes">Bài kiểm tra</h2>
                <ul>
                  {topics.filter(value => value.quiz).map(value => {
                    const current = history.find(item => item.topic_id === value.id &&
                      item.quiz_version_id === value.quiz?.published_version_id && item.status === 'in_progress')
                    const completed = history.find(item => item.topic_id === value.id && item.status === 'completed')
                    const label = current ? 'Tiếp tục làm' : completed ? 'Xem kết quả' : 'Mở quiz'
                    return <li key={value.id} className="workspace-card">
                      <div>
                        <strong>{value.title}</strong>
                        <p className="muted">{value.code} · {value.quiz?.question_count} câu · {quizState(value)}</p>
                        {completed?.score_percent != null && <p>Kết quả gần nhất: {completed.score_percent.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%</p>}
                      </div>
                      <button className="button button-secondary" onClick={() => {
                        if (current || completed) void resume((current || completed)!)
                        else go('quiz', { topicId: value.id })
                      }}>{label}</button>
                    </li>
                  })}
                </ul>
              </section>
            )}
          </>
        )}
        {teacher && route.view === 'topic-editor' && (
          <>
            {heading(route.topicId ? 'Chỉnh chủ đề' : 'Thêm chủ đề')}
            <TopicEditor
              key={route.topicId || 'new'}
              courseId={courseId}
              topic={route.topicId ? topic : undefined}
              topics={topics}
              csrfToken={csrfToken}
              onFailure={fail}
              onSaved={(id) => {
                changed()
                go('topic', { topicId: id })
              }}
            />
          </>
        )}
        {route.view === 'topic' && topic && (
          <>
            {heading(
              `${topic.code} · ${topic.title}`,
              <div className="workspace-actions">
                {teacher ? (
                  <button className="button button-secondary" onClick={() => go('topic-editor')}>
                    Chỉnh chủ đề
                  </button>
                ) : null}
              </div>,
            )}
            <div className="workspace-topic-detail">
              <h3>Mục tiêu học tập</h3>
              {topic.objectives.length ? (
                <ul>
                  {topic.objectives.map((text, i) => (
                    <li key={i}>{text}</li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Chưa có mục tiêu.</p>
              )}
              {!!topic.prerequisite_topic_ids.length && (
                <p className="muted">
                  Kiến thức tiên quyết:{' '}
                  {topic.prerequisite_topic_ids
                    .map((id) => topics.find((t) => t.id === id)?.code || '')
                    .join(', ')}
                </p>
              )}
              <h2>Tài liệu học tập</h2>
              {!topic.materials.length && (
                <p className="muted">Chưa có tài liệu gắn với chủ đề này.</p>
              )}
              {topic.materials.map((material) => (
                <div className="workspace-row" key={material.order_index}>
                  <div>
                    <strong>{material.title}</strong>
                    <p className="muted">
                      {material.document_code} · Bản {material.version} · Trang{' '}
                      {material.page_start}–{material.page_end}
                    </p>
                  </div>
                  <div className="workspace-actions">
                    <button
                      className="button button-secondary"
                      onClick={() => readMaterial(material)}
                    >
                      {teacher ? 'Xem trước PDF' : 'Đọc tài liệu'}
                    </button>
                    {teacher && (
                      <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => removeMaterial(material)}
                      >
                        Bỏ liên kết
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {teacher && (
                <>
                  <div className="workspace-actions" style={{ marginTop: 15 }}>
                    <button
                      className="button button-secondary"
                      onClick={() => {
                        setUploadTarget({ topicId: topic.id, start: 1, end: '' })
                        go('upload')
                      }}
                    >
                      Upload tài liệu mới
                    </button>
                  </div>
                  <details>
                    <summary>Gắn tài liệu đã công bố</summary>
                    <form className="learning-form" onSubmit={mapMaterial}>
                      <fieldset disabled={busy}>
                        <label>
                          Phiên bản PDF đã công bố
                          <select
                            required
                            value={mapping.version}
                            onChange={(e) => setMapping((v) => ({ ...v, version: e.target.value }))}
                          >
                            <option value="">Chọn PDF</option>
                            {sourceVersions.map((value) => (
                              <option key={value.id} value={value.id}>
                                {value.document.code} · Bản {value.version}
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="learning-form-grid">
                          <label>
                            Từ trang
                            <input
                              required
                              type="number"
                              min={1}
                              max={2000}
                              value={mapping.start}
                              onChange={(e) =>
                                setMapping((v) => ({ ...v, start: Number(e.target.value) }))
                              }
                            />
                          </label>
                          <label>
                            Đến trang
                            <input
                              required
                              type="number"
                              min={mapping.start}
                              max={2000}
                              value={mapping.end}
                              onChange={(e) =>
                                setMapping((v) => ({ ...v, end: Number(e.target.value) }))
                              }
                            />
                          </label>
                        </div>
                        <button className="button button-secondary">Gắn khoảng trang</button>
                      </fieldset>
                    </form>
                  </details>
                </>
              )}
              <h2>Quiz chủ đề</h2>
              <p>
                {topic.quiz
                  ? `${topic.quiz.question_count} câu hỏi · Ngưỡng đạt ${topic.quiz.pass_percent}%`
                  : 'Giảng viên chưa công bố quiz.'}
              </p>
              <div className="workspace-actions">
                {teacher ? (
                  <button className="button button-primary" onClick={() => go('quiz-editor')}>
                    Biên soạn quiz
                  </button>
                ) : (
                  topic.quiz && (
                    <button className="button button-primary" onClick={() => go('quiz')}>
                      Làm quiz
                    </button>
                  )
                )}
              </div>
            </div>
          </>
        )}
        {['topic', 'quiz', 'quiz-editor'].includes(route.view) && !topic && (
          <p role="status">
            {topicsLoading
              ? 'Đang tải chủ đề…'
              : 'Không tìm thấy chủ đề. Quay lại nội dung học phần để chọn lại.'}
          </p>
        )}
        {teacher && topic && editorVisited === topic.id && (
          <div hidden={route.view !== 'quiz-editor'}>
            {heading(
              'Biên soạn quiz: ' + topic.title,
              <button className="button button-secondary" onClick={() => go('topic')}>
                Về chủ đề
              </button>,
            )}
            <TeacherQuizEditor
              courseId={courseId}
              key={topic.id}
              topic={topic}
              documents={documents}
              session={session}
              onChanged={changed}
              onFailure={fail}
              onActionStart={() => setError('')}
              onDirtyChange={setQuizDirty}
              onBusyChange={setQuizBusy}
            />
          </div>
        )}
        {!teacher && topic && run && quizVisited === topic.id && (
          <div className="workspace-quiz-screen" hidden={route.view !== 'quiz'}>
            {heading(
              'Quiz: ' + topic.title,
              <button className="button button-secondary" onClick={() => go('topic')}>
                Về chủ đề
              </button>,
            )}
            <QuizPlayer
              key={topic.id}
              run={run}
              topicId={topic.id}
              quiz={topic.quiz}
              csrfToken={csrfToken}
              attempt={attempt}
              historyLoading={loading}
              history={history.filter(value => value.topic_id === topic.id)}
              onBack={() => go('topics')}
              onAttempt={updateAttempt}
              onFailure={fail}
              onCompleted={changed}
              onDirtyChange={setQuizDirty}
              onBusyChange={setQuizBusy}
            />
          </div>
        )}
        {route.view === 'pdf' && selectedVersion && (
          <>
            {route.topicId && topic && (
              <div className="reader-topic-context">
                <span>
                  Chủ đề {topic.code} · {topic.title}
                </span>
                {topic.quiz && !teacher && (
                  <button className="text-button" onClick={() => go('quiz')}>
                    Chuyển sang quiz
                  </button>
                )}
              </div>
            )}
            {fromCitation && (
              <button
                className="text-button return-to-chat"
                onClick={() => {
                  setChatOpen(true)
                  setChatVisited(true)
                }}
              >
                Trở lại hội thoại
              </button>
            )}
            <div className="workspace-reader">
              <Suspense fallback={<p role="status">Đang mở trình xem PDF…</p>}>
                <PdfViewer
                  key={`${teacher ? 'teacher' : run?.id}:${selectedVersion.id}`}
                  runId={run?.id}
                  versionId={selectedVersion.id}
                  title={`${selectedVersion.document.code} · ${selectedVersion.document.title} · Bản ${selectedVersion.version}`}
                  teacherPreview={teacher}
                  userId={session.user.id}
                  documentType={selectedVersion.document.document_type || 'lecture'}
                  readingSession={readingSessions.current.get(selectedVersion.id)}
                  suspended={narrow && chatOpen}
                  backLabel={
                    viewerReturn.current === 'quiz'
                      ? 'Về quiz'
                      : viewerReturn.current === 'topic'
                        ? 'Về chủ đề'
                        : viewerReturn.current === 'document'
                          ? 'Về tài liệu'
                          : viewerReturn.current === 'progress' || viewerReturn.current === 'roadmap'
                            ? viewerReturn.current === 'roadmap' ? 'Về lộ trình' : 'Về tiến độ'
                            : viewerReturn.current === 'topics'
                              ? 'Về nội dung học phần'
                              : 'Về thư viện'
                  }
                  initialPage={route.page || 1}
                  citationTarget={citationTarget?.versionId === selectedVersion.id ? citationTarget : undefined}
                  onCitationHandled={() => setCitationTarget(current => current === citationTarget ? undefined : current)}
                  onEvent={canWrite ? record : undefined}
                  onPosition={(page) => {
                    setChatReading(old => old?.document_version_id === selectedVersion.id && old.pdf_page === page
                      ? old : { document_version_id: selectedVersion.id, pdf_page: page })
                    if (page !== (route.page || 1))
                      replacePosition(
                        routeHash({ ...route, page, actor: teacher ? 'teacher' : 'student' }),
                      )
                  }}
                  onClose={() => go(viewerReturn.current)}
                />
              </Suspense>
            </div>
          </>
        )}
        {route.view === 'pdf' && !loading && !selectedVersion && (
          <p className="notice notice-error">
            Tài liệu chưa công bố, đã bị thu hồi hoặc không thuộc học phần này.
          </p>
        )}
        {!teacher && run && guidanceVisited && (
          <div hidden={route.view !== 'progress' && route.view !== 'roadmap'}>
            <GuidancePanel
              key={`guidance:${run.id}`}
              run={run}
              csrfToken={csrfToken}
              refresh={reload}
              activityRefresh={activityReload}
              topics={topics}
              view={route.view === 'roadmap' ? 'roadmap' : 'progress'}
              history={history}
              firstMaterial={firstPublished && {
                document_version_id: firstPublished.id, title: firstPublished.document.title, page_start: 1,
              }}
              onExpired={onExpired}
              onTopic={(id, expectedVersion) => { void openPathQuiz(id, expectedVersion) }}
              onRead={readMaterial}
              onAsk={(id, skill) => {
                void onNavigate({ ...route, view: skill ? 'pdf' : 'topic', topicId: id, ...(skill ? {versionId: skill.material.document_version_id, page: skill.material.page_start} : {}) }).then(changed => {
                  if (changed) { setSkillChat(skill ? { id: skill.id, version: skill.material.document_version_id, topic: id, prompt: {key: crypto.randomUUID(), text: `Giải thích giúp mình kiến thức về ${skill.title} trong tài liệu này.`} } : null); setChatVisited(true); setChatOpen(true) }
                })
              }}
              onLibrary={() => go('materials')}
              onSwitchRun={(target) => go('progress', {
                courseId: target.course_id, runId: target.id, topicId: '', versionId: '',
                page: 1, returnView: undefined,
              })}
            />
          </div>
        )}
        {teacher && route.view === 'upload' && (
          <>
            {heading(
              'Thêm tài liệu',
              <button className="button button-secondary" onClick={() => go('materials')}>
                Về danh sách
              </button>,
            )}
            <form className="learning-form workspace-form" onSubmit={uploadPdf}>
              <fieldset disabled={busy}>
                <label>
                  Mã tài liệu (ví dụ CH01)
                  <input
                    required
                    pattern="[A-Za-z0-9][A-Za-z0-9_-]*"
                    maxLength={64}
                    value={upload.code}
                    onChange={(e) => setUpload((v) => ({ ...v, code: e.target.value }))}
                  />
                </label>
                <label>
                  Tên tài liệu
                  <input
                    required
                    maxLength={200}
                    value={upload.title}
                    onChange={(e) => setUpload((v) => ({ ...v, title: e.target.value }))}
                  />
                </label>
                <label>
                  Tệp PDF · tối đa 100 MiB, 2.000 trang
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                  />
                </label>
                <DocumentSettings
                  value={upload}
                  onChange={(value) => setUpload((v) => ({ ...v, ...value }))}
                />
                <p className="muted">
                  Giới hạn100MiB (104857600byte), tối đa2000trang. Upload chỉ lưu và kiểm tra PDF;
                  chuẩn bị nguồn trợ giảng chạy riêng trong nền. Trang sử dụng số trang PDF từ1, có
                  thể khác số in trên sách.
                </p>
                {file && <p className="muted">Đã chọn: {file.name}</p>}
                <label>
                  Gắn vào chủ đề sau khi công bố
                  <select
                    value={uploadTarget.topicId}
                    onChange={(e) => setUploadTarget((v) => ({ ...v, topicId: e.target.value }))}
                  >
                    <option value="">Để gắn sau</option>
                    {topics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.code} · {t.title}
                      </option>
                    ))}
                  </select>
                </label>
                {uploadTarget.topicId && (
                  <div className="learning-form-grid">
                    <label>
                      Từ trang
                      <input
                        type="number"
                        min={1}
                        max={2000}
                        value={uploadTarget.start}
                        onChange={(e) =>
                          setUploadTarget((v) => ({ ...v, start: Number(e.target.value) }))
                        }
                      />
                    </label>
                    <label>
                      Đến trang · để trống dùng hết PDF
                      <input
                        type="number"
                        min={uploadTarget.start}
                        max={2000}
                        value={uploadTarget.end}
                        onChange={(e) => setUploadTarget((v) => ({ ...v, end: e.target.value }))}
                      />
                    </label>
                  </div>
                )}
                <button className="button button-primary" disabled={!file}>
                  {busy ? 'Đang upload…' : 'Lưu nháp và xem trước'}
                </button>
              </fieldset>
            </form>
          </>
        )}
        {teacher &&
          route.view === 'materials' &&
          heading(
            'Tài liệu',
            <button
              className="button button-primary"
              onClick={() => {
                setUploadTarget({ topicId: '', start: 1, end: '' })
                go('upload')
              }}
            >
              Thêm tài liệu
            </button>,
          )}
        {teacher &&
          (route.view === 'materials' || route.view === 'document') &&
          !loading &&
          !documents.length && (
            <p className="workspace-empty">
              Chưa có PDF. Thêm tài liệu để chuẩn bị nội dung học phần.
            </p>
          )}
        {teacher &&
          versions.map((version) => {
            const detail = route.view === 'document' && route.versionId === version.id
            const latest = version.document.versions[0]?.id === version.id
            return (
              <article
                key={version.id}
                hidden={!detail && !(route.view === 'materials' && latest)}
                className={detail ? 'workspace-document-detail' : 'document-card'}
              >
                <div className="section-heading">
                  <div>
                    <h3>{version.document.title}</h3>
                    <span className="rag-badge">
                      {documentTypeLabels[version.document.document_type || 'lecture']}
                    </span>
                    <p className="muted">
                      {version.document.code} · Bản {version.version} · {version.page_count} trang ·{' '}
                      {version.document.status === 'published'
                        ? 'Đã công bố'
                        : version.document.status === 'draft'
                          ? 'Bản nháp'
                          : 'Đã lưu trữ'}
                    </p>
                  </div>
                  {detail && (
                    <button className="button button-secondary" onClick={() => go('materials')}>
                      Về danh sách
                    </button>
                  )}
                </div>
                {detail && (
                  <>
                    <label>
                      Phiên bản PDF
                      <select
                        className="document-version-picker"
                        value={version.id}
                        onChange={(e) => go('document', { versionId: e.target.value })}
                      >
                        {version.document.versions.map((v) => (
                          <option key={v.id} value={v.id}>
                            Bản {v.version} · {v.page_count} trang
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="workspace-actions">
                      <button
                        className="button button-secondary"
                        onClick={() => readPdf(version.id)}
                      >
                        Xem PDF
                      </button>
                      <button
                        className="button button-secondary"
                        disabled={busy}
                        onClick={() => void setDocumentStatus(version.document, version.id)}
                      >
                        {' '}
                        {version.document.status === 'published'
                          ? 'Lưu trữ PDF'
                          : 'Chỉ công bố PDF'}
                      </button>
                    </div>
                    <details>
                      <summary>Thêm phiên bản PDF</summary>
                      <label>
                        Tệp PDF mới
                        <input
                          type="file"
                          accept="application/pdf,.pdf"
                          disabled={busy}
                          onChange={(e) => {
                            void addVersion(version.document, e.target.files?.[0])
                            e.target.value = ''
                          }}
                        />
                      </label>
                    </details>
                    {pendingLink?.versionId === version.id && (
                      <p className="notice">
                        Sau khi công bố và dùng cho trợ giảng, tài liệu sẽ được gắn vào chủ đề đã
                        chọn, trang {pendingLink.start}–{pendingLink.end}.
                      </p>
                    )}
                  </>
                )}
                <DocumentActions
                  document={version.document}
                  csrfToken={csrfToken}
                  onFailure={fail}
                  onSaved={(updated, replaced) => {
                    setDocuments((all) =>
                      all.map((item) => (item.id === updated.id ? updated : item)),
                    )
                    setError('')
                    setMessage(
                      replaced
                        ? 'Đã thay PDF và xóa file cũ. Kiểm tra, gắn vào chủ đề và công bố lại tài liệu.'
                        : 'Đã cập nhật thông tin tài liệu.',
                    )
                    if (replaced) {
                      setPendingLink((old) =>
                        version.document.versions.some((v) => v.id === old?.versionId) ? null : old,
                      )
                      go('document', { versionId: updated.versions[0]?.id })
                    }
                    changed()
                  }}
                  onDeleted={() => {
                    setDocuments((all) => all.filter((item) => item.id !== version.document.id))
                    setPendingLink((old) =>
                      version.document.versions.some((v) => v.id === old?.versionId) ? null : old,
                    )
                    setError('')
                    setMessage('Đã xóa vĩnh viễn tài liệu và các file PDF.')
                    changed()
                    go('materials', { versionId: undefined })
                  }}
                />
                <RagDocumentPanel
                  versionId={version.id}
                  documentStatus={version.document.status}
                  csrfToken={csrfToken}
                  topics={topics}
                  pageCount={version.page_count}
                  onExpired={onExpired}
                  compact={!detail}
                  onReview={() => go('document', { versionId: version.id })}
                  onPublished={() => void afterPublished(version.id)}
                />
              </article>
            )
          })}
        {!teacher && route.view === 'materials' && (
          <section>
            {heading('Giáo trình')}
            {!documents.length && <p className="muted">Chưa có tài liệu được công bố.</p>}
            {(['textbook', 'supplement', 'lecture'] as const).map((kind) => (
              documents.some((d) => (d.document_type || 'lecture') === kind) && (
                <section key={kind} className="course-library-group">
                  <h3>{documentTypeLabels[kind]}</h3>
                  {documents.filter((d) => (d.document_type || 'lecture') === kind).map((d) => (
                      <article className="document-card" key={d.id}>
                        <h4>{d.title}</h4>
                        {d.versions.map((v) => (
                          <div className="workspace-actions" key={v.id}>
                            <span>
                              {v.page_count} trang{d.versions.length > 1 && ` · Bản ${v.version}`}
                            </span>
                            <button className="text-button" onClick={() => readPdf(v.id)}>
                              <span aria-hidden="true">Đọc</span>
                              <span className="sr-only">Đọc {d.title} · bản {v.version}</span>
                            </button>
                          </div>
                        ))}
                      </article>
                  ))}
                </section>
              )
            ))}
          </section>
        )}
        {!teacher && run && route.view === 'results' && (
          <section className="learning-history">
            {heading('Kết quả và lịch sử bài làm')}
            {!history.length ? (
              <p className="muted">Chưa có bài làm.</p>
            ) : (
              history.map((value) => (
                <div className="history-row" key={value.id}>
                  <span>
                    {topics.find((t) => t.id === value.topic_id)?.code} ·{' '}
                    {value.status === 'completed'
                      ? `${value.score_percent?.toFixed(1)}% · ${value.passed_for_attempt_version ? 'Đạt' : 'Chưa đạt'}`
                      : 'Đang làm'}
                    <small>{new Date(value.started_at).toLocaleString('vi-VN')}</small>
                  </span>
                  <button className="text-button" onClick={() => void resume(value)}>
                    {value.status === 'completed' ? 'Xem kết quả' : 'Làm tiếp'}
                  </button>
                </div>
              ))
            )}
            <details>
              <summary>Log học tập của tôi ({eventCount} sự kiện)</summary>
              <p className="muted">
                Log ghi trang đã hiển thị; không suy ra thời gian đọc hoặc mức độ hiểu bài.
              </p>
              {events.map((value) => (
                <p key={value.id}>
                  {value.type === 'page_view' ? `Xem trang ${value.pdf_page}` : 'Mở tài liệu'} ·{' '}
                  {new Date(value.occurred_at).toLocaleString('vi-VN')}
                </p>
              ))}
            </details>
          </section>
        )}
        {teacher && route.view === 'report' && (
          <section className="learning-report">
            {heading(run ? 'Kết quả lớp · ' + run.code : 'Kết quả lớp học')}
            {!run ? (
              <p className="muted">Chọn lớp để xem kết quả.</p>
            ) : !report.length && !loading ? (
              <p className="muted">Chưa có sinh viên hoặc kết quả trong lớp.</p>
            ) : (
              report.map((value) => (
                <article className="student-report" key={value.enrollment_id}>
                  <strong>{value.display_name}</strong>
                  <p>
                    {value.student_email} ·{' '}
                    {value.enrollment_status === 'active' ? 'Đang đăng ký' : 'Ngừng đăng ký'}
                  </p>
                  <p>
                    {value.page_views} lượt xem trang · {value.attempt_count} bài làm
                  </p>
                  <p>
                    Lộ trình {value.learning_path.revision} · {value.learning_path.steps.length}{' '}
                    bước học/ôn
                  </p>
                  <div className="path-states">
                    {value.learning_path.topic_states.map((item) => (
                      <span className={`path-state path-${item.state}`} key={item.topic_id}>
                        {item.topic_code}: {stateLabels[item.state]}
                        {item.score_percent !== null && ` ${item.score_percent.toFixed(1)}%`}
                      </span>
                    ))}
                  </div>
                  {value.latest_results.map((result) => (
                    <p key={result.id}>
                      {topics.find((t) => t.id === result.topic_id)?.code} ·{' '}
                      {result.score_percent?.toFixed(1)}% ·{' '}
                      {result.passed_for_attempt_version ? 'Đạt bản đã làm' : 'Chưa đạt'}
                      {!result.counts_for_current_mastery && ' · Có quiz mới'}
                    </p>
                  ))}
                </article>
              ))
            )}
          </section>
        )}
      </div>
      {!teacher && run && chatVisited && (
        <aside
          className="workspace-chat-container"
          hidden={!chatOpen}
          aria-label="Trợ giảng học phần"
        >
          <div className="section-heading">
            <span>Trợ giảng AI</span>
            <button className="text-button" onClick={closeChat}>
              Đóng trợ giảng
            </button>
          </div>
          <ChatPanel
            key={`chat:${run.id}`}
            run={run}
            csrfToken={csrfToken}
            onExpired={onExpired}
            topicId={chatTopic?.id}
            topicTitle={chatTopic?.title}
            active={chatOpen}
            initialPrompt={skillChat?.prompt}
            reading={route.view === 'pdf' && selectedVersion && chatReading?.document_version_id === selectedVersion.id ? {...chatReading, skill_id: skillChat?.version === selectedVersion.id && skillChat.topic === route.topicId ? skillChat.id : undefined} : undefined}
            readingTitle={route.view === 'pdf' && selectedVersion ? selectedVersion.document.title : undefined}
            onRead={(citation) => readPdf(citation.document_version_id, citation.pdf_page, true)}
          />
        </aside>
      )}
    </section>
  )
}
