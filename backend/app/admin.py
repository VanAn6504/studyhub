"""Administrative reads never return chat text, student answers or authentication secrets."""
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import Field, StringConstraints
from sqlalchemy import select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.errors import ApiError
from app.learning_models import Document, DocumentVersion
from app.models import AuthSession, Course, CourseRun, User
from app.rag_models import RagPreparation
from app.rag_workflow import begin
from app.schemas import Code, Input, Password, RegisterInput, Title
from app.security import AuthContext, get_auth, hash_password, utcnow
from app.website_models import Category, CoursePublication


def require_admin(response: Response, ctx: AuthContext = Depends(get_auth)):
    if ctx.user.role != 'admin':
        raise ApiError(403, 'ROLE_FORBIDDEN', 'Chỉ quản trị viên được phép thực hiện.')
    response.headers['Cache-Control'] = 'no-store'
    return ctx


router = APIRouter(prefix='/admin', tags=['admin'], dependencies=[Depends(require_admin)])
Admin = Annotated[AuthContext, Depends(require_admin)]
DB = Annotated[Session, Depends(get_db)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=240)]


class Account(RegisterInput):
    role: Literal['student', 'teacher']


class CategoryForm(Input):
    code: Code
    name: Title
    order_index: int = Field(ge=1, le=9999)


class Decision(Input):
    action: Literal['lock', 'unlock', 'revoke', 'hide', 'restore', 'pause', 'resume', 'retry']
    reason: Reason


class Transfer(Input):
    teacher_id: UUID
    reason: Reason


class Reset(Input):
    password: Password
    reason: Reason


def conflict(message):
    raise ApiError(409, 'ADMIN_CONFLICT', message)


def finish(db, ctx, action, target, reason):
    try:
        db.flush()
        db.execute(text('insert into admin_events(actor,action,target,reason) values (:actor,:action,:target,:reason)'),
                   dict(actor=ctx.user.id, action=action, target=target, reason=reason))
        db.commit()
    except IntegrityError:
        db.rollback()
        conflict('Email hoặc mã đã tồn tại. Hãy kiểm tra lại.')
    return {'message': action + ' thành công.'}


def locked(db, model, key):
    row = db.get(model, key, with_for_update=True)
    if not row:
        raise ApiError(404, 'NOT_FOUND', 'Không tìm thấy dữ liệu.')
    if model is User and row.role == 'admin':
        raise ApiError(403, 'PROTECTED_ACCOUNT', 'Không thể can thiệp tài khoản quản trị.')
    return row


def revoke(db, user):
    db.execute(update(AuthSession).where(AuthSession.user_id == user.id,
               AuthSession.revoked_at.is_(None)).values(revoked_at=utcnow()))


@router.post('/users')
def create_user(body: Account, ctx: Admin, db: DB):
    db.add(User(email=str(body.email), display_name=body.display_name,
                password_hash=hash_password(body.password), role=body.role))
    return finish(db, ctx, 'Tạo tài khoản', str(body.email), 'Giảng viên' if body.role == 'teacher' else 'Sinh viên')


@router.put('/users/{key}/password')
def reset_password(key: UUID, body: Reset, ctx: Admin, db: DB):
    user = locked(db, User, key)
    user.password_hash = hash_password(body.password)
    revoke(db, user)
    return finish(db, ctx, 'Đặt lại mật khẩu', user.email, body.reason)


@router.post('/categories')
def create_category(body: CategoryForm, ctx: Admin, db: DB):
    db.add(Category(**body.model_dump()))
    return finish(db, ctx, 'Tạo danh mục', body.code, body.name)


@router.put('/categories/{code}')
def edit_category(code: Code, body: CategoryForm, ctx: Admin, db: DB):
    item = locked(db, Category, code)
    if body.code != code:
        conflict('Mã danh mục không thể thay đổi.')
    item.name, item.order_index = body.name, body.order_index
    return finish(db, ctx, 'Sửa danh mục', code, f'{item.name} · Thứ tự {item.order_index}')


@router.put('/courses/{key}/owner')
def transfer(key: UUID, body: Transfer, ctx: Admin, db: DB):
    course = locked(db, Course, key)
    teacher = locked(db, User, body.teacher_id)
    if teacher.role != 'teacher' or not teacher.is_active or teacher.id == course.owner_teacher_id:
        conflict('Hãy chọn một giảng viên khác đang hoạt động.')
    old = db.get(User, course.owner_teacher_id)
    course.owner_teacher_id = teacher.id
    course.content_revision += 1
    return finish(db, ctx, 'Chuyển quyền quản lý', f'{course.code} · {old.email} → {teacher.email}', body.reason)


