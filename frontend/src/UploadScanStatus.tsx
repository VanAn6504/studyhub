import { ApiError } from './api'

export type UploadScan = {
  filename: string
  status: 'checking' | 'clean' | 'blocked' | 'unconfirmed'
}

export function failedScan(filename: string, error: unknown): UploadScan {
  return {
    filename,
    status:
      error instanceof ApiError && error.code === 'UPLOAD_MALWARE_DETECTED'
        ? 'blocked'
        : 'unconfirmed',
  }
}

const labels = {
  checking: 'Đang kiểm tra mã độc và xử lý tệp…',
  clean: 'Không phát hiện mã độc',
  blocked: 'Tệp bị chặn',
  unconfirmed: 'Chưa thể xác nhận kết quả kiểm tra tệp',
}

export default function UploadScanStatus({ scan }: { scan: UploadScan | null }) {
  if (!scan) return null
  return (
    <div
      className={`upload-scan-status scan-${scan.status}`}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <span className="upload-scan-icon" aria-hidden="true">
        {scan.status === 'clean' ? '✓' : scan.status === 'checking' ? '↻' : '!'}
      </span>
      <div>
        <strong>{labels[scan.status]}</strong>
        <span className="upload-scan-filename">{scan.filename}</span>
        {scan.status === 'checking' && (
          <span>Đang gửi tệp và chờ hệ thống kiểm tra. Vui lòng đợi.</span>
        )}
      </div>
    </div>
  )
}
