import type { Session } from '../api'
import { Link } from '../website/ui'
import { Icon } from './AcademicUI'
import { useEffect, useRef } from 'react'

export default function AccountFooter({
  session,
  onLogout,
}: {
  session: Session
  onLogout: () => void
}) {
  const menu = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (!menu.current?.contains(event.target as Node) && menu.current) menu.current.open = false
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [])
  return (
    <details ref={menu} className="sidebar-identity account-popover" aria-label="Tài khoản hiện tại" onKeyDown={event => {
      if (event.key === 'Escape' && menu.current?.open) {
        menu.current.open = false
        menu.current.querySelector('summary')?.focus()
        event.stopPropagation()
      }
    }}>
      <summary className="sidebar-profile" aria-label={`Tài khoản ${session.user.display_name}`}>
        <span className="account-avatar" aria-hidden="true">
          {session.user.display_name.trim().charAt(0).toUpperCase()}
        </span>
        <span>
          <strong>{session.user.display_name}</strong>
          <small>{session.user.role === 'admin' ? 'Quản trị viên' : session.user.role === 'teacher' ? 'Giảng viên' : 'Sinh viên'}</small>
        </span>
        <span className="account-menu-indicator" aria-hidden="true">⌃</span>
      </summary>
      <div className="account-popup" onClick={() => { if (menu.current) menu.current.open = false }}>
      <p>Tài khoản của bạn</p>
      <Link to="/profile"><Icon name="user" size={18} />Hồ sơ cá nhân</Link>
      <Link to="/settings/security"><Icon name="shield" size={18} />Bảo mật tài khoản</Link>
      <button className="sidebar-logout" aria-label="Đăng xuất" onClick={onLogout}>
        <Icon name="arrow" size={18} />
        <span>Đăng xuất</span>
      </button>
      </div>
    </details>
  )
}
