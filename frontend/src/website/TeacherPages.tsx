import './teacherDesk.css'
import { StudyStatus } from '../ui/StudyStatus'
import { useEffect, useState } from 'react'
import { PageHeader, Icon } from '../ui/AcademicUI'
import type { FormEvent } from 'react'
import { errorMessage, request } from '../api'
import type { Session } from '../api'
import { MetadataContent } from './CatalogPages'
import {
  Empty,
  formatDate,
  Link,
  Notice,
  pageNumber,
  pageUrl,
  Pagination,
  State,
  useFormGuard,
  useResource,
} from './ui'
import { navigate } from './navigation'
import type {
  AdmissionSettings,
  Category,
  JoinRequest,
  Metadata,
  Page,
  Publication,
  TeachingOverview,
} from './types'
import { levels, modeLabels, requestLabels } from './types'

function TeachingQueue({data}:{data:TeachingOverview}) {
  const tasks=data.teaching_tasks ?? []
  const work=tasks.filter(t=>t.kind!=='ready')
  const ready=tasks.filter(t=>t.kind==='ready')
  const pending=data.runs.filter(r=>r.pending_requests>0)
  const count=work.length+data.pending_requests
  function row(task:typeof tasks[number]) {
    const course=data.courses.find(c=>c.id===task.course_id)
    const draft=task.kind==='draft'
    const url='/teaching/workspace/'+task.course_id+(draft?'?view=quiz-editor&topic='+task.topic_id:'?view=document&document='+task.document_id)
    return <details className="study-row" key={url+':'+task.version}>
      <summary><span><b>{draft?'Quiz · ':''}{task.title}</b><small>{course?.title} · Bản {task.version} · {draft?'Chưa công bố bản này':'PDF đã công bố'}</small></span>
        <StudyStatus state={task.kind}/></summary>
      <div className="study-body"><p>{draft?'Chọn đúng phiên bản để kiểm tra câu hỏi và ngưỡng đạt.':task.kind==='failed'?'Sinh viên vẫn đọc được PDF. Trợ giảng chưa dùng được nguồn này.':task.kind==='needs_review'?'Kiểm tra những trang chưa trích được nội dung.':'Nguồn đã được chuẩn bị cho trợ giảng.'}</p>
        <Link to={url}>{draft?'Rà soát quiz':'Xem nguồn tài liệu'} →</Link></div>
    </details>
  }
  const drafts = work.filter(t=>t.kind==='draft')
  const sources = work.filter(t=>t.kind!=='draft')
  const groups = [
    { title: 'Yêu cầu tham gia', total: data.pending_requests, rows: pending.map(r=>
      <Link className="desk-request" key={r.id} to={'/teaching/runs/'+r.id+'/admissions'}>
        <span>{data.courses.find(c=>c.id===r.course_id)?.title}<small>{r.code}</small></span>
        <StudyStatus state="pending">{r.pending_requests} chờ duyệt</StudyStatus>
      </Link>) },
    { title: 'Quiz nháp', total: drafts.length, rows: drafts.map(row) },
    { title: 'Nguồn AI cần kiểm tra', total: sources.length, rows: sources.map(row) },
    { title: 'Nguồn AI sẵn sàng', total: ready.length, rows: ready.map(row) },
  ]
  const [selected, select] = useState<number | null>(null)
  const active = selected ?? Math.max(0, groups.findIndex(g=>g.total>0))
  const [expanded, expand] = useState(false)
  const rows = groups[active].rows
  return <section className="desk-inbox">
    <h2>{count ? count+' việc cần xử lý':'Không có việc đang chờ'}</h2>
    <div className="desk-tabs">
      {groups.map((group,i)=><button key={group.title} aria-pressed={active===i}
        onClick={()=>{select(i);expand(false)}}>{group.title} <b>{group.total}</b></button>)}
    </div>
    <div key={active}>
      {rows.length ? rows.slice(0,expanded ? rows.length : 4) : <p>Chưa có mục nào trong nhóm này.</p>}
      {rows.length>4 && <button className="text-button" onClick={()=>expand(!expanded)}>
        {expanded ? 'Thu gọn' : 'Xem thêm '+(rows.length-4)+' mục'}
      </button>}
    </div>
  </section>
}

