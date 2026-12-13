import type { ReactNode } from 'react'
const paths: Record<string, string> = {
  warning: 'M12 3 2 21h20L12 3ZM12 9v5m0 3v1',
  rotate: 'M4 10a8 8 0 1 1 1 7M4 4v6h6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
  check: 'm5 12 4 4L19 6',
  target: 'M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 9-9m-5 0h5v5',
  home: 'm3 10 9-7 9 7v10H3Zm6 10v-7h6v7',
  book: 'M12 5C8 2 4 3 2 4v15c3-1 7-1 10 1 3-2 7-2 10-1V4c-2-1-6-2-10 1Zm0 0v15',
  search: 'M15 15l6 6M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0',
  chart: 'M4 3v18h18M8 16v-5m5 5V7m5 9V4',
  path: 'M3 5h13a4 4 0 0 1 0 8H8a3 3 0 0 0 0 6h13',
  quiz: 'M5 4h14v17H5ZM9 3h6v4H9ZM9 12h6m-6 4h4',
  users:
    'M12 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0M3 21v-4a6 6 0 0 1 12 0v4M16 4a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 5',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21v-2a8 8 0 0 1 16 0v2',
  shield: 'm12 2 8 3v6c0 6-8 11-8 11S4 17 4 11V5Zm-4 10 3 3 5-6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'm6 6 12 12M6 18 18 6',
  chat: 'M21 11a8 8 0 0 1-8 8H7l-5 3 1-6a8 8 0 0 1-1-4 9 9 0 0 1 19-1ZM7 10h10M7 14h6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  cap: 'm2 8 10-5 10 5-10 5ZM6 11v6c4 3 8 3 12 0v-6M22 8v9',
  file: 'M5 2h9l5 5v15H5ZM14 2v6h5M8 12h8m-8 4h8',
}
export function Icon({ name = 'book', size = 20 }: { name?: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] || paths.book} />
    </svg>
  )
}
export function Brand() {
  return (
    <span className="university-brand">
      <span className="university-mark">
        <Icon name="cap" size={30} />
      </span>
      <span>
        StudyHub<span className="brand-gold">.</span>
        <small>LEARNING PLATFORM</small>
      </span>
    </span>
  )
}
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string
  description?: string
  actions?: ReactNode
  eyebrow?: string
}) {
  return (
    <div className="university-page-header">
      <div>
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {description && <p className="site-muted">{description}</p>}
      </div>
      {actions && <div className="site-actions">{actions}</div>}
    </div>
  )
}
export function StatCard({
  label,
  value,
  icon = 'chart',
}: {
  label: string
  value: ReactNode
  icon?: string
}) {
  return (
    <div className="university-stat">
      <span className="stat-symbol">
        <Icon name={icon} />
      </span>
      <div>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
    </div>
  )
}
