import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, errorMessage, request } from '../api'
import type { Session } from '../api'
import { navigate, safeReturn } from './navigation'
import { Link, Notice } from './ui'
import { Icon } from '../ui/AcademicUI'

export default function AuthPage({
  mode,
  next,
  initialMessage,
  onLogin,
}: {
  mode: 'login' | 'register'
  next: string | null
  initialMessage: string
  onLogin: (session: Session, next: string) => void
}) {
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [name, setName] = useState(''),
    [busy, setBusy] = useState(false),
    [showPassword, setShowPassword] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState(initialMessage)
  useEffect(() => {
    setPassword('')
    setError('')
  }, [mode])
  const target = safeReturn(next, '/dashboard'),
    other = (mode === 'login' ? '/register' : '/login') + '?next=' + encodeURIComponent(target)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (mode === 'register') {
        await request('/auth/register', {
          method: 'POST',
          body: { email, password, display_name: name },
        })
        setPassword('')
        setMessage('Tài khoản đã được tạo. Đăng nhập để tiếp tục; bạn chưa được ghi danh vào lớp.')
        await navigate('/login?next=' + encodeURIComponent(target), { replace: true })
      } else {
        const value = await request<Session>('/auth/login', {
          method: 'POST',
          body: { email, password },
        })
        setPassword('')
        onLogin(value, safeReturn(next, value.user.role === 'admin' ? '/admin' : value.user.role === 'teacher' ? '/teaching' : '/dashboard'))
      }
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 401
          ? 'Email hoặc mật khẩu không đúng.'
          : errorMessage(failure),
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="auth-layout">
      <section className="auth-story">
        <div className="auth-emblem">
          <Icon name="cap" size={64} />
        </div>
        <h1>
          Học chủ động.
          <br />
          Vững kiến thức.
          <br />
          <em>Cùng StudyHub.</em>
        </h1>
      </section>
      <section className="auth-form">
        <h2>{mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản sinh viên'}</h2>
        {message && <Notice kind="info">{message}</Notice>}
        {error && <Notice>{error}</Notice>}
        <form className="site-form" onSubmit={submit}>
          <fieldset disabled={busy}>
            {mode === 'register' && (
              <label>
                Tên hiển thị
                <input
                  required
                  maxLength={100}
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Họ và tên của bạn"
                />
              </label>
            )}
            <label>
              Email
              <input
                type="email"
                required
                maxLength={254}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Nhập email của bạn"
              />
            </label>
            <label>
              Mật khẩu
              <span className="password-control">
                <input
                  aria-label="Mật khẩu"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'register' ? 10 : undefined}
                  maxLength={128}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nhập mật khẩu"
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((v) => !v)}
                >
                  {showPassword ? 'Ẩn' : 'Hiện'}
                </button>
              </span>
            </label>
            {mode === 'register' && (
              <p className="site-muted">
                Mật khẩu ít nhất 10 ký tự. Form này chỉ dành cho sinh viên; tài khoản giảng viên do
                người vận hành cấp.
              </p>
            )}
            <button type="submit" className="button button-primary">
              {busy ? 'Đang xử lý…' : mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
            </button>
          </fieldset>
        </form>
        <p className="auth-switch">
          {mode === 'login' ? 'Chưa có tài khoản?' : 'Đã có tài khoản?'}{' '}
          <Link to={other}>{mode === 'login' ? 'Đăng ký' : 'Đăng nhập'}</Link>
        </p>

      </section>
    </div>
  )
}