export function TeacherOverview({
  section = 'overview',
}: {
  section?: 'overview' | 'courses' | 'classes' | 'requests'
}) {
  const resource = useResource<TeachingOverview>('/teaching/overview'),
    data = resource.data
  const titles = {
    overview: 'Tổng quan giảng dạy',
    courses: 'Học phần quản lý',
    classes: 'Lớp học',
    requests: 'Yêu cầu cần duyệt',
  }
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const overview = section === 'overview'
  const courses = section === 'courses'
  const requests = section === 'requests'
  const match = (text:string) => text.toLowerCase().includes(search.trim().toLowerCase())
  const available = data?.courses.filter(c=>match(c.code+' '+c.title) &&
    (!filter || c.publication_status===filter)) ?? []
  const runs = data?.runs.filter(r=>(!requests || r.pending_requests>0) &&
    (!filter || r.status===filter) && match(r.code+' '+data.courses.find(c=>c.id===r.course_id)?.title)) ?? []
  return (
    <div className="teaching-desk">
      <PageHeader title={titles[section]} eyebrow="KHÔNG GIAN GIẢNG DẠY"
        actions={overview || courses ?
          <Link className="button button-primary" to="/teaching/new-course">Tạo học phần</Link> :
          <Link className="button button-secondary" to={requests?'/teaching/classes':'/teaching/requests'}>
            {requests?'Tất cả lớp học':'Yêu cầu tham gia'}
          </Link>}/>
      <State {...resource}>
        {data && <>
          {overview ? <>
            <div className="desk-metrics">
              <Link to="/teaching/courses"><Icon name="book"/><span>Học phần quản lý</span><b>{data.courses.length}</b></Link>
              <Link to="/teaching/classes"><Icon name="users"/><span>Lớp đang mở</span><b>{data.runs.filter(r=>r.status==='active').length}</b></Link>
              <Link to="/teaching/requests"><Icon name="quiz"/><span>Chờ duyệt</span><b>{data.pending_requests}</b></Link>
            </div>
            <TeachingQueue data={data}/>
          </> : <div className="desk-tools">
            <input type="search" placeholder={courses?'Tên hoặc mã học phần':'Mã lớp hoặc tên học phần'}
              aria-label={courses?'Tìm học phần':'Tìm lớp học'} value={search} onChange={e=>setSearch(e.target.value)}/>
            <select aria-label="Lọc trạng thái" value={filter} onChange={e=>setFilter(e.target.value)}>
              <option value="">Tất cả trạng thái</option>
              {courses ? <><option value="published">Có trong danh mục</option><option value="hidden">Đang ẩn</option></> :
                <><option value="active">Đang mở</option><option value="draft">Bản nháp</option><option value="closed">Đã đóng</option></>}
            </select>
            <strong role="status">{courses? available.length+' học phần':runs.length+' lớp'}</strong>
          </div>}
          <div className={overview?'desk-columns':''}>
            {(overview||courses) && <section>
              {overview && <h2>Học phần của bạn <Link to="/teaching/courses">Xem tất cả →</Link></h2>}
              <div className="desk-courses">
                {available.slice(0,overview?3:undefined).map(c=>{
                  const classes=data.runs.filter(r=>r.course_id===c.id)
                  const published=c.publication_status==='published'
                  return <article key={c.id}>
                    <div className="desk-line"><small>{c.code}</small><span className={published?'desk-live':'desk-hidden'}>{published?'Đã công bố':'Đang ẩn'}</span></div>
                    <h3>{c.title}</h3>
                    <p>{classes.length} lớp · {classes.filter(r=>r.status==='active').length} đang mở</p>
                    <div className="desk-actions">
                      <Link className="button button-primary" to={'/teaching/workspace/'+c.id+'?view=topics'}>Quản lý nội dung</Link>
                      <Link to={'/teaching/courses/'+c.id+'/overview'}>Giới thiệu công khai</Link>
                    </div>
                  </article>
                })}
              </div>
              {!available.length && <Empty title={data.courses.length?'Không có học phần phù hợp':'Chưa có học phần'}/>}
            </section>}
            {!courses && <section>
              {overview && <h2>Lớp học <Link to="/teaching/classes">Xem tất cả →</Link></h2>}
              <div className="desk-runs">
                {runs.slice(0,overview?3:undefined).map(r=><article key={r.id}>
                  <div><small>{r.code}</small><h3>{data.courses.find(c=>c.id===r.course_id)?.title}</h3></div>
                  <div className="desk-badges">
                    <StudyStatus state={r.status}>{r.status==='active'?'Đang mở':r.status==='closed'?'Đã đóng':'Bản nháp'}</StudyStatus>
                    {!!r.pending_requests && <StudyStatus state="pending">{r.pending_requests} chờ duyệt</StudyStatus>}
                  </div>
                  <div className="desk-actions">
                    <Link className="button button-secondary" to={'/teaching/workspace/'+r.course_id+'?view=classes&class='+r.id}>Quản lý lớp</Link>
                    <Link to={'/teaching/runs/'+r.id+'/admissions'}>Tuyển sinh và duyệt yêu cầu</Link>
                  </div>
                </article>)}
              </div>
              {!runs.length && <Empty title={filter||search?'Không có lớp phù hợp':requests?'Không có yêu cầu chờ duyệt':'Chưa có lớp học'}/>}
            </section>}
          </div>
        </>}
      </State>
    </div>
  )
}

