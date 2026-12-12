"""Local, bounded, one-page OCR drafts. Never publishes or calls an AI provider."""
import csv
import io
import os
from pathlib import Path
import shutil
import subprocess
import unicodedata
import re
from pypdf import PdfReader
from tempfile import TemporaryDirectory, TemporaryFile
from threading import BoundedSemaphore

from app.errors import ApiError

_slot = BoundedSemaphore(1)
MAX_TEXT = 3500


def _native_text(path, pdf_page):
    """Keep the PDF text layer; OCR must not erase text it failed to recognize."""
    try:
        with path.open('rb') as stream:
            return PdfReader(stream).pages[pdf_page - 1].extract_text() or ''
    except Exception:
        # Some image-only/malformed text layers cannot be extracted. The OCR
        # draft still requires explicit human review; never fabricate text.
        return ''


def _merge_text(native, ocr):
    lines, seen = [], set()
    for line in (native + '\n' + ocr).splitlines():
        line = line.strip()
        key = re.sub(r'\W+', '', unicodedata.normalize('NFKD', line.casefold()))
        if line and key and key not in seen:
            seen.add(key)
            lines.append(line)
    return '\n'.join(lines)


def _run(argv, timeout=25):
    # Native tools do not need application credentials in their environment.
    env = {k: os.environ[k] for k in ('PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TESSDATA_PREFIX') if k in os.environ}
    env.update(OMP_THREAD_LIMIT='1', LANG='C.UTF-8')
    with TemporaryFile() as stdout, TemporaryFile() as stderr:
        try:
            result = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                                    timeout=timeout, env=env, shell=False)
        except subprocess.TimeoutExpired:
            raise ApiError(503, 'OCR_TIMEOUT', 'OCR trang này quá lâu. Có thể thử lại hoặc nhập phiên chép thủ công.') from None
        except OSError:
            raise ApiError(503, 'OCR_UNAVAILABLE', 'Công cụ OCR local chưa sẵn sàng.') from None
        if result.returncode or stdout.tell() > 5_000_000 or stderr.tell() > 1_000_000:
            raise ApiError(503, 'OCR_FAILED', 'Chưa đọc được chữ của trang này. Hãy đối chiếu PDF hoặc phiên chép thủ công.')
        stdout.seek(0)
        return stdout.read().decode('utf-8', errors='replace')


def _text_from_tsv(value):
    lines, confidences = {}, []
    try:
        for row in csv.DictReader(io.StringIO(value), delimiter='\t', quoting=csv.QUOTE_NONE):
            word = (row.get('text') or '').strip()
            confidence = float(row.get('conf', '-1'))
            if row.get('level') != '5' or not word or not 0 <= confidence <= 100:
                continue
            key = (row['block_num'], row['par_num'], row['line_num'])
            lines.setdefault(key, []).append(word)
            confidences.append(confidence)
    except (ValueError, KeyError, TypeError):
        raise ApiError(503, 'OCR_FAILED', 'Kết quả OCR chưa hợp lệ. Hãy thử lại hoặc phiên chép thủ công.') from None
    text = '\n'.join(' '.join(words) for words in lines.values())
    return text, round(sum(confidences) / len(confidences), 1) if confidences else None


def page_draft(path: Path, pdf_page: int):
    if not isinstance(pdf_page, int) or pdf_page < 1 or pdf_page > 2000:
        raise ApiError(422, 'PDF_PAGE_INVALID', 'Trang OCR nằm ngoài PDF.')
    if not path.is_file() or path.stat().st_size > 100 * 1024 * 1024:
        raise ApiError(404, 'OCR_FILE_UNAVAILABLE', 'Không mở được PDF để đối chiếu.')
    renderer, engine = shutil.which('pdftoppm'), shutil.which('tesseract')
    if not renderer or not engine:
        raise ApiError(503, 'OCR_UNAVAILABLE', 'Cần Poppler và Tesseract với bộ ngôn ngữ Việt–Anh trên máy chủ để dùng OCR local.')
    if not _slot.acquire(blocking=False):
        raise ApiError(429, 'OCR_BUSY', 'OCR đang xử lý một trang khác. Hãy thử lại sau ít giây.')
    try:
        languages = _run([engine, '--list-langs'], timeout=5).splitlines()
        if not {'vie', 'eng'}.issubset({v.strip() for v in languages}):
            raise ApiError(503, 'OCR_UNAVAILABLE', 'Tesseract cần đủ hai bộ ngôn ngữ vie và eng.')
        with TemporaryDirectory(prefix='studyhub-ocr-') as folder:
            prefix = Path(folder) / 'page'
            _run([renderer, '-f', str(pdf_page), '-l', str(pdf_page), '-singlefile',
                  '-r', '160', '-scale-to', '2200', '-png', str(path), str(prefix)])
            image = prefix.with_suffix('.png')
            if not image.is_file() or image.stat().st_size > 24_000_000:
                raise ApiError(503, 'OCR_FAILED', 'Trang không thể chuyển thành ảnh OCR trong giới hạn xử lý.')
            output = _run([engine, str(image), 'stdout', '-l', 'vie+eng', '--psm', '3', 'tsv'])
        text, confidence = _text_from_tsv(output)
        native = _native_text(path, pdf_page)
        text = _merge_text(native, text)
        if len(text.strip()) < 20:
            raise ApiError(422, 'OCR_NO_TEXT', 'Chưa nhận đủ chữ để tạo phiên chép. Hãy đối chiếu ảnh và nhập thủ công.')
        return {'text': text[:MAX_TEXT], 'confidence': confidence, 'truncated': len(text) > MAX_TEXT,
                'engine': 'tesseract', 'languages': ['vie', 'eng'], 'status': 'draft',
                'native_text_preserved': bool(native.strip())}
    finally:
        _slot.release()
