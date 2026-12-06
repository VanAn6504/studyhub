import type { LearningDocument } from '../learningTypes'
import { documentTypeLabels } from '../DocumentSettings'
import { Icon } from '../ui/AcademicUI'

export default function CourseLibrary({
  documents,
  readPdf,
}: {
  documents: LearningDocument[]
  readPdf: (versionId: string) => void
}) {
  return (
    <section className="studio-library">
      <div className="studio-library-intro">
        <span className="studio-library-symbol">
          <Icon name="book" size={32} />
        </span>
        <div>
          <span className="eyebrow">THƯ VIỆN HỌC PHẦN</span>
          <h2>Giáo trình & tài liệu</h2>
          <p>Chọn tài liệu để đọc. Mỗi phiên bản mở đúng PDF đã được công bố.</p>
        </div>
        <span className="studio-library-count">{documents.length} tài liệu</span>
      </div>
      {!documents.length && <p className="workspace-empty">Chưa có tài liệu được công bố.</p>}
      {(['textbook', 'supplement', 'lecture'] as const).map(
        (kind) =>
          documents.some((d) => (d.document_type || 'lecture') === kind) && (
            <section key={kind} className="course-library-group">
              <div className="section-heading">
                <h3>{documentTypeLabels[kind]}</h3>
                <span className="muted">
                  {documents.filter((d) => (d.document_type || 'lecture') === kind).length} tài liệu
                </span>
              </div>
              <div className="studio-library-grid">
                {documents
                  .filter((d) => (d.document_type || 'lecture') === kind)
                  .map((d) => (
                    <article className="document-card studio-library-card" key={d.id}>
                      <div className="library-cover">
                        <Icon name="file" size={36} />
                        <span>PDF</span>
                        <strong>{d.code}</strong>
                      </div>
                      <div className="library-card-body">
                        <span className="eyebrow">{documentTypeLabels[kind]}</span>
                        <h4>{d.title}</h4>
                        {d.versions.map((v) => (
                          <div className="library-version" key={v.id}>
                            <span>
                              {v.page_count} trang · Bản {v.version}
                            </span>
                            <button
                              className="button button-primary"
                              aria-label={`Đọc ${d.title} · bản ${v.version}`}
                              onClick={() => readPdf(v.id)}
                            >
                              <Icon name="book" size={17} />
                              Đọc tài liệu
                              <Icon name="arrow" size={17} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </article>
                  ))}
              </div>
            </section>
          ),
      )}
    </section>
  )
}
