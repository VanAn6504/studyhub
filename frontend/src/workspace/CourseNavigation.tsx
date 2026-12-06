import { useEffect, useRef, useState } from 'react'
import type { WorkspaceRoute } from '../workspaceNavigation'
import { Icon } from '../ui/AcademicUI'
import { Link } from '../website/ui'
import type { Session } from '../api'
import AccountFooter from '../ui/AccountFooter'

export function useNarrowReader() {
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 1024px)').matches)
  useEffect(() => {
    const media = matchMedia('(max-width: 1024px)'),
      update = () => setNarrow(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return narrow
}
export default function CourseNavigation({
  title,
  classCode,
  items,
  active,
  session,
  onLogout,
  drawer,
  onClose,
  onNavigate,
  collapsed,
  onToggle,
}: {
  title: string
  classCode?: string
  items: [WorkspaceRoute['view'], string][]
  active: string
  session: Session
  onLogout: () => void
  drawer: boolean
  onClose: () => void
  onNavigate: (view: WorkspaceRoute['view']) => void
  collapsed: boolean
  onToggle: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const narrow = useNarrowReader()
  useEffect(() => {
    const el = dialog.current
    if (narrow && drawer && !el?.open) el?.showModal()
    else if ((!narrow || !drawer) && el?.open) el.close()
  }, [drawer, narrow])
  function content() {
    return (
      <>
        <div className="course-side-top">
        <Link
          className="course-back"
          to={location.pathname.startsWith('/teaching') ? '/teaching/courses' : '/my-courses'}
        >
          ← {session.user.role === 'teacher' ? 'Học phần quản lý' : 'Học phần của tôi'}
        </Link>
        <button className="course-collapse" onClick={onToggle} aria-label={collapsed ? 'Mở rộng điều hướng' : 'Thu gọn điều hướng'} aria-expanded={!collapsed} title={collapsed ? 'Mở rộng điều hướng' : 'Thu gọn điều hướng'}><Icon name="menu" size={17} /></button>
        </div>
        <span className="sidebar-caption">HỌC PHẦN ĐANG MỞ</span>
        <p className="course-nav-title">{title}</p>
        {classCode && <p className="muted">Lớp {classCode}</p>}
        <nav aria-label="Điều hướng học phần">
          {items.map(([view, text]) => (
            <button
              className={`nav-item ${active === view ? 'nav-active' : ''}`}
              aria-current={active === view ? 'page' : undefined}
              key={view}
              title={text}
              aria-label={text}
              onClick={() => {
                onNavigate(view)
                onClose()
              }}
            >
              <Icon
                name={
                  view === 'overview'
                    ? 'home'
                    : view === 'topics'
                      ? 'book'
                      : view === 'materials'
                        ? 'file'
                        : view === 'roadmap'
                          ? 'path'
                          : view === 'skills'
                            ? 'target'
                          : view === 'quiz-editor'
                            ? 'quiz'
                          : view === 'classes'
                            ? 'users'
                            : 'chart'
                }
              />
              <span className="course-item-label">{text}</span>
            </button>
          ))}
        </nav>
        <div className="course-account">
          <AccountFooter session={session} onLogout={onLogout} />
        </div>
      </>
    )
  }
  return (
    <>
      <aside className="course-navigation" id="learning-navigation" hidden={narrow}>
        {content()}
      </aside>
      <dialog
        id="learning-drawer"
        aria-label="Điều hướng học phần"
        className="course-drawer"
        ref={dialog}
        onCancel={onClose}
        onClose={onClose}
      >
        <button className="button button-secondary" onClick={onClose}>
          Đóng điều hướng
        </button>
        {content()}
      </dialog>
    </>
  )
}
