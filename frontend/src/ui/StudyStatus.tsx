import { Icon } from './AcademicUI'
import type { ReactNode } from 'react'
import './studyStatus.css'

export const labels: Record<string, string> = {
  mastered: 'Đã đạt quiz',
  weak: 'Cần ôn',
  not_assessed: 'Chưa làm',
  not_available: 'Chưa có quiz',
  upcoming: 'Chưa đến hạn',
  due_soon: 'Sắp đến hạn',
  overdue: 'Quá hạn chưa nộp',
  archived: 'Phiên bản cũ',
  submitted_on_time: 'Đã nộp đúng hạn',
  submitted_late: 'Đã nộp muộn',
  in_progress: 'Đang làm',
  revised: 'Bản mới',
  draft: 'Bản nháp',
  ready: 'AI sẵn sàng',
  failed: 'Lỗi nguồn AI',
  needs_review: 'Cần kiểm tra',
}
export function StudyStatus({ state, children }: { state: string; children?: ReactNode }) {
  const tone = ['mastered', 'ready', 'submitted_on_time', 'saved', 'approved'].includes(state)
    ? 'success'
    : ['failed', 'overdue', 'error', 'conflict', 'rejected'].includes(state)
      ? 'danger'
      : ['weak', 'due_soon', 'draft', 'duplicate', 'submitted_late', 'needs_review'].includes(state)
        ? 'review'
        : [
              'upcoming',
              'not_assessed',
              'in_progress',
              'revised',
              'pending',
              'active',
              'processing',
              'queued',
            ].includes(state)
          ? 'info'
          : 'neutral'
  return (
    <span className={'study-status tone-' + tone}>
      <Icon
        size={16}
        name={
          { success: 'check', danger: 'warning', review: 'rotate', info: 'clock', neutral: 'file' }[
            tone
          ]
        }
      />
      {children ?? labels[state] ?? 'Chưa có dữ liệu'}
    </span>
  )
}

export function StudyBanner({
  title,
  children,
  ratio,
}: {
  title: string
  children: ReactNode
  ratio?: [number, number]
}) {
  return (
    <div className="study-banner">
      {ratio && ratio[1] > 0 && (
        <strong
          className="study-ring"
          style={{
            background: 'conic-gradient(#65dab3 ' + (100 * ratio[0]) / ratio[1] + '%,#415b74 0)',
          }}
        >
          <span>{ratio.join('/')}</span>
        </strong>
      )}
      <div>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  )
}