@router.post('/categories/{code}/actions')
def category_action(code: Code, body: Decision, ctx: Admin, db: DB):
    item = locked(db, Category, code)
    if body.action != ('hide' if item.is_visible else 'restore'):
        conflict('Trạng thái danh mục đã thay đổi.')
    if item.is_visible and db.scalar(text("""select exists(select from course_publications
            where category_code=:code or draft->>'category_code'=:code)"""), {'code': code}):
        conflict('Danh mục đang dùng. Chuyển các học phần và bản nháp sang danh mục khác trước khi ẩn.')
    item.is_visible = not item.is_visible
    return finish(db, ctx, 'Hiện danh mục' if item.is_visible else 'Ẩn danh mục', item.name, body.reason)


@router.post('/{section}/{key}/actions')
def act(section: Literal['users','courses','classes','rag'], key: UUID, body: Decision, ctx: Admin, db: DB):
    action = body.action
    if section == 'users':
        user = locked(db, User, key)
        if action == 'revoke':
            label = 'Thu hồi phiên đăng nhập'
        elif action == ('lock' if user.is_active else 'unlock'):
            user.is_active = not user.is_active
            label = 'Mở khóa tài khoản' if user.is_active else 'Khóa tài khoản'
        else:
            conflict('Trạng thái tài khoản không phù hợp.')
        revoke(db, user)
        target = user.email
    elif section == 'courses':
        course = locked(db, Course, key)
        publication = locked(db, CoursePublication, key)
        if not publication.snapshot or action != ('hide' if publication.status == 'published' else 'restore'):
            conflict('Chỉ có thể ẩn hoặc khôi phục bản đã công bố.')
        publication.status = 'hidden' if action == 'hide' else 'published'
        label, target = ('Ẩn học phần' if action == 'hide' else 'Khôi phục học phần'), course.code
    elif section == 'classes':
        run = locked(db, CourseRun, key)
        if (run.status, action) not in [('active','pause'),('closed','resume')] or run.data_origin != 'real':
            conflict('Không thể thay đổi lớp này.')
        run.status = 'closed' if action == 'pause' else 'active'
        run.admissions_revision += 1
        label, target = ('Đóng lớp' if action == 'pause' else 'Mở lại lớp'), run.code
    else:
        version = locked(db, DocumentVersion, key)
        document = locked(db, Document, version.document_id)
        state = locked(db, RagPreparation, key)
        if (action != 'retry' or not state.enabled or state.status != 'failed'
                or document.status != 'published' or version.status != 'ready'):
            conflict('Chỉ xử lý lại nguồn đã được cho phép nhưng gặp lỗi.')
        begin(state)
        label, target = 'Xếp hàng xử lý lại', f'{document.title} · bản {version.version}'
    return finish(db, ctx, label, target, body.reason)


def rows(db, query, **params):
    return [dict(row) for row in db.execute(text(query), params).mappings()]


RAG = """
select v.id, d.title, c.title as course, v.version, v.page_count, v.byte_size,
       case when p.enabled then p.status else 'disabled' end as status,
       p.error_code, p.embedded_chunks, d.status='published' as published, v.storage_key
from document_versions v join documents d on d.id=v.document_id
join courses c on c.id=d.course_id left join rag_preparations p on p.document_version_id=v.id
where v.status='ready' and d.deleted_at is null
order by v.created_at desc
"""


def forecasts(db, origin):
    return [dict(r) for r in db.execute(text("""
    with latest as (
      select distinct on (p.enrollment_id) p.enrollment_id,p.status,p.snapshot,p.computed_at
      from predictions p order by p.enrollment_id,p.cutoff_end_at desc,p.computed_at desc,p.id desc
    )
    select c.id,c.title,c.code,count(*) as total,
      count(*) filter(where p.status='ok' and p.snapshot->>'threshold_exceeded'='true') as high,
      count(*) filter(where p.status='ok' and p.snapshot->>'threshold_exceeded'='false') as low,
      count(*) filter(where p.status='ok') as scored,
      count(*) filter(where p.status='insufficient_data') as insufficient,max(p.computed_at) as updated
    from enrollments e join course_runs r on r.id=e.course_run_id join courses c on c.id=r.course_id
    left join latest p on p.enrollment_id=e.id
    where e.status='active' and r.data_origin=:origin group by c.id order by high desc,c.title
    """), {'origin':origin}).mappings()]


