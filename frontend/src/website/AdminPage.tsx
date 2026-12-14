import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { request, errorMessage, type Session } from '../api'
import { Icon } from '../ui/AcademicUI'
import { Link } from './ui'
import { navigate } from './navigation'
import './admin.css'

const pages: Record<string, string[]> = {
  overview: ['Tổng quan', 'home', 'Hệ thống'],
  users: ['Người dùng', 'user', 'Quản lý', 'Tài khoản', 'Vai trò', 'Trạng thái'],
  courses: ['Học phần', 'book', 'Quản lý', 'Học phần', 'Giảng viên', 'Công bố'],
  classes: ['Lớp học', 'users', 'Quản lý', 'Lớp học', 'Sinh viên', 'Trạng thái'],
  categories: ['Danh mục', 'path', 'Quản lý'],
  rag: ['Tài liệu & RAG', 'file', 'Trí tuệ nhân tạo', 'Tài liệu', 'Dung lượng', 'Nguồn trợ giảng'],
  forecast: ['Mô hình dự báo', 'chart', 'Trí tuệ nhân tạo', 'Học phần', 'Đã dự báo', 'Vượt ngưỡng'],
  audit: ['Nhật ký quản trị', 'clock', 'Kiểm soát', 'Thao tác', 'Người thực hiện', 'Thời điểm'],
}
type Row = {
  id: string
  display_name: string
  email: string
  role: string
  is_active: boolean
  created_at: string
  last_login: string
  owned: number
  enrolled: number
  title: string
  code: string
  teacher_id: string
  status: string
  restorable: boolean
  topics: number
  classes: number
  documents: number
  quizzes: number
  course_run_start_date: string
  data_origin: string
  capacity: number
  students: number
  name: string
  order_index: number
  is_visible: boolean
  courses: number
  course: string
  version: number
  page_count: number
  byte_size: number
  error_code: string
  embedded_chunks: number
  published: boolean
  missing: boolean
  total: number
  scored: number
  high: number
  low: number
  insufficient: number
  updated: string
  action: string
  target: string
  reason: string
}
type Data = {
  items: Row[]
  teacher_count: number
  chat_count: number
  teachers: Row[]
  activity: { day: string; count: number }[]
  risk: Row[]
  students: number
  courses: number
  classes: number
  files: number
  storage: number
  inactive: number
  empty_courses: number
  quizzes: number
  chat: { status: string; count: number }[]
  provider: string
  model: string
  configured: boolean
  embedding: boolean
  worker: boolean
  models: {
    code: string
    threshold: string
    predictions: number
    last_used: string
    cutoff: string
  }[]
}
const labels: Record<string, string> = {
  student: 'Sinh viên',
  teacher: 'Giảng viên',
  admin: 'Quản trị viên',
  active: 'Đang mở',
  draft: 'Bản nháp',
  closed: 'Đã đóng',
  published: 'Công khai',
  hidden: 'Đang ẩn',
  ready: 'Sẵn sàng',
  disabled: 'Chưa bật',
  failed: 'Lỗi xử lý',
  needs_review: 'Cần kiểm tra',
  processing: 'Đang xử lý',
  unprepared: 'Chưa xử lý',
  cancelled: 'Đã hủy',
  queued: 'Chờ xử lý',
  pending: 'Đang chờ',
  answered: 'Đã trả lời',
  insufficient_sources: 'Thiếu nguồn',
  provider_error: 'Lỗi dịch vụ',
  needs_clarification: 'Cần làm rõ',
}
const actions: Record<string, string> = {
  create: 'Tạo tài khoản',
  add: 'Thêm danh mục',
  edit: 'Sửa danh mục',
  lock: 'Khóa tài khoản',
  unlock: 'Mở khóa',
  revoke: 'Thu hồi phiên đăng nhập',
  password: 'Đặt lại mật khẩu',
  owner: 'Chuyển quyền quản lý',
  hide: 'Ẩn',
  restore: 'Hiện lại',
  pause: 'Đóng lớp',
  resume: 'Mở lại lớp',
  retry: 'Xử lý lại',
  models: 'Thông tin mô hình',
}
const date = (v: string) =>
  v
    ? new Date(v).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
    : 'Chưa ghi nhận'
