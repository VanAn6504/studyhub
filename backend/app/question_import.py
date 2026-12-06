"""Course-scoped question import with repeatable preview and serialized writes."""
import hashlib
import json
from io import BytesIO
from pathlib import PurePath
from uuid import UUID, uuid4
from zipfile import ZipFile

from fastapi import APIRouter, Depends, Form, Response, UploadFile
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.courses import owner_course
from app.db import get_db
from app.errors import ApiError
from app.learning_models import Document, DocumentVersion, Question, QuestionVersion
from app.learning_schemas import QuestionInput
from app.models import Topic
from app.security import AuthContext, require_teacher

router = APIRouter(tags=['quizzes'])
MAX_ROWS = 2000
MAX_BYTES = 10 * 1024 * 1024
COLUMNS = ('Ma_chu_de', 'Noi_dung_cau_hoi', 'Dap_an_A', 'Dap_an_B', 'Dap_an_C',
           'Dap_an_D', 'Dap_an_dung', 'Do_kho', 'Giai_thich', 'Diem', 'Ma_tai_lieu', 'Trang_PDF')
XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'


def topic_list(db, course_id):
    return list(db.scalars(select(Topic).where(Topic.course_id == course_id)
                           .order_by(Topic.order_index, Topic.code)))


@router.get('/courses/{course_id}/question-import/template')
def template(course_id: UUID, auth: AuthContext = Depends(require_teacher), db: Session = Depends(get_db)):
    owner_course(db, course_id, auth.user.id)
    topics = topic_list(db, course_id)
    book = Workbook()
    questions = book.active
    questions.title = 'CAU_HOI'
    questions.append(COLUMNS)
    guide = book.create_sheet('HUONG_DAN')
    for text in ('Hướng dẫn nhập câu hỏi', 'Mỗi hàng là một câu hỏi. Giữ nguyên tên cột.',
                 'Chọn mã chủ đề trong danh mục và đáp án đúng A, B, C hoặc D.',
                 'Điền giải thích, mã PDF trong học phần và số trang nguồn (tính từ 1).',
                 'Mỗi câu có 1 điểm. Độ khó là thông tin tham khảo khi xem trước.',
                 'Nhập văn bản hoặc số, không dùng công thức hay macro.',
                 'Lưu dưới dạng .xlsx rồi tải lên Biên soạn quiz.'):
        guide.append([text])
    guide.column_dimensions['A'].width = 91
    catalog = book.create_sheet('DANH_MUC')
    catalog.append(['Ma_chu_de', 'Ten_chu_de'])
    for topic in topics:
        catalog.append([topic.code, topic.title])
        for cell in catalog[catalog.max_row]:
            cell.data_type = 's'
    catalog.column_dimensions['A'].width = 18
    catalog.column_dimensions['B'].width = 65
    for i, width in enumerate((17, 48, 26, 26, 26, 26, 17, 15, 42, 10, 18, 14), 1):
        questions.column_dimensions[get_column_letter(i)].width = width
    for sheet in book:
        for cell in sheet[1]:
            cell.fill = PatternFill('solid', fgColor='5145E8')
            cell.font = Font(bold=True, color='FFFFFF')
        sheet.freeze_panes = 'A2'
    questions.auto_filter.ref = f'A1:L{MAX_ROWS + 1}'
    validations = [('G', '"A,B,C,D"'), ('H', '"easy,medium,hard"'), ('J', '"1"')]
    if topics:
        validations.append(('A', f"'DANH_MUC'!$A$2:$A${len(topics) + 1}"))
    for column, formula in validations:
        rule = DataValidation(type='list', formula1=formula, allow_blank=True, showErrorMessage=True)
        questions.add_data_validation(rule)
        rule.add(f'{column}2:{column}{MAX_ROWS + 1}')
    output = BytesIO()
    book.save(output)
    return Response(output.getvalue(), media_type=XLSX, headers={
        'Content-Disposition': 'attachment; filename="StudyHub_Mau_Nhap_Cau_Hoi.xlsx"',
        'Cache-Control': 'no-store',
    })


