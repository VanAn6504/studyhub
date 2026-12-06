import type { ComponentProps } from 'react'
import type { Topic } from '../api'
import type { LearningDocument } from '../learningTypes'
import type { WorkspaceRoute } from '../workspaceNavigation'
import DocumentActions from '../DocumentActions'
import { documentTypeLabels } from '../DocumentSettings'
import RagSourceDisclosure from '../RagSourceDisclosure'
import { Icon } from '../ui/AcademicUI'

type Version = LearningDocument['versions'][number] & { document: LearningDocument }
type Props = {
  version: Version
  detail: boolean
  latest: boolean
  route: WorkspaceRoute
  busy: boolean
  csrfToken: string
  topics: Topic[]
  pendingLink: { versionId: string; start: number; end: number } | null
  go: (view: WorkspaceRoute['view'], fields?: Partial<WorkspaceRoute>) => void
  readPdf: (versionId: string) => void
  setDocumentStatus: (document: LearningDocument, versionId: string) => Promise<void>
  addVersion: (document: LearningDocument, file?: File) => Promise<void>
  fail: (error: unknown) => void
  onExpired: () => void
  afterPublished: (versionId: string) => Promise<void>
  onSaved: ComponentProps<typeof DocumentActions>['onSaved']
  onDeleted: ComponentProps<typeof DocumentActions>['onDeleted']
}

export default function TeacherDocumentCard({
  version,
  detail,
  latest,
  route,
  busy,
  csrfToken,
  topics,
  pendingLink,
  go,
  readPdf,
  setDocumentStatus,
  addVersion,
  fail,
  onExpired,
  afterPublished,
  onSaved,
  onDeleted,
}: Props) {
  return (
    <article
      hidden={!detail && !(route.view === 'materials' && latest)}
      className={detail ? 'workspace-document-detail' : 'document-card studio-teacher-document'}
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
          <div className="document-version-toolbar">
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
                className={
                  version.document.status === 'published'
                    ? 'button button-primary'
                    : 'button button-secondary'
                }
                onClick={() => readPdf(version.id)}
              >
                <Icon name="file" size={17} />
                Xem PDF
              </button>
              <button
                className={
                  version.document.status === 'published'
                    ? 'button button-secondary'
                    : 'button button-primary'
                }
                disabled={busy}
                onClick={() => void setDocumentStatus(version.document, version.id)}
              >
                {' '}
                {version.document.status === 'published' ? 'Lưu trữ PDF' : 'Chỉ công bố PDF'}
              </button>
            </div>
          </div>
          {pendingLink?.versionId === version.id && (
            <p className="notice">
              Sau khi công bố và dùng cho trợ giảng, tài liệu sẽ được gắn vào chủ đề đã chọn, trang{' '}
              {pendingLink.start}–{pendingLink.end}.
            </p>
          )}
        </>
      )}
      {!detail && (
        <div className="studio-document-primary">
          <button
            className="button button-primary"
            onClick={() => go('document', { versionId: version.id })}
          >
            <Icon name="file" size={17} />
            Mở tài liệu
            <Icon name="arrow" size={17} />
          </button>
        </div>
      )}
      <DocumentActions
        document={version.document}
        csrfToken={csrfToken}
        onFailure={fail}
        onSaved={onSaved}
        onDeleted={onDeleted}
      />
      {detail && (
        <details className="document-version-upload">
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
      )}
      <RagSourceDisclosure
        visible={detail || (route.view === 'materials' && latest)}
        detail={detail}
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
}
