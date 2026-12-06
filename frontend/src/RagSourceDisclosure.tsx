import { useEffect, useState } from 'react'
import type { ComponentProps } from 'react'
import RagDocumentPanel from './RagDocumentPanel'
import { Icon } from './ui/AcademicUI'

type Props = Omit<ComponentProps<typeof RagDocumentPanel>, 'active'> & {
  visible: boolean
  detail: boolean
}

export default function RagSourceDisclosure({ visible, detail, ...panelProps }: Props) {
  const [expanded, setExpanded] = useState(detail)
  const [visited, setVisited] = useState(detail)
  useEffect(() => {
    setExpanded(detail)
    if (detail) setVisited(true)
  }, [detail])
  return (
    <details className="studio-source-details" open={expanded} onToggle={event => {
      const next = event.currentTarget.open
      setExpanded(next)
      if (next) setVisited(true)
    }}>
      <summary><Icon name="chat" size={17} />Nguồn trợ giảng · tình trạng và cấu hình</summary>
      {/* Keep a visited editor mounted so closing the panel cannot discard unsaved scope. */}
      {visited && <RagDocumentPanel {...panelProps} active={visible && expanded} />}
    </details>
  )
}