def excel_rows(data):
    with ZipFile(BytesIO(data)) as archive:
        members = archive.infolist()
        if (len(members) > 256 or sum(m.file_size for m in members) > 40 * 1024 * 1024
                or any(m.filename.lower().endswith('vbaproject.bin') for m in members)):
            raise ValueError('Tệp Excel vượt giới hạn giải nén hoặc chứa macro.')
    book = load_workbook(BytesIO(data), read_only=True, data_only=False, keep_links=False)
    try:
        if 'CAU_HOI' not in book.sheetnames:
            raise ValueError('Thiếu sheet CAU_HOI.')
        sheet = book['CAU_HOI']
        if (sheet.max_row or 0) > MAX_ROWS + 1 or (sheet.max_column or 0) > len(COLUMNS):
            raise ValueError('Sheet CAU_HOI vượt giới hạn hàng hoặc cột.')
        rows = sheet.iter_rows(max_row=MAX_ROWS + 2, max_col=len(COLUMNS))
        if tuple(cell.value for cell in next(rows, ())) != COLUMNS:
            raise ValueError('Header CAU_HOI không khớp file mẫu.')
        for line, cells in enumerate(rows, 2):
            values = [cell.value for cell in cells]
            if all(value is None or value == '' for value in values):
                continue
            if any(cell.data_type in {'f', 'e'} for cell in cells):
                yield line, None
                continue
            topic, stem, a, b, c, d, answer, difficulty, explanation, points, document, page = values
            yield line, dict(topic_id=topic, stem=stem, options=dict(A=a, B=b, C=c, D=d),
                             correct_option=answer, difficulty=difficulty, explanation=explanation,
                             points=points, sources=[dict(document_id=document, pdf_page=page)])
    finally:
        book.close()


def parse(filename, data):
    suffix = PurePath(filename or '').suffix.lower()
    if suffix == '.json':
        value = json.loads(data.decode('utf-8-sig'))
        items = value.get('questions') if isinstance(value, dict) else value
        if not isinstance(items, list):
            raise ValueError('JSON cần một mảng câu hỏi hoặc trường questions.')
        if len(items) > MAX_ROWS:
            raise ValueError('Tệp vượt giới hạn 2.000 câu.')
        return list(enumerate(items, 1))
    if suffix == '.xlsx':
        return list(excel_rows(data))
    raise ValueError('Chỉ hỗ trợ tệp .xlsx hoặc .json.')


def text(value):
    return value.strip() if isinstance(value, str) else ''


def signature(item):
    normalize = lambda value: ' '.join(value.split()).casefold()
    return (normalize(item.stem), tuple(normalize(item.options[key]) for key in 'ABCD'), item.correct_option)


def prepare(raw, documents):
    if not isinstance(raw, dict):
        raise ValueError('Dòng không hợp lệ hoặc chứa công thức.')
    difficulty = text(raw.get('difficulty')).lower()
    if raw.get('difficulty') not in (None, '') and difficulty not in {'easy', 'medium', 'hard'}:
        raise ValueError('Độ khó phải là easy, medium hoặc hard.')
    if raw.get('points') not in (None, '', 1, '1') or isinstance(raw.get('points'), bool):
        raise ValueError('Quiz hiện hỗ trợ 1 điểm mỗi câu.')
    if raw.get('type') not in (None, '', 'single_choice', 'mcq'):
        raise ValueError('Chỉ hỗ trợ câu hỏi một đáp án.')
    sources = raw.get('sources')
    if not isinstance(sources, list) or not 1 <= len(sources) <= 20:
        raise ValueError('Cần từ 1 đến 20 nguồn PDF.')
    mapped = []
    for source in sources:
        version = documents.get(text(source.get('document_id'))) if isinstance(source, dict) else None
        page = source.get('pdf_page') if version else None
        if not version or type(page) is not int or not 1 <= page <= version.page_count:
            raise ValueError('Mã tài liệu hoặc trang PDF không hợp lệ.')
        mapped.append(dict(document_version_id=version.id, pdf_page=page))
    payload = dict(stem=raw.get('stem'), options=raw.get('options'),
                   correct_option=text(raw.get('correct_option')).upper(),
                   explanation=raw.get('explanation'), sources=mapped)
    if 'id' in raw:
        code = raw['id']
    else:
        identity = json.dumps([payload['stem'], payload['options'], payload['correct_option']],
                              ensure_ascii=False, sort_keys=True)
        code = 'XLSX_' + hashlib.sha256(identity.encode()).hexdigest()[:24]
    return QuestionInput(code=code, **payload)