export function PublicationPage({ courseId, session }: { courseId: string; session: Session }) {
  const [reload, setReload] = useState(0),
    [form, setForm] = useState<Metadata | null>(null),
    [saved, setSaved] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [preview, setPreview] = useState(false),
    [reviewed, setReviewed] = useState(false)
  const resource = useResource<Publication>(`/teaching/courses/${courseId}/publication`, reload),
    categories = useResource<Category[]>('/teaching/categories')
  useEffect(() => {
    if (resource.data) {
      setForm(resource.data.draft)
      setSaved(JSON.stringify(resource.data.draft))
      setReviewed(false)
    }
  }, [resource.data])
  const dirty = !!form && JSON.stringify(form) !== saved,
    guard = useFormGuard(dirty, busy)
  async function save(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const value = await request<Publication>(`/teaching/courses/${courseId}/publication`, {
        method: 'PATCH',
        csrfToken: session.csrf_token,
        body: {
          ...form,
          ...Object.fromEntries(
            ['objectives', 'prerequisites', 'outline', 'material_titles'].map((key) => [
              key,
              form[key as 'objectives'].map((line) => line.trim()).filter(Boolean),
            ]),
          ),
        },
      })
      setForm(value.draft)
      setSaved(JSON.stringify(value.draft))
      setMessage('Đã lưu bản nháp giới thiệu. Thông tin công khai chưa thay đổi.')
      setReviewed(false)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  async function publish(action: 'publish' | 'hide') {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await request(`/teaching/courses/${courseId}/${action}`, {
        method: 'POST',
        csrfToken: session.csrf_token,
      })
      setReload((v) => v + 1)
      setMessage(
        action === 'publish'
          ? 'Đã công bố thông tin giới thiệu trong danh mục.'
          : 'Đã ẩn khỏi danh mục. Quyền học và kết quả của sinh viên vẫn được giữ.',
      )
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <p>
        <Link to="/teaching/courses">Học phần quản lý</Link> / Giới thiệu công khai
      </p>
      <h1>Giới thiệu học phần</h1>
      <p>Chỉ metadata bên dưới được công bố. Tài liệu PDF, quiz, đáp án và kết quả vẫn riêng tư.</p>
      <State {...resource}>
        {form && resource.data && (
          <>
            <div className="site-actions">
              <span className="site-badge">
                {resource.data.status === 'published' ? 'Đang công bố' : 'Đang ẩn'}
              </span>
              <Link to={`/teaching/workspace/${courseId}?view=topics`}>
                Quản lý nội dung học tập
              </Link>
              {resource.data.status === 'published' && (
                <Link to={'/courses/' + resource.data.slug}>Xem trang công khai</Link>
              )}
            </div>
            {error && <Notice>{error}</Notice>}
            {guard && <Notice>{guard}</Notice>}
            {message && <Notice kind="success">{message}</Notice>}
            <section className="site-panel">
              <form className="site-form" onSubmit={save}>
                <fieldset disabled={busy}>
                  <label>
                    Tên giới thiệu học phần
                    <input
                      required
                      maxLength={200}
                      value={form.title}
                      onChange={(e) => setForm({ ...form, title: e.target.value })}
                    />
                  </label>
                  <label>
                    Tóm tắt
                    <textarea
                      aria-label="Tóm tắt"
                      maxLength={400}
                      value={form.summary}
                      onChange={(e) => setForm({ ...form, summary: e.target.value })}
                    />
                  </label>
                  <label>
                    Giới thiệu chi tiết
                    <textarea
                      aria-label="Giới thiệu chi tiết"
                      maxLength={12000}
                      value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                    />
                  </label>
                  <div className="site-form-grid">
                    <label>
                      Lĩnh vực
                      <select
                        aria-label="Lĩnh vực"
                        value={form.category_code || ''}
                        onChange={(e) =>
                          setForm({ ...form, category_code: e.target.value || null })
                        }
                      >
                        <option value="">Chọn lĩnh vực</option>
                        {categories.data?.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Trình độ
                      <select
                        aria-label="Trình độ"
                        value={form.level}
                        onChange={(e) =>
                          setForm({ ...form, level: e.target.value as Metadata['level'] })
                        }
                      >
                        {Object.entries(levels).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {(
                    [
                      ['objectives', 'Mục tiêu học tập'],
                      ['prerequisites', 'Kiến thức đầu vào'],
                      ['outline', 'Đề cương'],
                      ['material_titles', 'Tên tài liệu được giới thiệu'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key}>
                      {label} · mỗi dòng một mục
                      <textarea
                        aria-label={`${label} · mỗi dòng một mục`}
                        value={form[key].join('\n')}
                        onChange={(e) => setForm({ ...form, [key]: e.target.value.split('\n') })}
                      />
                    </label>
                  ))}
                  <p className="site-muted">
                    Không nhập đáp án quiz, nội dung PDF riêng tư hoặc thông tin cá nhân vào phần
                    giới thiệu.
                  </p>
                  <div className="site-actions">
                    <button className="button button-primary">
                      {busy ? 'Đang lưu…' : 'Lưu bản nháp giới thiệu'}
                    </button>
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => {
                        setForm(JSON.parse(saved))
                        setError('')
                        setMessage('')
                      }}
                    >
                      Hủy chỉnh sửa
                    </button>
                    <button
                      className="button button-secondary"
                      type="button"
                      aria-expanded={preview}
                      onClick={() => setPreview((v) => !v)}
                    >
                      Xem trước giới thiệu
                    </button>
                  </div>
                </fieldset>
              </form>
            </section>
            {preview && (
              <section className="site-preview" aria-label="Bản xem trước giới thiệu">
                <span className="eyebrow">XEM TRƯỚC · CHƯA TỰ CÔNG BỐ</span>
                <h2>{form.title}</h2>
                <p>{form.summary}</p>
                <MetadataContent
                  metadata={{
                    ...form,
                    objectives: form.objectives.filter(Boolean),
                    prerequisites: form.prerequisites.filter(Boolean),
                    outline: form.outline.filter(Boolean),
                    material_titles: form.material_titles.filter(Boolean),
                  }}
                />
              </section>
            )}
            <section className="site-panel">
              <h2>Công bố trong danh mục</h2>
              <p>
                Lưu nháp, xem trước và kiểm tra tóm tắt, giới thiệu, lĩnh vực trước khi công bố.
              </p>
              <label className="site-checkbox">
                <input
                  type="checkbox"
                  checked={reviewed}
                  disabled={busy || dirty}
                  onChange={(e) => setReviewed(e.target.checked)}
                />
                Tôi đã xem trước và kiểm tra thông tin sẽ công khai.
              </label>
              <div className="site-actions">
                <button
                  className="button button-primary"
                  disabled={busy || dirty || !reviewed}
                  onClick={() => void publish('publish')}
                >
                  Công bố giới thiệu
                </button>
                {resource.data.status === 'published' && (
                  <button
                    className="button button-secondary"
                    disabled={busy || dirty}
                    onClick={() => void publish('hide')}
                  >
                    Ẩn khỏi danh mục
                  </button>
                )}
              </div>
              {dirty && (
                <p className="site-muted">Có thay đổi chưa lưu. Lưu bản nháp trước khi công bố.</p>
              )}
            </section>
          </>
        )}
      </State>
    </>
  )
}
function localDate(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export function AdmissionsPage({
  runId,
  session,
  search,
}: {
  runId: string
  session: Session
  search: string
}) {
  const [reload, setReload] = useState(0),
    [form, setForm] = useState({
      enrollment_mode: 'invite_only',
      listed: false,
      opens_at: '',
      closes_at: '',
      capacity: '',
    }),
    [saved, setSaved] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [reasons, setReasons] = useState<Record<string, string>>({})
  const params = new URLSearchParams(search),
    status = params.get('status') || 'pending',
    page = pageNumber(params)
  const resource = useResource<AdmissionSettings>(`/teaching/runs/${runId}/admissions`, reload),
    requests = useResource<Page<JoinRequest>>(
      `/teaching/runs/${runId}/requests?` +
        new URLSearchParams({ status, limit: '12', offset: String((page - 1) * 12) }),
      reload,
    )
  useEffect(() => {
    if (resource.data) {
      const row = resource.data,
        value = {
          enrollment_mode: row.enrollment_mode,
          listed: row.listed,
          opens_at: localDate(row.opens_at),
          closes_at: localDate(row.closes_at),
          capacity: row.capacity?.toString() || '',
        }
      setForm(value)
      setSaved(JSON.stringify(value))
    }
  }, [resource.data])
  const dirty = !!saved && JSON.stringify(form) !== saved,
    guard = useFormGuard(dirty || Object.values(reasons).some(Boolean), busy)
  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await request(`/teaching/runs/${runId}/admissions`, {
        method: 'PATCH',
        csrfToken: session.csrf_token,
        body: {
          enrollment_mode: form.enrollment_mode,
          listed: form.listed,
          opens_at: form.opens_at ? new Date(form.opens_at).toISOString() : null,
          closes_at: form.closes_at ? new Date(form.closes_at).toISOString() : null,
          capacity: form.capacity ? Number(form.capacity) : null,
          expected_revision: resource.data!.admissions_revision,
        },
      })
      setReload((v) => v + 1)
      setMessage('Đã lưu cấu hình tuyển sinh.')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  async function decide(row: JoinRequest, action: 'approve' | 'reject') {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await request(`/teaching/requests/${row.id}/decision`, {
        method: 'POST',
        csrfToken: session.csrf_token,
        body: { action, reason: reasons[row.id] || '' },
      })
      setReasons((all) => ({ ...all, [row.id]: '' }))
      setReload((v) => v + 1)
      setMessage(action === 'approve' ? 'Đã duyệt sinh viên vào lớp.' : 'Đã từ chối yêu cầu.')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <h1>Tuyển sinh và yêu cầu tham gia</h1>
      <State {...resource}>
        {resource.data && (
          <>
            <p>
              {resource.data.course_title} · Lớp {resource.data.code}
            </p>
            <div className="site-actions">
              <Link
                to={`/teaching/workspace/${resource.data.course_id}?view=classes&class=${runId}`}
              >
                Quản lý lớp và thêm sinh viên bằng email
              </Link>
            </div>
            {error && <Notice>{error}</Notice>}
            {guard && <Notice>{guard}</Notice>}
            {message && <Notice kind="success">{message}</Notice>}
            <Notice kind="info">
              Yêu cầu chờ duyệt không giữ chỗ. Hệ thống kiểm tra cửa sổ nhận đăng ký và chỗ trống
              tại thời điểm tham gia hoặc duyệt.
            </Notice>
            <section className="site-panel">
              <h2>Chính sách tham gia lớp</h2>
              <p>
                {resource.data.active_students} sinh viên đang được kích hoạt ·{' '}
                {resource.data.status === 'active'
                  ? 'Lớp đang mở'
                  : resource.data.status === 'closed'
                    ? 'Lớp đã đóng'
                    : 'Lớp nháp'}
              </p>
              <form className="site-form" onSubmit={save}>
                <fieldset disabled={busy || resource.data.data_origin === 'synthetic'}>
                  <label>
                    Hình thức tham gia
                    <select
                      aria-label="Hình thức tham gia"
                      value={form.enrollment_mode}
                      onChange={(e) => setForm({ ...form, enrollment_mode: e.target.value })}
                    >
                      {Object.entries(modeLabels).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="site-checkbox">
                    <input
                      type="checkbox"
                      checked={form.listed}
                      onChange={(e) => setForm({ ...form, listed: e.target.checked })}
                    />
                    Giới thiệu lớp trên trang học phần đã công bố
                  </label>
                  <p className="site-muted">
                    Giờ nhập theo thiết bị: {Intl.DateTimeFormat().resolvedOptions().timeZone}. Lớp
                    dùng múi giờ {resource.data.timezone}; ngày bắt đầu học độc lập với tuyển sinh.
                  </p>
                  <div className="site-form-grid">
                    <label>
                      Mở nhận đăng ký
                      <input
                        type="datetime-local"
                        value={form.opens_at}
                        onChange={(e) => setForm({ ...form, opens_at: e.target.value })}
                      />
                    </label>
                    <label>
                      Đóng nhận đăng ký
                      <input
                        type="datetime-local"
                        min={form.opens_at || undefined}
                        value={form.closes_at}
                        onChange={(e) => setForm({ ...form, closes_at: e.target.value })}
                      />
                    </label>
                  </div>
                  <label>
                    Giới hạn chỗ · để trống nếu không giới hạn
                    <input
                      type="number"
                      min={Math.max(1, resource.data.active_students)}
                      max={100000}
                      step={1}
                      value={form.capacity}
                      onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                    />
                  </label>
                  <div className="site-actions">
                    <button className="button button-primary">Lưu cấu hình tuyển sinh</button>
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => {
                        setForm(JSON.parse(saved))
                        setError('')
                      }}
                    >
                      Hủy chỉnh sửa
                    </button>
                  </div>
                </fieldset>
              </form>
            </section>
            <div className="section-heading">
              <h2>Yêu cầu tham gia</h2>
              <label>
                Lọc yêu cầu
                <select
                  aria-label="Lọc yêu cầu"
                  value={status}
                  onChange={(e) =>
                    void navigate(
                      pageUrl(`/teaching/runs/${runId}/admissions`, params, {
                        status: e.target.value,
                        page: 1,
                      }),
                    )
                  }
                >
                  <option value="all">Tất cả trạng thái</option>
                  {Object.entries(requestLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <State {...requests}>
              {requests.data?.items.length ? (
                requests.data.items.map((row) => (
                  <article className="site-panel" key={row.id}>
                    <div className="section-heading">
                      <h3>{row.student_name}</h3>
                      <span className="site-badge">{requestLabels[row.status]}</span>
                    </div>
                    <p>
                      {row.student_email} · Gửi{' '}
                      {formatDate(row.requested_at, resource.data!.timezone)}
                    </p>
                    {row.status === 'pending' ? (
                      <>
                        <label>
                          Lý do phản hồi cho {row.student_name}
                          <textarea
                            aria-label={`Lý do phản hồi cho ${row.student_name}`}
                            maxLength={1000}
                            disabled={busy}
                            value={reasons[row.id] || ''}
                            onChange={(e) =>
                              setReasons((all) => ({ ...all, [row.id]: e.target.value }))
                            }
                          />
                        </label>
                        <div className="site-actions">
                          <button
                            className="button button-primary"
                            disabled={busy || dirty}
                            onClick={() => void decide(row, 'approve')}
                          >
                            Duyệt vào lớp
                          </button>
                          <button
                            className="button button-secondary"
                            disabled={busy || dirty}
                            onClick={() => void decide(row, 'reject')}
                          >
                            Từ chối yêu cầu
                          </button>
                        </div>
                      </>
                    ) : (
                      <p>Phản hồi: {row.reason || 'Không có nội dung phản hồi.'}</p>
                    )}
                  </article>
                ))
              ) : (
                <Empty title="Không có yêu cầu phù hợp" />
              )}
              {requests.data && (
                <Pagination
                  page={page}
                  total={requests.data.total}
                  limit={12}
                  onPage={(p) =>
                    void navigate(
                      pageUrl(`/teaching/runs/${runId}/admissions`, params, { page: p }),
                    )
                  }
                />
              )}
            </State>
          </>
        )}
      </State>
    </>
  )
}