@router.get('/{section}')
def view(section: Literal['overview','users','courses','classes','categories','rag','forecast','audit'], db: DB,
         origin: Literal['real','synthetic']='real', week: Literal['current','previous']='current'):
    if section == 'users':
        return dict(items=rows(db, """
          select u.id,u.display_name,u.email,u.role,u.is_active,u.created_at,
          (select max(created_at) from auth_sessions where user_id=u.id) as last_login,
          (select count(*) from courses where owner_teacher_id=u.id) as owned,
          (select count(*) from enrollments where student_id=u.id and status='active') as enrolled
          from users u order by u.created_at desc"""))
    if section == 'courses':
        return dict(items=rows(db,"""select c.id,c.code,c.title,u.display_name,u.is_active,u.id as teacher_id,
          coalesce(p.status,'hidden') as status,p.snapshot is not null as restorable,
          (select count(*) from topics where course_id=c.id) as topics,
          (select count(*) from course_runs where course_id=c.id) as classes,
          (select count(*) from documents where course_id=c.id and deleted_at is null) as documents,
          (select count(*) from quiz_versions q join topics t on q.topic_id=t.id where t.course_id=c.id and q.status='published') as quizzes
          from courses c join users u on u.id=c.owner_teacher_id left join course_publications p on p.course_id=c.id order by c.title"""),
          teachers=rows(db,"select id, display_name,email from users where role='teacher' and is_active order by display_name"))
    if section == 'classes':
        return dict(items=rows(db,"""select r.id,r.code,r.course_run_start_date,r.status,r.data_origin,r.capacity,
          c.title,u.display_name,u.is_active,count(e.id) as students
          from course_runs r join courses c on c.id=r.course_id join users u on u.id=c.owner_teacher_id
          left join enrollments e on e.course_run_id=r.id and e.status='active'
          group by r.id,c.title,u.id order by r.created_at desc"""))
    if section == 'categories':
        return dict(items=rows(db,"""select g.code as id,g.name,g.order_index,g.is_visible,
          (select count(*) from course_publications p where p.category_code=g.code or p.draft->>'category_code'=g.code) as courses
          from categories g order by g.order_index,g.code"""))
    if section == 'audit':
        return dict(items=rows(db,"""select a.id,a.action,a.target,a.reason,a.created_at,u.display_name
          from admin_events a join users u on u.id=a.actor order by a.id desc limit 500"""))
    settings = get_settings()
    if section == 'forecast':
        return dict(items=forecasts(db,origin), models=rows(db,"""select m.code,m.created_at,
          m.metadata_snapshot->>'feature_set' as features,m.metadata_snapshot->>'threshold' as threshold,
          m.metadata_snapshot->>'target' as target,m.metadata_snapshot->>'cutoff_day' as cutoff,
          count(*) as predictions,max(p.computed_at) as last_used
          from model_versions m join predictions p on p.model_version_id=m.id
          join enrollments e on p.enrollment_id=e.id join course_runs r on r.id=e.course_run_id
          where r.data_origin=:origin group by m.id order by last_used desc""",origin=origin))
    files=rows(db,RAG)
    for item in files:
        item['missing'] = not (settings.pdf_storage_path / item.pop('storage_key')).is_file()
    chat=rows(db,"select status,count(*) as count from chat_turns group by status")
    if section=='rag':
        return dict(items=files, chat=chat, provider=settings.chat_provider,
                    model=settings.gemini_model if settings.chat_provider=='gemini' else None,
                    configured=bool(settings.gemini_api_key) and settings.chat_provider=='gemini',
                    embedding=settings.embedding_model_path.exists(),worker=settings.rag_worker_enabled)
    days = 7 if week=='previous' else 0
    activity=db.execute(text("""
        with dates as (select (now() at time zone 'Asia/Bangkok')::date - :days - n as day from generate_series(0,6) n)
        select day,count(distinct en.student_id) as count from dates
        left join learning_events e on (e.occurred_at at time zone 'Asia/Bangkok')::date=day and e.data_origin='real'
        left join enrollments en on en.id=e.enrollment_id
        group by day order by day"""),{'days':days}).mappings().all()
    return dict(items=[r for r in files if r['missing'] or r['status'] in ('failed','needs_review')],
                activity=[dict(d) for d in activity],risk=forecasts(db,'real'),files=len(files),
                storage=sum(r['byte_size'] for r in files),chat_count=sum(r['count'] for r in chat),
                **rows(db,"""select (select count(*) from users where role='student') students,
                    (select count(*) from users where role='teacher') teacher_count,
                    (select count(*) from courses) courses,
                    (select count(*) from course_runs where status='active' and data_origin='real') classes,
                    (select count(*) from quiz_attempts where status='completed') quizzes,
                    (select count(*) from courses c join users u on c.owner_teacher_id=u.id where not u.is_active) inactive,
                    (select count(*) from courses c where not exists(select from topics t where t.course_id=c.id)) empty_courses""")[0])