@router.post('/courses/{course_id}/question-import')
def import_questions(course_id: UUID, file: UploadFile, confirm: bool = Form(False),
                     auth: AuthContext = Depends(require_teacher), db: Session = Depends(get_db)):
    owner_course(db, course_id, auth.user.id)
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ApiError(413, 'IMPORT_SIZE', 'Tệp tối đa 10 MiB.')
    from app.malware import scan_upload
    scan_upload(BytesIO(data), max_bytes=MAX_BYTES, kind='quiz_import')
    try:
        items = parse(file.filename, data)
    except Exception as error:
        message = str(error) if type(error) is ValueError else 'Không đọc được tệp. Kiểm tra định dạng hoặc cú pháp.'
        raise ApiError(422, 'IMPORT_FORMAT', message) from None
    if not items:
        raise ApiError(422, 'IMPORT_EMPTY', 'Tệp chưa có câu hỏi.')
    if len(items) > MAX_ROWS:
        raise ApiError(422, 'IMPORT_ROWS', 'Tệp vượt giới hạn 2.000 câu.')
    if confirm:
        owner_course(db, course_id, auth.user.id, lock=True)
    topics = {topic.code: topic for topic in topic_list(db, course_id)}
    documents = {}
    versions = db.execute(select(Document.code, DocumentVersion).join(DocumentVersion)
                          .where(Document.course_id == course_id, Document.deleted_at.is_(None),
                                 DocumentVersion.status == 'ready').order_by(DocumentVersion.version.desc()))
    for code, version in versions:
        documents.setdefault(code, version)
    existing = db.execute(select(Question, QuestionVersion).join(QuestionVersion).join(Topic)
                          .where(Topic.course_id == course_id).order_by(QuestionVersion.version.desc()))
    codes, signatures = {}, {}
    for question, version in existing:
        key = (question.topic_id, question.code)
        if key not in codes:
            entry = (signature(version), version.id)
            codes[key] = entry
            signatures.setdefault((question.topic_id, entry[0]), version.id)
    seen_codes, seen_signatures = {}, set()
    rows, counts = [], {}
    for line, raw in items:
        code = text(raw.get('topic_id')) if isinstance(raw, dict) else ''
        topic = topics.get(code)
        row = dict(line=line, topic=code, status='error')
        rows.append(row)
        if isinstance(raw, dict):
            row.update(stem=text(raw.get('stem'))[:4000], answer=text(raw.get('correct_option')),
                       difficulty=text(raw.get('difficulty')), options={
                           key: text(raw['options'].get(key))[:200] for key in 'ABCD'
                       } if isinstance(raw.get('options'), dict) else {})
        try:
            if raw is None:
                raise ValueError('Dòng chứa công thức hoặc ô lỗi.')
            if not topic:
                raise ValueError('Mã chủ đề không thuộc học phần.')
            # Existing authoring files may refer to a saved question by code alone.
            reference = codes.get((topic.id, text(raw.get('id'))))
            if reference and set(raw) <= {'id', 'topic_id'}:
                key = (topic.id, text(raw['id']))
                content = (topic.id, reference[0])
                if key in seen_codes or content in seen_signatures:
                    row['status'] = 'duplicate'
                else:
                    row.update(status='existing', version_id=reference[1])
                seen_codes[key] = reference[0]
                seen_signatures.add(content)
                continue
            question = prepare(raw, documents)
            sig = signature(question)
            key, content = (topic.id, question.code), (topic.id, sig)
            if (key in codes and codes[key][0] != sig) or (key in seen_codes and seen_codes[key] != sig):
                row.update(status='conflict', issue='Mã câu hỏi đã dùng cho nội dung khác.')
            elif key in seen_codes or content in seen_signatures:
                row['status'] = 'duplicate'
            elif key in codes or content in signatures:
                row.update(status='existing', version_id=codes[key][1] if key in codes else signatures[content])
            else:
                row['status'] = 'ready'
                if confirm:
                    record = Question(id=uuid4(), topic_id=topic.id, code=question.code)
                    version = QuestionVersion(id=uuid4(), question_id=record.id, version=1,
                                              **question.model_dump(mode='json', exclude={'code'}))
                    db.add(record)
                    db.flush()
                    db.add(version)
                    row.update(status='saved', version_id=version.id)
                    counts[code] = counts.get(code, 0) + 1
            seen_codes[key] = sig
            seen_signatures.add(content)
        except ValidationError:
            row['issue'] = 'Kiểm tra nội dung, giải thích, mã câu hỏi và bốn phương án A–D.'
        except ValueError as error:
            row['issue'] = str(error)
    if confirm:
        db.commit()
    return dict(rows=rows, saved_by_topic=counts)
