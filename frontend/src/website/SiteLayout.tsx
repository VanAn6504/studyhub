import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Session } from '../api'
import { Link } from './ui'
import { safeReturn } from './navigation'
import { Brand, Icon } from '../ui/AcademicUI'
import AccountFooter from '../ui/AccountFooter'
import '../ui/chromeRefinement.css'

export default function SiteLayout({
  session,
  path,
  children,
  onLogout,
  workspace = false,
}: {
  session: Session | null
  path: string
  children: ReactNode
  onLogout: () => void
  workspace?: boolean
}) {
  const [menu, setMenu] = useState(false),
    drawer = useRef<HTMLDialogElement>(null),
    trigger = useRef<HTMLButtonElement>(null)
  const teacher = session?.user.role === 'teacher',
    app = !!session && !workspace,
    auth = path === '/login' || path === '/register'
  useEffect(() => setMenu(false), [path])
  useEffect(() => {
    const el = drawer.current
    if (menu && !el?.open) el?.showModal()
    else if (!menu && el?.open) el.close()
  }, [menu])
  const intended =
    path === '/login' || path === '/register'
      ? new URLSearchParams(location.search).get('next')
      : path.startsWith('/courses/')
        ? location.pathname + location.search
        : null
  const suffix = intended ? '?next=' + encodeURIComponent(safeReturn(intended)) : ''
  const links = session
    ? teacher
      ? [
          ['/teaching', 'Tổng quan giảng dạy', 'home'],
          ['/teaching/courses', 'Học phần quản lý', 'book'],
          ['/teaching/classes', 'Lớp học', 'users'],
          ['/teaching/requests', 'Yêu cầu tham gia', 'quiz'],
        ]
      : [
          ['/dashboard', 'Tổng quan', 'home'],
          ['/courses', 'Khám phá', 'search'],
          ['/my-courses', 'Học phần của tôi', 'book'],
          ['/enrollments', 'Yêu cầu tham gia', 'quiz'],
        ]
    : [
        ['/', 'Trang chủ', 'home'],
        ['/courses', 'Khám phá học phần', 'search'],
        ['/about', 'Giới thiệu', 'book'],
      ]
  function navigation() {
    return (
      <>
        <p className="sidebar-caption">{teacher ? 'KHÔNG GIAN GIẢNG DẠY' : 'KHÔNG GIAN HỌC TẬP'}</p>
        <nav aria-label={teacher ? 'Không gian giảng dạy' : 'Không gian học tập'}>
          {links.map(([to, label, icon]) => (
            <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>
              <Icon name={icon} />
              {label}
            </Link>
          ))}
        </nav>
        {session && (
          <div className="sidebar-account">
            <AccountFooter session={session} onLogout={onLogout} />
          </div>
        )}
      </>
    )
  }
  return (
    <div
      className={`site-shell learning-studio ${app ? 'university-app' : ''} ${workspace ? 'site-workspace' : ''} ${path === '/login' || path === '/register' ? 'university-auth' : ''}`}
    >
      <a className="site-skip" href="#main-content">
        Chuyển đến nội dung
      </a>
      {app && <aside className="university-sidebar">{navigation()}</aside>}
      {!auth && <header className="site-header studio-topbar">
        {app ? (
          <>
            <button
              ref={trigger}
              className="icon-button app-menu-trigger"
              aria-label="Mở điều hướng"
              aria-expanded={menu}
              onClick={() => setMenu(true)}
            >
              <Icon name="menu" />
            </button>
            <Link to={teacher ? '/teaching' : '/dashboard'} className="site-brand"><Brand /></Link>
          </>
        ) : (
          <Link
            to={workspace ? (teacher ? '/teaching' : '/dashboard') : '/'}
            className={`site-brand ${workspace ? 'workspace-brand' : ''}`}
          >
            <Brand />
          </Link>
        )}
        {!session && (
          <button
            ref={trigger}
            className="icon-button app-menu-trigger"
            aria-label="Mở điều hướng"
            aria-expanded={menu}
            onClick={() => setMenu(true)}
          >
            <Icon name="menu" />
          </button>
        )}
        {!session && (
          <nav className="public-links" aria-label="Điều hướng chính">
            {links.map(([to, label]) => (
              <Link key={to} to={to} aria-current={path === to ? 'page' : undefined}>
                {label}
              </Link>
            ))}
          </nav>
        )}
        {!session && (
          <div className="site-header-navigation">
            <nav aria-label="Tài khoản">
              <>
                <Link to={'/login' + suffix}>Đăng nhập</Link>
                <Link to={'/register' + suffix} className="button button-primary">
                  Đăng ký
                </Link>
              </>
            </nav>
          </div>
        )}
      </header>}
      {(app || !session) && (
        <dialog
          ref={drawer}
          className="university-drawer"
          aria-label="Điều hướng ứng dụng"
          onCancel={() => setMenu(false)}
          onClose={() => {
            setMenu(false)
            trigger.current?.focus()
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setMenu(false)
          }}
        >
          <button
            className="drawer-close icon-button"
            aria-label="Đóng điều hướng"
            onClick={() => setMenu(false)}
          >
            <Icon name="close" />
          </button>
          {navigation()}
        </dialog>
      )}
      {workspace ? (
        <div className="site-workspace-body">{children}</div>
      ) : (
        <main className="site-main" id="main-content" tabIndex={-1}>
          {children}
        </main>
      )}
      {!app && !workspace && !auth && (
        <footer className="site-footer">
          <div>
            <Link to="/" className="site-brand">
              <Brand />
            </Link>
            <p>Học từng chủ đề. Vững từng bước.</p>
          </div>
          <nav aria-label="Thông tin website">
            <Link to="/about">Giới thiệu</Link>
            <Link to="/privacy">Thông tin riêng tư</Link>
          </nav>
        </footer>
      )}
    </div>
  )
}