const size = (v: number) =>
  (v / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' MB'
const go = (s: string) => void navigate('/admin/' + s)
function describe(s: string, r: Row) {
  switch (s) {
    case 'users':
      return [r.display_name, r.email, labels[r.role], r.is_active ? 'Hoạt động' : 'Đã khóa']
    case 'courses':
      return [
        r.title,
        r.code,
        r.display_name + (r.is_active ? '' : ' · Đã khóa'),
        r.restorable ? labels[r.status] : 'Chưa công bố',
      ]
    case 'classes':
      return [
        r.code,
        r.title + (r.data_origin === 'real' ? '' : ' · Mô phỏng'),
        r.students + ' / ' + (r.capacity ?? '∞'),
        labels[r.status],
      ]
    case 'categories':
      return [r.name, r.id, r.courses + ' học phần', r.is_visible ? 'Đang hiện' : 'Đang ẩn']
    case 'rag':
      return [
        r.title,
        r.course + ' · Bản ' + r.version,
        size(r.byte_size),
        r.missing ? 'Thiếu tệp' : labels[r.status] || r.status,
      ]
    case 'forecast':
      return [r.title, r.code, r.scored + ' / ' + r.total, r.high + ' lượt']
    default:
      return [r.action, r.target, r.display_name, date(r.created_at)]
  }
}
function options(s: string, r: Row) {
  switch (s) {
    case 'users':
      return r.role === 'admin' ? [] : [r.is_active ? 'lock' : 'unlock', 'password', 'revoke']
    case 'categories':
      return ['edit', ...(!r.is_visible ? ['restore'] : r.courses ? [] : ['hide'])]
    case 'courses':
      return ['owner', ...(r.restorable ? [r.status === 'published' ? 'hide' : 'restore'] : [])]
    case 'classes':
      return r.data_origin !== 'real' || r.status === 'draft'
        ? []
        : [r.status === 'active' ? 'pause' : 'resume']
    case 'rag':
      return r.status === 'failed' && r.published && !r.missing ? ['retry'] : []
    default:
      return []
  }
}
function details(s: string, r: Row) {
  switch (s) {
    case 'users':
      return {
        'Ngày tạo': date(r.created_at),
        'Phiên gần nhất': date(r.last_login),
        'Học phần quản lý': r.owned,
        'Lớp tham gia': r.enrolled,
      }
    case 'categories':
      return { 'Thứ tự': r.order_index, 'Đang sử dụng': r.courses + ' học phần' }
    case 'courses':
      return {
        'Chủ đề': r.topics,
        Lớp: r.classes,
        'Tài liệu': r.documents,
        'Quiz công bố': r.quizzes,
      }
    case 'classes':
      return {
        'Giảng viên': r.display_name,
        'Bắt đầu': r.course_run_start_date,
        'Dữ liệu': r.data_origin === 'real' ? 'Thực tế' : 'Mô phỏng',
      }
    case 'rag':
      return {
        'Số trang': r.page_count,
        'Đoạn đã lập chỉ mục': r.embedded_chunks ?? 0,
        'Mã lỗi': r.error_code || '—',
        'Tài liệu': r.published ? 'Đã công bố' : 'Chưa công bố',
      }
    case 'forecast':
      return {
        'Dưới ngưỡng': r.low,
        'Chưa có điểm': r.total - r.scored,
        'Trong đó thiếu dữ liệu': r.insufficient,
        'Cập nhật': date(r.updated),
      }
    default:
      return { 'Mã sự kiện': 'EV-' + r.id, 'Nội dung ghi nhận': r.reason }
  }
}
function Risk({ rows }: { rows: Row[] }) {
  const sum = (key: 'high' | 'low' | 'total') => rows.reduce((n, r) => n + r[key], 0)
  const high = sum('high'),
    low = sum('low'),
    total = sum('total')
  const levels = [
    { label: 'Vượt ngưỡng cảnh báo', n: high, color: '#c74c58' },
    { label: 'Dưới ngưỡng', n: low, color: '#23856f' },
    { label: 'Chưa phân loại', n: total - high - low, color: '#a6b5c6' },
  ]
  return (
    <section className="panel">
      <h2>Cảnh báo học tập</h2>
      <small>Theo dự báo gần nhất của từng lượt ghi danh</small>
      <div className="track">
        {levels.map((l) => (
          <i key={l.label} style={{ background: l.color, flex: l.n }} />
        ))}
      </div>
      {levels.map((l) => (
        <div className="legend" key={l.label}>
          <i style={{ background: l.color }} />
          {l.label}
          <b>{l.n}</b>
        </div>
      ))}
    </section>
  )
}
function Overview({ data: d, inspect }: { data: Data; inspect: (row: Row) => void }) {
  const max = Math.max(...d.activity.map((a) => a.count), 1)
  return (
    <>
      <div className="metrics">
        {[
          ['users', 'Sinh viên', d.students],
          ['users', 'Giảng viên', d.teacher_count],
          ['courses', 'Học phần', d.courses],
          ['classes', 'Lớp thật đang mở', d.classes],
        ].map(([key, label, value]) => (
          <button className="metric" key={label} onClick={() => go(String(key))}>
            <span className="flex">
              <Icon name={pages[key][1]} />
              {label}
            </span>
            <b>{value}</b>
          </button>
        ))}
      </div>
      <div className="split">
        <section className="panel dark">
          <h2>Hoạt động học tập</h2>
          <small>Sinh viên có hoạt động theo ngày · Lớp thật</small>
          <div className="bars">
            {d.activity.map((a) => (
              <div className="bar" key={a.day}>
                <b>{a.count}</b>
                <i
                  className={a.count === max ? 'peak' : ''}
                  style={{ height: Math.max(2, (a.count / max) * 85) }}
                />
                {a.day.slice(5).split('-').reverse().join('/')}
              </div>
            ))}
          </div>
        </section>
        <Risk rows={d.risk} />
      </div>
      <section className="panel">
        <div className="flex between">
          <h2>Học liệu cần xử lý · {d.items.length}</h2>
          <button className="link" onClick={() => go('rag')}>
            Tất cả tài liệu <Icon name="arrow" />
          </button>
        </div>
        {!d.items.length && <small>Không có tài liệu cần kiểm tra.</small>}
        {d.items.slice(0, 5).map((r) => (
          <div className="notice" key={r.id}>
            <Icon name="warning" />
            <div>
              <b>{r.title}</b>
              <small>
                {r.course} · Bản {r.version}
              </small>
            </div>
            <span className="pill warn">{describe('rag', r)[3]}</span>
            <button className="link" onClick={() => inspect(r)}>
              Kiểm tra
            </button>
          </div>
        ))}
      </section>
      <section className="panel">
        <h2>Toàn hệ thống</h2>
        <div className="flex between tools">
          <span>
            {d.files} bản PDF · {size(d.storage)}
          </span>
          <span>{d.quizzes} lượt hoàn thành quiz</span>
          <span>{d.chat_count} lượt hỏi trợ giảng</span>
        </div>
        <small>
          {d.empty_courses} học phần chưa có chủ đề · {d.inactive} học phần có giảng viên bị khóa
        </small>
      </section>
    </>
  )
}

type Modal = { row?: Row; action: string }
function Editor({
  section: s,
  data,
  modal,
  close,
  done,
  session,
}: {
  section: string
  data: Data
  modal: Modal
  close: () => void
  done: (msg: string) => void
  session: Session
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [action, set] = useState(modal.action),
    [busy, lock] = useState(false),
    [error, fail] = useState('')
  const r = modal.row,
    info = r ? describe(s, r) : []
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !action) return
    const body: Record<string, unknown> = Object.fromEntries(new FormData(event.currentTarget))
    if (body.order_index) body.order_index = Number(body.order_index)
    let path = '/admin/' + s,
      method: 'POST' | 'PUT' = 'POST'
    if (r) {
      path += '/' + encodeURIComponent(r.id)
      if (['password', 'owner', 'edit'].includes(action)) {
        method = 'PUT'
        if (action !== 'edit') path += '/' + action
      } else {
        path += '/actions'
        body.action = action
      }
    }
    lock(true)
    fail('')
    try {
      const result = await request<{ message: string }>(path, {
        method,
        body,
        csrfToken: session.csrf_token,
      })
      done(result.message)
    } catch (e) {
      fail(errorMessage(e))
      lock(false)
    }
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="admin-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="flex between">
        <h2 id="admin-title">{actions[action] || pages[s][0]}</h2>
        <button disabled={busy} aria-label="Đóng" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {r && (
        <div className="detail">
          <strong>{info[0]}</strong>
          <small>{info[1]}</small>
          <small>
            {info[2]} · {info[3]}
          </small>
        </div>
      )}
      {r && !action && (
        <>
          {Object.entries(details(s, r)).map(([k, v]) => (
            <div className="detail flex between" key={k}>
              {k}
              <strong>{v ?? '—'}</strong>
            </div>
          ))}
          <footer>
            {options(s, r).map((a) => (
              <button key={a} onClick={() => set(a)}>
                {actions[a]}
              </button>
            ))}
          </footer>
        </>
      )}
      {action === 'models' ? (
        <>
          {!data.models.length && <p>Chưa có dự báo trong phạm vi này.</p>}
          {data.models.map((m) => (
            <div className="detail" key={m.code}>
              <b>{m.code}</b>
              <p>
                {m.predictions} lượt dự báo · {date(m.last_used)}
              </p>
              <small>
                Ngưỡng {m.threshold ?? '—'} · Mốc ngày {m.cutoff ?? '—'}
              </small>
            </div>
          ))}
        </>
      ) : (
        action && (
          <form onSubmit={submit}>
            {action === 'create' && (
              <>
                <label>
                  Họ và tên
                  <input name="display_name" required maxLength={100} />
                </label>
                <label>
                  Email
                  <input name="email" type="email" required />
                </label>
                <label>
                  Vai trò
                  <select name="role">
                    <option value="teacher">Giảng viên</option>
                    <option value="student">Sinh viên</option>
                  </select>
                </label>
              </>
            )}
            {['create', 'password'].includes(action) && (
              <label>
                Mật khẩu mới
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={10}
                  maxLength={128}
                />
              </label>
            )}
            {['add', 'edit'].includes(action) ? (
              <>
                <label>
                  Mã danh mục
                  <input
                    name="code"
                    defaultValue={r?.id}
                    readOnly={!!r}
                    required
                    pattern="[A-Za-z0-9][A-Za-z0-9_\-]*"
                  />
                </label>
                <label>
                  Tên danh mục
                  <input name="name" defaultValue={r?.name} required />
                </label>
                <label>
                  Thứ tự
                  <input
                    type="number"
                    name="order_index"
                    min={1}
                    max={9999}
                    defaultValue={r?.order_index ?? data.items.length + 1}
                    required
                  />
                </label>
              </>
            ) : (
              <>
                {action === 'owner' && (
                  <label>
                    Giảng viên mới
                    <select name="teacher_id" required defaultValue="">
                      <option value="">Chọn giảng viên</option>
                      {data.teachers
                        .filter((t) => t.id !== r?.teacher_id)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.display_name} · {t.email}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {['password', 'lock', 'revoke'].includes(action) && (
                  <small>Các phiên đăng nhập hiện tại sẽ bị thu hồi.</small>
                )}
                {r && (
                  <label>
                    Lý do
                    <input name="reason" required minLength={3} maxLength={240} />
                  </label>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="bad">
                {error}
              </p>
            )}
            <footer>
              <button type="button" disabled={busy} onClick={close}>
                Hủy
              </button>
              <button disabled={busy} className="primary">
                {busy ? 'Đang lưu…' : 'Xác nhận'}
              </button>
            </footer>
          </form>
        )
      )}
    </dialog>
  )
}
function List({
  section: s,
  data,
  open,
}: {
  section: string
  data: Data
  open: (m: Modal) => void
}) {
  const [query, search] = useState(''),
    [filter, select] = useState(''),
    [limit, more] = useState(20)
  const list = data.items.map((r) => ({ r, fields: describe(s, r) }))
  const choices = (f: string[]) =>
    s === 'users' ? [f[2], f[3]] : s === 'audit' ? [f[0]] : s === 'forecast' ? [] : [f[3]]
  const filters = [...new Set(list.flatMap((x) => choices(x.fields)))]
  const rows = list.filter(
    ({ fields: f, r }) =>
      (!filter || choices(f).includes(filter)) &&
      [...f, r.display_name, r.reason].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <section className="panel list">
      <h2>
        {s === 'forecast'
          ? 'Theo học phần'
          : s === 'audit'
            ? 'Thao tác gần đây (tối đa 500)'
            : pages[s][0]}{' '}
        · {rows.length}
      </h2>
      <div className="tools flex">
        <input
          type="search"
          aria-label="Tìm kiếm"
          placeholder="Tìm kiếm…"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        {filters.length > 0 && (
          <select aria-label="Bộ lọc" value={filter} onChange={(e) => select(e.target.value)}>
            <option value="">Tất cả</option>
            {filters.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        )}
      </div>
      {s !== 'categories' && (
        <div className="line cols">
          {pages[s].slice(3).map((h) => (
            <span key={h}>{h}</span>
          ))}
        </div>
      )}
      {!rows.length && <small>Chưa có dữ liệu phù hợp.</small>}
      <div className={s === 'categories' ? 'pair' : ''}>
        {rows.slice(0, limit).map(({ r, fields: [a, b, c, d] }) => {
          const tone =
            ['Đã khóa', 'Lỗi xử lý', 'Cần kiểm tra', 'Thiếu tệp'].includes(d) || r.high > 0
              ? 'warn'
              : ['Hoạt động', 'Sẵn sàng', 'Công khai', 'Đang mở', 'Đang hiện'].includes(d)
                ? 'good'
                : ''
          const badge = <span className={'pill ' + tone}>{d}</span>
          return s === 'categories' ? (
            <button
              className="panel category"
              key={r.id}
              onClick={() => open({ row: r, action: '' })}
            >
              <Icon name="book" />
              <span style={{ flex: 1, textAlign: 'left' }}>
                {a}
                <small>
                  {b} · {c}
                </small>
              </span>
              {badge}
            </button>
          ) : (
            <button className="line" key={r.id} onClick={() => open({ row: r, action: '' })}>
              <span className="label">
                {a}
                <small>{b}</small>
              </span>
              <span>{c}</span>
              <span>{s === 'audit' ? d : badge}</span>
              <Icon name="arrow" size={16} />
            </button>
          )
        })}
      </div>
      {limit < rows.length && <button onClick={() => more(limit + 20)}>Xem thêm</button>}
    </section>
  )
}
export default function AdminPage({
  path,
  session,
  logout,
  error,
}: {
  path: string
  session: Session
  logout: () => void
  error: string
}) {
  const slug = path.split('/')[2] || 'overview',
    target = Object.hasOwn(pages, slug) ? slug : 'overview'
  const [revision, refresh] = useState(0)
  const [message, notify] = useState('')
  const [modal, open] = useState<Modal>()
  const [filters, setFilters] = useState<Record<string, string>>({ overview: 'current', forecast: 'real' })
  const scope = filters[target]
  const [view, setView] = useState<{
    section: string
    scope: string
    revision: number
    data?: Data
    failure?: string
  }>()
  // Commit the section and its data together. Never render a new section with the previous response.
  const s = view?.section ?? target
  const pending = s !== target || view?.scope !== scope || view?.revision !== revision
  const {data, failure} = view ?? {}
  useEffect(() => {
    open(undefined)
    notify('')
  }, [target])
  useEffect(() => {
    let stopped = false
    const query = target === 'overview' ? '?week=' + scope : target === 'forecast' ? '?origin=' + scope : ''
    const next = {section: target, scope, revision}
    request<Data>('/admin/' + target + query)
      .then((result) => {
        if (!stopped) setView({...next, data:result})
      })
      .catch((e) => {
        if (!stopped) setView({...next, failure:errorMessage(e)})
      })
    return () => {
      stopped = true
    }
  }, [target, revision, scope])
  const action = (
    { users: 'create', categories: 'add', forecast: 'models' } as Record<string, string>
  )[s]
  return (
    <div id="sh-admin">
      <header className="top flex between">
        <Link to="/admin" className="brand flex">
          <Icon name="cap" />
          StudyHub
        </Link>
        <div className="flex">
          <Link to="/profile" className="flex">
            <span className="avatar">{session.user.display_name[0]}</span>
            <b className="who">{session.user.display_name}</b>
          </Link>
          <Link to="/settings/security">Bảo mật</Link>
          <button onClick={logout}>Đăng xuất</button>
        </div>
        <select
          className="mobile"
          aria-label="Điều hướng"
          value={target}
          onChange={(e) => go(e.target.value)}
        >
          {Object.entries(pages).map(([k, [name]]) => (
            <option key={k} value={k}>
              {name}
            </option>
          ))}
        </select>
      </header>
      <div className="shell">
        <aside className="rail">
          <nav aria-label="Quản trị">
            {Object.entries(pages).map(([k, [name, icon, group]], i, all) => (
              <Fragment key={k}>
                {all[i - 1]?.[1][2] !== group && <div className="group">{group.toUpperCase()}</div>}
                <button aria-current={target === k ? 'page' : undefined} onClick={() => go(k)}>
                  <Icon name={icon} size={18} />
                  {name}
                </button>
              </Fragment>
            ))}
          </nav>
        </aside>
        <main className="page" aria-busy={pending} inert={pending}>
          <div className="flex between">
            <div>
              <div className="hint">{pages[s][2]}</div>
              <h1>{s === 'overview' ? 'Tổng quan hệ thống' : pages[s][0]}</h1>
            </div>
            <div className="flex">
              {['overview', 'forecast'].includes(s) && (
                <select aria-label="Phạm vi" value={view?.scope ?? scope} onChange={(e) => setFilters({...filters, [s]:e.target.value})}>
                  {s === 'overview' ? (
                    <>
                      <option value="current">7 ngày gần đây</option>
                      <option value="previous">7 ngày trước đó</option>
                    </>
                  ) : (
                    <>
                      <option value="real">Lớp thật</option>
                      <option value="synthetic">Lớp mô phỏng</option>
                    </>
                  )}
                </select>
              )}
              {action && data && (
                <button className="primary" onClick={() => open({ action })}>
                  {actions[action]}
                </button>
              )}
              <button aria-label="Làm mới" title="Làm mới" onClick={() => refresh((v) => v + 1)}>
                <Icon name="rotate" size={17} />
              </button>
            </div>
          </div>
          {(error || failure) && (
            <p role="alert" className="bad">
              {error || failure}
            </p>
          )}
          {message && (
            <div className="status" role="status">
              {message}
            </div>
          )}
          {!failure && !data && <p>Đang tải…</p>}
          {data &&
            (s === 'overview' ? (
              <Overview data={data} inspect={(row) => open({ row, action: '' })} />
            ) : (
              <>
                {s === 'forecast' && (
                  <div className="split">
                    <Risk rows={data.items} />
                    <div className="panel">
                      <h2>{view?.scope === 'real' ? 'Lớp thật' : 'Dữ liệu mô phỏng'}</h2>
                      <p className="detail">
                        <b>
                          {data.items.reduce((n, r) => n + r.scored, 0)} /{' '}
                          {data.items.reduce((n, r) => n + r.total, 0)}
                        </b>{' '}
                        lượt ghi danh đang hoạt động đã có dự báo.
                        <small>
                          {data.items.reduce((n, r) => n + r.insufficient, 0)} lượt chưa đủ dữ liệu.
                        </small>
                      </p>
                      <small>Điểm dự báo không thay đổi kết quả học phần.</small>
                    </div>
                  </div>
                )}
                {s === 'rag' && (
                  <div className="split">
                    <div className="panel">
                      <h2>Trợ giảng · {data.model || data.provider}</h2>
                      <p className="detail">
                        {data.configured ? 'Đã cấu hình Gemini' : 'Chưa cấu hình Gemini'} ·{' '}
                        {data.worker ? 'Đã bật xử lý nền' : 'Xử lý nền đang tắt'}
                      </p>
                      <small>
                        {data.embedding ? 'Có mô hình tìm kiếm' : 'Thiếu mô hình tìm kiếm'} ·{' '}
                        {size(data.items.reduce((v, r) => v + r.byte_size, 0))}
                      </small>
                    </div>
                    <div className="panel">
                      <h2>Lượt hỏi trợ giảng</h2>
                      {!data.chat.length && <small>Chưa có câu hỏi.</small>}
                      {data.chat.map((x) => (
                        <div className="legend" key={x.status}>
                          {labels[x.status] || x.status}
                          <b>{x.count}</b>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <List key={s} section={s} data={data} open={open} />
              </>
            ))}
          {modal && data && !pending && (
            <Editor
              section={s === 'overview' ? 'rag' : s}
              data={data}
              modal={modal}
              session={session}
              close={() => open(undefined)}
              done={(msg) => {
                open(undefined)
                notify(msg)
                refresh((v) => v + 1)
              }}
            />
          )}
        </main>
      </div>
    </div>
  )
}
