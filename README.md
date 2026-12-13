# StudyHub

Đồ án: **Xây dựng nền tảng Web học tập trực tuyến tích hợp AI dự báo và cá nhân hóa lộ trình học tập**.

Học phần mẫu: **Phát triển ứng dụng di động đa nền tảng**, 5 PDF Flutter/Dart, 8 chủ đề. Mốc báo cáo: 13/12/2026 với giảng viên hướng dẫn và 31/12/2026 báo cáo tổng.

## Trạng thái

Đã có bản nền móng chạy được: FastAPI, React/TypeScript, PostgreSQL, migration, đăng ký/đăng nhập/logout, phân quyền teacher/student, học phần/lớp học, enrollment và 8 chủ đề mẫu. Giảng viên tạo học phần thuộc quyền quản lý, chuẩn bị nội dung dùng chung và mở các lớp học riêng; sinh viên xem học phần của lớp đã đăng ký.

Đã bổ sung upload/xem PDF có phiên bản, gắn khoảng trang vào chủ đề, biên soạn và công bố quiz, lưu/khôi phục/nộp bài và chấm điểm ở server. Trình xem PDF.js ghi log mở tài liệu và trang đang hiển thị; log gắn enrollment, thời gian server và provenance để chuẩn bị dữ liệu cho AI. Giảng viên xem kết quả và số lượt xem trang theo sinh viên.

Đã có lộ trình theo kết quả quiz hiện tại, snapshot có revision và báo cáo cho giảng viên; pipeline OULAD và API/giao diện điểm rủi ro thử nghiệm có cutoff, cache, đặc trưng và giải thích SHAP. Chatbot RAG dùng Gemini, embedding local và nguồn PDF được giảng viên cho phép; tự chuẩn bị nguồn và kiểm tra theo trang. Seed nền móng không tự upload/công bố PDF hoặc quiz nháp. Tài liệu trong `docs/` chỉ có trên máy local, không nằm trong bản clone Git.

## Chạy bằng Docker trên Windows

Yêu cầu: Docker Desktop đã mở và engine sẵn sàng. Tại thư mục repository:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/setup.ps1
```

Script tạo `.env` với bí mật ngẫu nhiên nếu chưa có, build các dịch vụ, chạy migration rồi seed dữ liệu mẫu. Chạy lại giữ nguyên `.env`, tài khoản và dữ liệu đã có. Các port mặc định chỉ lắng nghe trên máy local.

### Kiểm tra mã độc cho tệp upload

PDF mới/thêm phiên bản/thay file và Excel/JSON nhập quiz đều phải qua ClamAV trước khi phân tích hoặc lưu. Preview và xác nhận nhập quiz đều quét file được gửi ở lượt đó. Scanner lỗi, timeout, chữ ký quá cũ hoặc không xác nhận quét hoàn tất sẽ chặn upload với lỗi503; phát hiện mã độc/nội dung bị chặn trả422. Không có chế độ tự bỏ qua scanner. File PDF cũ vẫn được giữ nếu file thay thế bị từ chối.

Docker Compose có service `antivirus` dùng ClamAV1.5, không mở cổng ra host/Internet; backend gửi bytes qua mạng Docker. Cần chừa khoảng3GiB RAM cho scanner. Khi khởi động, scanner cập nhật chữ ký trước khi nhận file; FreshClam tiếp tục cập nhật trong nền, volume `antivirus_signatures` giữ chữ ký. Lần khởi động đầu có thể lâu hơn. Đây là lớp phát hiện mã độc, không bảo đảm mọi file đều an toàn tuyệt đối; file cũ không tự được quét lại hoặc thay đổi.

Backend chạy native cần một `clamd` riêng trong mạng tin cậy: đặt `MALWARE_SCANNER_HOST`, `MALWARE_SCANNER_PORT` (mặc định127.0.0.1:3310). `MALWARE_SCAN_TIMEOUT_SECONDS` mặc định30; `MALWARE_SIGNATURE_MAX_AGE_DAYS` mặc định7. Không public cổng clamd. Cấu hình scanner phải bật chặn vượt giới hạn/quét thiếu, hỗ trợ stream ít nhất100MiB và kiểm soát archive; bản Docker đã có trong `infra/clamav/clamd.conf`.

Kiểm tra vận hành: `docker compose ps antivirus`, `docker compose logs --tail 50 antivirus`, `docker compose logs backend`. Audit `upload_scan` chỉ ghi hash, kích thước, kết quả, thời điểm và phiên bản engine/chữ ký, không ghi nội dung tài liệu/câu hỏi, tên file hoặc API key. Giám sát lỗi cập nhật chữ ký; quá7ngày backend từ chối scan thay vì coi là sạch. Không xóa volume để sửa lỗi cập nhật.

Dashboard giải thích tối đa3 yếu tố dự báo có đóng góp lớn nhất bằng tiếng Việt. Mức ảnh hưởng là điểm trên thang cảnh báo100, không phải phần trăm khả năng trượt hoặc bằng chứng nhân quả. Các gợi ý học tập không thay đổi điểm quiz hay thuật toán và không bảo đảm kết quả; dữ liệu mô phỏng vẫn được gắn nhãn riêng.

- Web: [http://localhost:5173](http://localhost:5173).
- API reference: [http://localhost:8000/api/docs](http://localhost:8000/api/docs).
- Database local: `127.0.0.1:5433`; database `studyhub`. Backend trong Docker kết nối qua tên service `postgres`.

Tài khoản mặc định sau seed:

| Vai trò | Email | Mật khẩu |
| --- | --- | --- |
| Giảng viên | teacher@example.com | Giá trị `BOOTSTRAP_TEACHER_PASSWORD` trong `.env` |
| Sinh viên | student@example.com | Giá trị `DEMO_STUDENT_PASSWORD` trong `.env` |

Email/tên có thể cấu hình bằng các biến cùng nhóm trong `.env` trước lần seed đầu tiên. Seed không đổi mật khẩu của user đã tồn tại. Run thật mặc định bắt đầu ngày seed theo Asia/Bangkok; có thể đặt `COURSE_RUN_START_DATE` trước lần seed đầu tiên.

Kiểm tra và dừng dịch vụ:

```powershell
docker compose ps
docker compose logs --tail 50 backend
docker compose stop
```

Mở lại với `docker compose up -d`. Dữ liệu Postgres và PDF riêng tư nằm trong hai volume `postgres_data`, `pdf_storage`, được giữ khi stop/up. Sau khi sửa mã, dùng script setup hoặc `docker compose up -d --build` để build lại. Migration `0003_guidance` bổ sung snapshot lộ trình, model, prediction và revision của bài làm; giữ dữ liệu hiện có. Sao lưu database và volume PDF cùng nhau; không dùng `docker compose down -v` nếu muốn giữ dữ liệu.

## Phát triển trên máy local

Yêu cầu Python 3.12 và Node 24 cho chế độ local. Chọn đúng Python 3.12 khi tạo virtualenv (ví dụ Windows launcher `py -3.12`); Python mặc định của máy này là 3.14, còn bản đã kiểm chứng dùng môi trường 3.12. Khởi tạo `.env` và PostgreSQL:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/setup.ps1 -EnvironmentOnly
docker compose up -d postgres
py -3.12 -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements-dev.txt
```

Terminal backend:

```powershell
Set-Location backend
.venv/Scripts/python.exe -m alembic upgrade head
.venv/Scripts/python.exe -m app.seed
.venv/Scripts/python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Terminal frontend:

```powershell
Set-Location frontend
npm.cmd ci
npm.cmd run dev
```

Vite proxy `/api` tới backend 8000; cấu hình khác bằng `API_PROXY_TARGET`. Nếu các container backend/frontend đang dùng port 8000/5173, dừng chúng trước khi dùng hai terminal local. Không cần dừng Postgres.

## Kiểm thử

Từ thư mục repository, với Postgres đang chạy và môi trường Python đã cài requirements-dev:

```powershell
backend/.venv/Scripts/python.exe scripts/test_backend.py
```

Runner tự tạo database riêng `studyhub_test`, chạy migration và các ca tích hợp auth/course/PDF/quiz/log/path/prediction. Có thể đặt `TEST_DATABASE_URL` khác nhưng tên database bắt buộc kết thúc `_test`; fixture xóa dữ liệu trong database kiểm thử này trước mỗi ca. PDF và model kiểm thử nằm trong thư mục tạm riêng. Runner/fixture dùng `127.0.0.1` cho PostgreSQL local để tránh độ trễ IPv6 trên Windows.

Build frontend:

```powershell
Set-Location frontend
npm.cmd run build
```

Kiểm thử hồi quy giao diện PDF/lộ trình/chatbot (frontend đang chạy ở port 5173; các API và PDF dùng fixture tổng hợp trong trình duyệt, không ghi database hoặc gọi Gemini):

```powershell
Set-Location frontend
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run test:ui
```

Có thể chạy frontend bằng Docker hoặc `npm.cmd run dev`; kiểm thử dùng ứng dụng React và PDF.js thật. Đổi URL bằng `FRONTEND_URL`; dùng Edge đã cài trên Windows bằng `$env:PLAYWRIGHT_CHANNEL='msedge'`. Ca kiểm tra mở/đóng PDF nhiều lần, chuyển trang, nguồn từ lộ trình/chatbot, log và retry giữ ID, nộp quiz/cập nhật lộ trình, teacher không ghi log sinh viên, số lượng khối và lỗi console. Gửi log PDF chỉ cập nhật danh sách log và trạng thái dự báo liên quan hoạt động; không tải lại lộ trình, danh sách PDF hoặc kết quả quiz.

Kiểm tra hợp đồng đặc trưng OULAD và split (fixture nhỏ, không cần dataset thật):

```powershell
backend/.venv/Scripts/python.exe -m pip install -r ml/requirements-dev.txt
backend/.venv/Scripts/python.exe -m pytest ml/tests -q
```

GitHub Actions có cấu hình test backend với PostgreSQL, build frontend và test hợp đồng ML. Trạng thái chạy CI thực tế xem trong repository GitHub.

## Không gian học phần

### PDF lớn và loại tài liệu

PDF tối đa **100 MiB =104857600 byte/file**, **2000 trang**. Request multipart tối đa102MiB để dành chỗ cho metadata/boundary; Nginx và middleware đếm byte thực, kể cả không có hoặc khai sai Content-Length. Middleware spool xuống file tạm sau1MiB; lưu PDF/hash theo khối64KiB, kiểm tra PDF/mã hóa/trang trước commit. Không đọc cả100MiB vào RAM để tính hash. Upload mới, thêm phiên bản và thay file dùng cùng kiểm tra; thay file chỉ loại bản cũ sau khi bản mới hợp lệ và commit thành công.

Migration `0010_large_pdf` mở rộng constraint và thêm `document_type=textbook|lecture|supplement`, `show_in_learning`. Tài liệu cũ mặc định `lecture`, không tự bật RAG. Loại tài liệu, công bố, liên kết chủ đề, hiển thị thư viện và opt-in RAG là các thuộc tính riêng. Downgrade chặn nếu có file/trang vượt20MiB/500 trang hoặc thiết lập phân loại/hiển thị sẽ mất; không tự xóa/sửa dữ liệu cho vừa giới hạn cũ. Phục hồi bằng backup DB/PDF tương ứng khi cần.

### Website P0 và điều hướng

- Khách: `/`, `/courses`, `/courses/:slug`, `/login`, `/register`, `/help`, `/about`, `/privacy`.
- Sinh viên: `/dashboard`, `/my-courses`, `/enrollments`, `/profile`, `/settings/security`, `/learn/:runId`.
- Giảng viên: `/teaching`, `/teaching/courses`, `/teaching/classes`, `/teaching/requests`, `/teaching/courses/:courseId/overview`, `/teaching/runs/:runId/admissions`, `/teaching/workspace/:courseId`.
- Router History API dùng chung tại `frontend/src/website/navigation.ts`, không thêm dependency. Giữ adapter cho liên kết `#view=...` cũ, Back/Forward, URL sâu và guard khi form/quiz chưa lưu. Nginx và Vite đã có fallback về `index.html`; khi host khác cần cấu hình tương đương cho URL sâu. Không rewrite `/api/` thành HTML.
- Sau đăng nhập, chỉ trở về URL nội bộ hợp lệ; người dùng phải xác nhận tham gia/gửi yêu cầu. Chờ duyệt không giữ chỗ. Sinh viên không tự kích hoạt lại enrollment bị giảng viên vô hiệu.
- Đưa học phần hiện có lên danh mục: **Học phần quản lý → Giới thiệu công khai → lưu nháp → xem trước → công bố**. Trong **Lớp học → Tuyển sinh**, chọn hình thức tham gia, giới thiệu lớp và cửa sổ/chỗ trống. Công bố giới thiệu không công khai PDF/quiz hoặc tự mở tuyển sinh.
- **Tiếp tục học** lưu vị trí điều hướng riêng; tải tổng quan/hồ sơ không tạo log học hay chạy lại mô hình. Tiến độ dựa trên quiz đang công bố; chưa có quiz sẽ hiển thị chưa có dữ liệu.
- Hồ sơ mặc định riêng tư; chỉ sửa tên hiển thị và giới thiệu. Đổi mật khẩu kiểm tra mật khẩu hiện tại và thu hồi tất cả phiên, cần đăng nhập lại. Chưa có dịch vụ gửi email đặt lại mật khẩu. Giới hạn đổi mật khẩu hiện nằm trong tiến trình backend, phù hợp một instance local; nhiều replica cần bộ đếm dùng chung trước khi vận hành thật.

Kiểm thử website tích hợp (đã cài backend dependencies và `npm.cmd ci` trong frontend, PostgreSQL local đang chạy):

```powershell
backend/.venv/Scripts/python.exe scripts/test_website.py
```

Lệnh này chạy cả E2E website và bộ UI hồi quy PDF/quiz/RAG/lộ trình trên cùng phiên bản frontend.

Vite được nâng tối thiểu lên8.3.5 cùng lockfile để nhận bản vá dev server/launch-editor trên Windows ([thông báo của tác giả](https://github.com/vitejs/launch-editor/security/advisories/GHSA-587h-7wmj-h5pm)); không thêm thư viện routing hoặc dependency sản phẩm mới.

Runner tạo database `_test` riêng, migrate/seed với tài khoản sinh riêng, mở FastAPI/Vite tại cổng loopback tạm rồi chạy Playwright. Không đổi dữ liệu thật; database đạt kiểm thử được xóa, database thất bại giữ lại để chẩn đoán (`--keep-db` giữ cả lần đạt). Log/ảnh ở `.local/website-p0/runs/`; `environment.json` tại đó chứa bí mật kiểm thử, không chia sẻ/commit. Windows mặc định dùng Edge đã cài; môi trường khác cần browser Chromium của Playwright. Các ca lỗi mạng/hết phiên được gây lỗi có chủ đích ở trình duyệt; luồng nghiệp vụ chính dùng API/PostgreSQL thật. Kiểm thử này tắt provider chat để không gửi dữ liệu ra ngoài hoặc tiêu quota Gemini; chất lượng mô hình thật phải nghiệm thu riêng.

### API website P0

Migration **0009_website_p0** thêm metadata công khai, yêu cầu tham gia lớp, hồ sơ riêng và vị trí tiếp tục học. Mọi học phần cũ mặc định **hidden**; lớp cũ mặc định **invite_only**, `listed=false`. Migration không công bố học phần, không ghi danh thêm và không thay kết quả/log cũ. Nâng cấp bằng `docker compose up -d --build` hoặc `alembic upgrade head` trong backend. Sao lưu database và PDF cùng nhau trước nâng cấp; downgrade xóa dữ liệu mới của P0 nên cần backup khi phục hồi.

Tất cả endpoint dưới đây dùng prefix `/api/v1` và envelope lỗi/CSRF hiện có:

- Public: GET `/catalog/categories`, `/catalog/courses`, `/catalog/courses/{slug}`. Catalog chỉ trả metadata whitelist của snapshot đã công bố; không dùng API `/courses` riêng tư. Search `q` hỗ trợ tiếng Việt có/không dấu và tìm literal, `category`, `level`, `availability=all|accepting`, `sort=newest|title|relevance`, `limit`1–24 và `offset`; thứ tự phụ ổn định theo ID.
- Owner: GET/PATCH `/teaching/courses/{id}/publication`; POST `/teaching/courses/{id}/publish` và `/hide`. Bản nháp tách snapshot đang công bố. Slug ổn định khi đổi tên. Public metadata không mở quyền PDF, quiz, đáp án, chat, dự báo hoặc danh sách học viên.
- Owner: GET/PATCH `/teaching/runs/{id}/admissions`; cấu hình `enrollment_mode=invite_only|approval|open`, `listed`, `opens_at`, `closes_at`, `capacity`, `expected_revision`. Lớp synthetic không được tuyển sinh/public catalog. Ngày bắt đầu học độc lập cửa sổ nhận đăng ký.
- Student: POST `/course-runs/{id}/join` cho open, `/enrollment-requests` cho approval; body `expected_revision` từ thông tin lớp. Retry trả cùng enrollment/pending request; inactive không tự kích hoạt. Server khóa Course→Run và kiểm tra chỗ/thời hạn; pending **không giữ chỗ**. Invitation bằng email được giữ, có kiểm tra capacity khi cấp/kích hoạt chỗ.
- Student: GET `/me/enrollment-requests`, POST `/me/enrollment-requests/{id}/cancel`. Owner: GET `/teaching/runs/{id}/requests`, POST `/teaching/requests/{id}/decision` (`action=approve|reject`, `reason`). Chỉ owner quyết định; retry cùng quyết định không tạo enrollment mới, không ghi đè trạng thái terminal khác.
- Private: GET/PATCH `/me/profile` chỉ sửa `display_name`, `bio`; email/role chỉ đọc. POST `/me/password` nhận `current_password`, `new_password`, yêu cầu CSRF, giới hạn5 lần/10 phút theo tài khoản, thu hồi mọi phiên và cần đăng nhập lại. Login và đổi mật khẩu khóa cùng user để không cấp phiên bằng mật khẩu cũ sau đổi. Limiter hiện chạy trong một tiến trình local, chưa dùng shared store. Không có email reset giả.
- Student: GET `/me/overview`, `/me/courses` (q/status/limit/offset), GET/PUT `/me/resume`. Tiến độ từ chủ đề có quiz hiện hành đã đạt; chưa có quiz thì percent=null. Resume chỉ lưu vị trí điều hướng, không tạo LearningEvent/đặc trưng AI; đọc lại kiểm tra quyền và fallback nếu PDF/chủ đề cũ bị thu hồi. Teacher: GET `/teaching/overview` chỉ có dữ liệu thuộc owner.

### Thao tác trong giao diện học phần

- **Sinh viên:** Học phần của tôi → Vào học phần → Vào học một chủ đề. Trong chủ đề, chọn **Đọc tài liệu** hoặc **Làm quiz**; PDF và quiz có trang riêng. **Lộ trình & tiến độ** và **Kết quả** nằm trên thanh điều hướng. Nếu đăng ký nhiều lớp của cùng học phần, chọn lớp trước khi học.
- **Trợ giảng:** bấm **Hỏi trợ giảng** trong học phần. Đóng/mở khung chat giữ phiên đang chọn; nguồn trích dẫn mở đúng phiên bản PDF và trang. Luồng này dùng API RAG hiện có.
- **Giảng viên:** Học phần quản lý → **Tạo học phần** hoặc **Quản lý học phần**. Trong **Chủ đề**, thêm/chỉnh tên, mã, mục tiêu, thứ tự và tiên quyết; mỗi chủ đề tập hợp tài liệu và quiz của nó.
- **Tài liệu:** **Thêm tài liệu** mở form upload riêng → lưu nháp → xem PDF/kiểm tra nguồn → công bố. Danh sách chính hiển thị tên, trạng thái và nút công bố/RAG; **Mở tài liệu** xem chi tiết, phiên bản và các trang cần kiểm tra. Có thể chọn chủ đề và khoảng trang khi upload để gắn sau công bố. Nếu tải lại trang trước khi công bố, lựa chọn gắn chưa lưu sẽ mất; dùng **Gắn tài liệu đã công bố** trong chủ đề để gắn lại.
- **Lớp học:** tạo lớp nháp, thêm tài khoản sinh viên theo email, mở lớp, ngừng/kích hoạt lại đăng ký và xem kết quả lớp. Nội dung thuộc học phần; ngày bắt đầu, đăng ký và kết quả thuộc lớp. Nhãn “lớp học” sử dụng thực thể `CourseRun` hiện có, không thêm actor admin.

URL lưu trang học phần/chủ đề/PDF trong pathname và query để hỗ trợ Back và tải lại trang; liên kết hash cũ được chuyển đổi tương thích. Lựa chọn quiz chưa lưu giữ khi chuyển giữa các phần của cùng chủ đề; đổi chủ đề/lớp hoặc đăng xuất yêu cầu xác nhận. Dùng **Lưu bài làm** để lưu lên server trước khi đóng trình duyệt. Log chưa gửi giữ nguyên ID và có nút gửi lại; đổi lớp/đăng xuất phải gửi xong log.

API bổ sung cho không gian giảng viên:

- PATCH `/api/v1/topics/{id}`: cập nhật `{code, title, order_index, objectives}`, giữ ID, tài liệu và quiz; chỉ tăng `content_revision` khi nội dung đổi. Tiên quyết vẫn cập nhật bằng endpoint PUT hiện có.
- GET `/api/v1/course-runs/{id}/enrollments`: danh sách phân trang `{items, total, limit, offset}`; mỗi mục gồm ID đăng ký, ID/email/tên sinh viên và trạng thái. Chỉ giảng viên sở hữu lớp được đọc.

Không cần migration mới cho bố cục này. Việc đổi giao diện không xác nhận độ chính xác dự báo trên sinh viên hoặc khả năng chịu tải RAG nhiều học phần; hai phần đó cần nghiệm thu riêng.

### Chỉnh sửa, xóa tài liệu và chọn số câu quiz

- Trong **Tài liệu**, chọn **Chỉnh sửa thông tin** để đổi mã/tên. Đánh dấu **Thay file PDF — xóa file cũ**, chọn **PDF thay thế** rồi lưu để thay nội dung ngay trong form. File mới phải hợp lệ trước khi file cũ bị xóa. Sau khi thay, tài liệu về nháp, tắt RAG và bỏ liên kết trang cũ; kiểm tra/gắn lại chủ đề/công bố. Có thể dùng **Thêm phiên bản PDF** trong trang chi tiết khi muốn giữ các file cũ thay vì xóa chúng.
- **Xóa tài liệu** yêu cầu xác nhận rồi xóa vĩnh viễn tài liệu và mọi file PDF của nó, gỡ liên kết chủ đề và xóa corpus/embedding/trạng thái RAG. Không có thùng rác/khôi phục. Điểm, quiz và log đã ghi được giữ; nguồn PDF đã xóa/thay không mở được và không tự trỏ sang file mới. Mã tài liệu được dùng lại sau khi xóa.
- Trong **Biên soạn quiz**, nhập JSON đúng cấu trúc `quiz_draft.json`; tối đa 1 MiB, 1000 câu trong file nhiều chủ đề và 100 câu của chủ đề đang chọn mỗi lần nhập. Hệ thống nhập các câu có trong file, bỏ qua mã đã tồn tại và tự chọn các câu thuộc lần nhập đó. File cần có đủ câu cho chủ đề; không tự sinh thêm câu hỏi.
- Tích từng câu hoặc dùng ô **Chọn tất cả câu** để chọn và bỏ chọn hàng loạt. Dấu gạch trong ô cho biết đang chọn một phần ngân hàng. Ngân hàng trên 100 câu có lựa chọn **Chọn 100 câu đầu**. Mỗi quiz hỗ trợ **3–100 câu**. Tạo nháp → kiểm tra câu hỏi/đáp án/nguồn → xác nhận → công bố.

API quản lý tài liệu (chỉ chủ sở hữu học phần; thao tác ghi yêu cầu CSRF):

- PATCH `/api/v1/documents/{id}` nhận `code`, `title`, `status`; mã trùng trả 409. Giữ ID và các phiên bản PDF.
- PUT `/api/v1/documents/{id}/file` nhận multipart `code`, `title`, `file`: thay PDF và metadata trong một giao dịch, xóa các file cũ sau commit; file không hợp lệ không thay đổi tài liệu cũ. Giữ ID tài liệu, tạo ID phiên bản mới.
- DELETE `/api/v1/documents/{id}` trả 204, xóa bản ghi tài liệu, bỏ mapping/corpus và các file PDF. ID không còn tồn tại trả 404. Không còn endpoint khôi phục hoặc danh sách thùng rác.

Cần migration **0008_permanent_documents**: cho phép phiên bản mất liên kết tài liệu đã xóa để giữ khóa tham chiếu của log/quiz, và thêm hàng đợi dọn file. Chỉ giữ metadata phiên bản lịch sử, không giữ PDF hoặc corpus để khôi phục. Tác vụ dọn file chạy sau commit; nếu ổ lưu trữ tạm bị khóa thì giữ yêu cầu và thử lại ở lượt dọn kế tiếp hoặc khi backend khởi động. Migration không tự xóa tài liệu đã có. Chạy `docker compose up -d --build` hoặc `alembic upgrade head` trước khi khởi động backend. Sao lưu database và volume PDF cùng nhau; sau khi đã xóa vĩnh viễn, muốn quay lại dữ liệu cũ phải khôi phục cả hai từ backup.

## Lộ trình cá nhân hóa

Sinh viên vào học phần → **Lộ trình & tiến độ** để xem **Bước học tiếp theo**. Bài hoàn thành mới nhất của quiz đang công bố xác định `weak`/`mastered`; chưa làm là `not_assessed`, chưa có quiz đủ câu là `not_available`. Quy tắc `path_rules_v1` ưu tiên chủ đề yếu, thêm tiên quyết chưa đạt trước, rồi chủ đề chưa đánh giá. Tiên quyết chưa có quiz tạo cảnh báo nhưng không khóa học.

Mỗi snapshot lưu revision, phiên bản nội dung, ID bài làm đầu vào, trạng thái/điểm, lý do và liên kết PDF/quiz. Nộp bài tạo snapshot trong cùng giao dịch chấm điểm; retry không tạo thêm revision. Quiz/prerequisite/material thay đổi thì GET path cập nhật. Điểm rủi ro không điều khiển thứ tự lộ trình.

- GET `/api/v1/course-runs/{id}/learning-path`: snapshot của student đang enroll, kể cả run closed/synthetic.
- GET `/api/v1/course-runs/{id}/report`: owner teacher xem lịch sử và trạng thái/lộ trình hiện tại của từng sinh viên.

## Huấn luyện và cài mô hình dự báo

Lấy bản CSV ZIP gốc của [OULAD, UCI dataset 349](https://archive.ics.uci.edu/dataset/349/open+university+learning+analytics+dataset), giấy phép CC BY 4.0, lưu tại `ml/data/oulad.zip` (không giải nén cũng chạy được). Dataset, report và artifact được Git ignore; clone mới cần lấy dataset và huấn luyện lại:

```powershell
backend/.venv/Scripts/python.exe -m pip install -r ml/requirements.txt
backend/.venv/Scripts/python.exe ml/train_oulad.py
backend/.venv/Scripts/python.exe -m pytest ml/tests -q
docker compose up -d --build
```

Pipeline tính A/B ở ngày 28/42, baseline prior/Random Forest/XGBoost (12 thí nghiệm), giữ cả sinh viên không có hoạt động/điểm. Fail=1, Pass/Distinction=0; Withdrawn bị loại và đếm riêng. Cùng split khoảng 60/20/20 theo **id_student**, không trùng người giữa train/validation/test; median imputer chỉ fit train. Model/feature set triển khai ở ngày 42 và ngưỡng được chọn bằng Fail-F1 trên validation, rồi mới đánh giá test. Không refit bằng test. Các tham số và seed được cố định trong code/báo cáo.

`ml/artifacts/current/` chứa `model.joblib`, `manifest.json`, `evaluation.json`, `split.csv` và feature CSV ở hai cutoff. Report có Precision/Recall/F1 lớp Fail, confusion matrix, ROC-AUC, Brier/reliability, độ phủ và kết quả từng module/presentation. Manifest có feature order/schema, mapping lớp, threshold, dataset/model hash, preprocessing và phiên bản thư viện. Có thể chạy lại với `--output ml/runs/<ten-thi-nghiem>` để đối chiếu. Các split chưa kiểm chứng khả năng tổng quát hóa sang presentation hoàn toàn mới; điểm chưa hiệu chỉnh xác suất và chưa xác nhận trên StudyHub.

Docker mount `ml/artifacts` vào `/models` ở chế độ đọc. Local dùng `ml/artifacts/current` hoặc `MODEL_ARTIFACT_PATH`. API kiểm tra hash/schema/cutoff/phiên bản thư viện trước khi nạp. **Joblib chỉ dành cho artifact do quản trị viên tự huấn luyện và quản lý**, không dùng file tải lên hoặc model nhận từ nguồn không tin cậy. Mã pipeline/dependency được commit; artifact/dataset cần sao lưu riêng. Định dạng serialization phụ thuộc phiên bản thư viện; xem [hướng dẫn model persistence của scikit-learn](https://scikit-learn.org/1.7/model_persistence.html).

### Đánh giá theo yêu cầu và lịch quiz

Trong **Lộ trình & tiến độ** của lớp thật, **Cập nhật đánh giá** làm mới nhịp học 7 ngày, lịch quiz, bước học ưu tiên và điểm rủi ro thử nghiệm. Phần nhịp học tính ngày hiện tại cùng 6 ngày lịch trước đó theo múi giờ lớp. Lượt xem được ghi nhận đến lúc cập nhật. Mở trang chỉ đọc trạng thái dự báo hiện có.

Giảng viên vào **Lớp học → Lịch quiz** để đặt, sửa hoặc bỏ hạn của quiz công bố, theo giờ địa phương của lớp. Hạn gắn với phiên bản quiz. Khi thay phiên bản, lịch cũ và bài đã nộp vẫn đối chiếu được. Phiên bản mới cần hạn riêng. Hạn dùng để theo dõi tiến độ, tính theo lần nộp hoàn tất đầu tiên của đúng phiên bản. Lịch phân biệt nộp đúng hạn, nộp muộn và quá hạn chưa nộp. Trong vòng 72 giờ trước hạn, quiz chưa nộp được ghi là sắp đến hạn.

Migration `0012_class_progress` bổ sung bảng hạn quiz và lưu định danh tài liệu trên phiên bản để đếm tài liệu nhất quán qua các lần thay PDF. Dữ liệu cũ mặc định chưa có hạn. Với phiên bản đã mất liên kết do bị xóa trước migration, thống kê lịch sử dùng ID phiên bản vì không còn ID tài liệu gốc. Sao lưu PostgreSQL và PDF trước khi nâng cấp.

```powershell
backend/.venv/Scripts/python.exe ml/train_engagement.py
backend/.venv/Scripts/python.exe -m pytest ml/tests -q
docker compose build
docker compose run --rm migrate
docker compose up -d backend frontend
```

`ml/train_engagement.py` xây dữ liệu ngày 0–41 từ `studentVle`, giữ các trường hợp đã ghi danh nhưng chưa hoạt động, và tách tập theo `id_student`. Logistic Regression và XGBoost được so sánh trên validation. Mô hình, ngưỡng tối đa F1 của lớp Fail và giai đoạn phục vụ (ROC-AUC validation ≥ 0,55) được chốt trước đánh giá test. `evaluation.json` lưu chỉ số từng giai đoạn và độ phủ.

Artifact riêng ở `ml/artifacts/engagement/` hoặc `ENGAGEMENT_ARTIFACT_PATH` khi chạy trực tiếp, mount Docker mặc định `/models/engagement`. Endpoint GET/POST `/api/v1/course-runs/{id}/engagement-forecast` chỉ phục vụ lớp thật. POST dùng Origin + CSRF và tính theo **ngày lịch đã hoàn tất gần nhất**, độc lập với thống kê cập nhật trong ngày. Kết quả được lưu theo enrollment, phiên bản model và mốc chốt. Nếu ngoài dải, chưa hoàn tất ngày đầu hoặc model lỗi, điểm là null. Kết quả OULAD chưa được hiệu chỉnh xác suất hay xác nhận trên sinh viên StudyHub.

### Cửa sổ ngày 42 và lớp demo

- POST `/api/v1/course-runs/{id}/predictions`: student, body rỗng `{}` hoặc không body; cần Origin + CSRF; không nhận feature/score/model path từ client.
- GET `/api/v1/course-runs/{id}/prediction`: lấy snapshot đã lưu, không tự chạy model; chưa có trả `not_computed`.
- GET `/api/v1/course-runs/{id}/learning-activity`: sinh viên có enrollment active xem ngày có đọc và lượt xem trang từ ngày bắt đầu lớp tới thời điểm hiện tại, theo múi giờ và nguồn dữ liệu của lớp. Trả tiến độ cửa sổ theo ngày lịch và lối chuyển tới lớp demo đủ điều kiện hoặc lớp thật. API chỉ đọc, tách khỏi snapshot đặc trưng ngày 42. Trong **Lộ trình & tiến độ**, số chủ đề đã đánh giá và đã đạt lấy từ quiz hiện hành trong lộ trình.
- Cửa sổ **ngày 0–42**, tức 43 ngày lịch từ midnight ngày bắt đầu run trong timezone của run. Chỉ tính event trước `cutoff_end_at`, `received_at` cũng trước cutoff và provenance khớp run; quiz theo `graded_at`. Không lấy day43 trở đi.
- Model lấy **lần chấm đầu tiên mỗi topic** trong cửa sổ, không tăng assessment_count theo retake/quiz version. Không có điểm là NULL rồi impute bằng median train. Path dùng bài mới nhất của current version, khác mục đích với feature model.
- `not_ready`: chưa hết cửa sổ; `insufficient_data`: model hợp lệ nhưng không có page_view; cả hai có risk_score=NULL. Model thiếu/hash/schema/version sai trả 503 `MODEL_UNAVAILABLE`. `ok` lưu snapshot bất biến, cache theo enrollment/model/cutoff. Ngày bắt đầu/timezone bị khóa khi có attempt/event/prediction.
- Giao diện ghi **điểm rủi ro thử nghiệm**, `transport_status=unvalidated`, `calibration_status=uncalibrated`. SHAP tính chính xác các coalition của 3/6 feature với 8 background cố định từ train; tổng đóng góp + mốc nền = điểm raw probability. Đóng góp không phải quan hệ nhân quả. OULAD click và page_view StudyHub khác thang đo/ngữ nghĩa.

### Lượt học mô phỏng để demo ngay

Sau khi teacher đã công bố ít nhất một PDF trong học phần, quản trị viên có thể tạo riêng `ML_DEMO_42` cho tài khoản student có sẵn:

```powershell
docker compose exec -T backend python -m app.seed_prediction_demo --course-code MACHINE_LEARNING --student-email student@example.com
```

Đổi mã trong lệnh nếu bản cài dùng mã học phần khác. CLI tạo lớp synthetic đóng và riêng tư, bắt đầu 60 ngày trước, với 3 lượt xem trang mô phỏng vào ngày 0/2/42. Chạy lại giữ nguyên sự kiện đã có. Trong **Lộ trình & tiến độ** của lớp thật, chọn **Xem bản demo dự báo**, rồi bấm **Tính dự báo** ở `ML_DEMO_42` để xem điểm và giải thích của model ngày 42. Nút **Quay lại lớp thật** ưu tiên lớp cùng học phần. Demo chỉ đọc tài liệu đã công bố và thử dự báo.

## Chatbot RAG từ PDF

Giảng viên upload PDF nháp, xem trước rồi bấm **Công bố và dùng cho trợ giảng** ngay trên thẻ phiên bản PDF. Một thao tác công bố tài liệu và cho phép phiên bản đó làm nguồn; hệ thống tự trích văn bản, lọc trang có cảnh báo và tạo embedding trong nền. **Chỉ công bố PDF** vẫn có sẵn để phát tài liệu mà chưa bật nguồn mới cho chatbot. Trạng thái hiển thị **Đang chuẩn bị nguồn**, **Sẵn sàng**, **Có trang cần kiểm tra**, lỗi hoặc **Đã tắt**. Không cần thao tác trích/duyệt từng đoạn/lập chỉ mục trong luồng chính.

**Cho phép tài liệu** khác với **giảng viên đã kiểm tra trang**. Các đoạn mới vẫn giữ review_status=pending; auto_eligible ghi riêng điều kiện sử dụng tự động, không giả mạo reviewed_by/reviewed_at. Trang đầu nghi là bìa, mục lục, ít chữ, trích lỗi hoặc phiên chép chưa kiểm tra bị giữ lại. Trang có ảnh nhưng trích đủ chữ được dùng theo chế độ **chỉ dùng phần chữ**, không tự hiểu nội dung ảnh; mã nguồn chỉ nằm trong ảnh vẫn cần bản phiên chép. Logo/ảnh trang trí không khiến giảng viên phải duyệt mọi slide. Bộ lọc có thể loại nhầm/bỏ sót, không chứng minh nội dung đúng.

Mở **Kiểm tra nguồn** trên phiên bản để xem **Chỉ hiện trang cần kiểm tra**, chọn trang, **Đối chiếu PDF trang …** xem PDF cạnh văn bản rồi **Đã đối chiếu, cho phép trang** hoặc **Loại trang khỏi trợ giảng**. Cần bật nguồn trước khi lưu quyết định. Có thể bỏ bộ lọc để xem nguồn tự động và trang đã kiểm tra. Trang ảnh/thiếu chữ: thêm bản phiên chép (20–3500 ký tự) → **Lưu phiên chép và cho phép trang**; đoạn cũ giữ nguyên text/hash và được loại, đoạn mới được ghi riêng. Hệ thống tự cập nhật embedding sau quyết định theo trang. OCR local do giảng viên chủ động chạy và đối chiếu, không tự duyệt nguồn. **Tắt trợ giảng cho bản này** ngừng sử dụng nguồn và ẩn câu trả lời/trích dẫn liên quan trong lịch sử, nhưng PDF vẫn công bố và xem được. Lưu trữ PDF cũng thu hồi nguồn. Không đưa ngân hàng đáp án quiz vào corpus.

Corpus chia đoạn trong từng trang, giữ ID/version/trang 1-based và hash, không ghi đè hoặc nhân đôi khi thử lại. Migration `0006_rag_workflow` giữ corpus/review/chat cũ, thêm auto_eligible=false và trạng thái chuẩn bị theo phiên bản. Nguồn đã duyệt của luồng cũ tiếp tục hoạt động; chưa tự bật các đoạn pending cũ. Phiên bản PDF mới cần được bật riêng. Retrieval v1 dùng **embedding đa ngôn ngữ local + BM25**, chỉ lấy nội dung đã kiểm tra hoặc đủ điều kiện tự động trong PDF đã công bố của học phần đang enroll, nguồn không bị tắt và đã chuẩn bị xong; tối đa 4 đoạn. Các thuật ngữ như LayoutBuilder phải xuất hiện trong nguồn. Kiểm tra ID/quote không tự chứng minh mọi diễn giải của mô hình đúng.

### Gemini API và embedding local

Phần sinh câu trả lời dùng **Google Gemini API** theo đề cương. Mặc định chọn `gemini-3.5-flash-lite`; có thể đặt `GEMINI_MODEL` bằng model hỗ trợ structured output còn khả dụng trong project Google AI Studio. Xem [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output) và [bảng giá/free tier](https://ai.google.dev/gemini-api/docs/pricing). Dòng 2.5 bị hạn chế với project mới theo [danh sách model của Google](https://ai.google.dev/gemini-api/docs/models); mặc định 3.5 đã kiểm tra khả dụng. Quota/điều kiện free tier phụ thuộc tài khoản và có thể thay đổi; backend không tự chuyển model hoặc bật gói trả phí. Gemini chỉ nhận câu hỏi + tối đa 4 đoạn nguồn đủ điều kiện; không gửi cả PDF, tài khoản/điểm sinh viên, vector hay ngân hàng quiz. Theo bảng giá Google, dữ liệu free tier có thể được dùng để cải thiện sản phẩm; chỉ dùng tài liệu phù hợp với chế độ này.

**Embedding chạy CPU trên máy**, dùng checkpoint có sẵn [intfloat/multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small), giấy phép MIT, ONNX quantized INT8 (~118 MB + tokenizer ~17 MB). Revision cố định `614241f622f53c4eeff9890bdc4f31cfecc418b3`; không train. Tokenizer giới hạn 512 token, tiền tố `query: `/`passage: `, mean pooling theo attention mask và chuẩn hóa L2 thành 384 chiều. Script tải file từ tác giả, đối chiếu digest nguồn, lưu manifest/hash; backend kiểm tra hash trước khi nạp. Không gọi API embedding, không tự tải model trong request và không cần PyTorch/GPU.

```powershell
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
backend/.venv/Scripts/python.exe scripts/prepare_embeddings.py
```

Weights/manifest nằm tại `.local/embedding/`, bị Git ignore, Docker mount read-only vào `/embedding`. Clone máy mới cần chạy script; artifact không nằm trong image/Git. Local dùng mặc định đường dẫn trên hoặc `EMBEDDING_MODEL_PATH`; đường dẫn tương đối tính từ repository root.

Điền **chỉ trong .env local** (key không đưa vào source/frontend/Git hoặc URL/log):

```dotenv
CHAT_PROVIDER=gemini
GEMINI_API_KEY=<key riêng của bạn>
GEMINI_MODEL=gemini-3.5-flash-lite
CHAT_TIMEOUT_SECONDS=45
```

```powershell
docker compose up -d --build
```

Chưa có key, provider lỗi hoặc trả JSON/citation không hợp lệ => 503 `CHAT_UNAVAILABLE`; quota 429 từ Google => 503 `CHAT_QUOTA_EXCEEDED`. Model không khả dụng (Google 404) => 503 `CHAT_MODEL_UNAVAILABLE`, cần kiểm tra `GEMINI_MODEL`. Không tự retry API để tránh tiêu thêm quota. Có thể đặt `CHAT_PROVIDER=disabled` để tắt sinh câu trả lời; PDF/quiz/lộ trình vẫn hoạt động. REST gọi `generateContent` tại domain Google cố định, gửi key bằng header, JSON output, không tools/search grounding và không streaming. Khi Gemini gộp xuống dòng của PDF, server chỉ cho phép khác biệt khoảng trắng rồi lấy lại đoạn nguyên văn liên tục từ nguồn để hiển thị; chữ, dấu câu và thứ tự phải khớp, excerpt tối đa 600 ký tự.

Embedding tự tạo khi bật nguồn và sau khi kiểm tra trang. Vector/mã model lưu PostgreSQL, gắn đoạn/version/trang/hash; thử lại không nhân đôi. Migration **0011_rag_jobs** thay tác vụ request bằng hàng đợi PostgreSQL bền vững, checkpoint theo trang và lease/generation. Worker mặc định chạy trong backend; advisory lock giới hạn **một job CPU trên mỗi database**, kể cả khi có nhiều instance. Không thêm Redis/Celery. Process mất kết nối sẽ giải phóng khóa; worker tiếp theo nhận job processing bị ngắt và tiếp tục từ checkpoint, không cần đợi10 phút. Tiến độ trích chữ/tổ chức nguồn/chuẩn bị tìm kiếm được đọc từ dữ liệu đã commit, không dựng phần trăm. `needs_review` là sẵn sàng một phần: chỉ trang đã đủ chất lượng và đã lập chỉ mục mới được dùng; trang scan/ít chữ không được coi là đã OCR. Lỗi model/vector giữ trạng thái failed để sửa cấu hình/thử lại; PDF vẫn đọc được. Mỗi đợt ghi xác nhận lại quyền, generation và lease; tắt/xóa/thay/thu hồi nguồn không bị worker cũ bật lại.

Cấu hình `RAG_WORKER_ENABLED=true`, `RAG_POLL_SECONDS=1`, `RAG_PAGE_BATCH_SIZE=8` (1–16), `RAG_EMBEDDING_BATCH_SIZE=8` (1–16). Một đợt trích tối đa8 trang mặc định, một batch vector8 phần; mỗi trang tối đa30000 ký tự/10 phần. Trang quá dày chữ được giữ với cảnh báo để giảng viên kiểm tra thay vì chặn upload; corpus giới hạn22000 phần/phiên bản. Trạng thái queued/processing/ready/needs_review/failed/cancelled và checkpoint được lưu DB. Có thể tắt worker trong web process và chạy `python -m app.rag_worker` từ backend với cùng cấu hình DB/PDF/model; không cần hạ tầng khác. Dừng bình thường trả job dang dở về queued; crash được tiếp tục khi worker nhận lại. Downgrade0011 chặn nếu còn job dang dở/cancelled, phạm vi đã chọn hoặc ngữ cảnh chat sẽ mất; không tự xóa dữ liệu. Sao lưu DB/PDF cùng nhau trước migration.

API owner bổ sung: PUT `/api/v1/document-versions/{id}/rag/scope` nhận `expected_generation` và `ranges` (tối đa100 khoảng `{page_start,page_end,topic_id?,label?}`); ranges rỗng dùng toàn bộ. Topic/chương là tùy chọn do giảng viên xác nhận, không phải chương doLLM đoán và không tự đổi mapping bài giảng. POST `/rag/retry` thử lại nguồn đang bật; POST `/rag/cancel` tương đương tắt nguồn và hủy job. API trạng thái trả progress thực, generation và phạm vi; GET `/rag/pages` phân trang, frontend chỉ tải10 trang mỗi lần. Endpoint corpus/index cũ chỉ phục vụ PDF nhỏ (<=32 trang và<=20MiB); tài liệu lớn phải dùng hàng đợi để tránh xử lý cả sách trong request.

Truy xuất quét nguồn **đúng học phần/ACL** theo lô128 phần, giữ tối đa128 ứng viên để trộn cosine + BM25 RRF; tối đa4 đoạn được gửi Gemini, không gửi cả cuốn sách. Ngưỡng cosine0.72 là tham số thử nghiệm, không phải xác suất đúng. Chủ đề đang mở và loại giáo trình chỉ là tín hiệu ưu tiên nhẹ khi nội dung có liên quan; không giới hạn nguồn vào slide/chủ đề. `topic_id` tùy chọn trong message được xác thực thuộc học phần và nằm trong idempotency của lượt hỏi. Lịch sử/đáp án được kiểm tra lại chỉ các nguồn citation, thu hồi thì ẩn câu trả lời/citation cũ. Đổi loại/ẩn thư viện không tự thu hồi PDF hoặc bật RAG; công bố/ACL/nguồn là các thuộc tính riêng.

### Nhịp học và lộ trình kỹ năng

API `POST /api/v1/course-runs/{id}/predict-pace` là alias của engagement forecast, giữ ACL/CSRF và cutoff hiện hành. Response có `predicted_score = 1 - risk_score`, ba mức ON_TRACK/MODERATE/NEEDS_ACCELERATION tại 0.8/0.5; đây là điểm thử nghiệm chưa hiệu chỉnh, không phải mastery hoặc cam kết đạt học phần. `shap_explanation` đảo dấu SHAP rủi ro và chọn tối đa 3 yếu tố tăng/3 giảm, tính bằng điểm trên thang 100. Không có model/dữ liệu phù hợp thì không tạo điểm giả.

`GET /api/v1/course-runs/{id}/adaptive-pathway` và learning-path v2 trả ba tầng kỹ năng; tầng mở rộng để trống khi chưa có nội dung enrichment được cấu hình. Skill chưa đủ bằng chứng giữ trạng thái riêng. Quiz ngắn dùng `POST /course-runs/{id}/skills/{skill_id}/practice` với `request_key`, lấy đúng 3 câu hỏi khác nhau gắn kỹ năng trong quiz đang công bố; submit tại `/course-runs/{id}/skill-practices/{practice_id}/submit` với `answers` theo question-version ID. Server chấm, lưu bằng chứng có provenance, chống trùng; kết quả không thay điểm quiz chủ đề. Cần migration `0015_skill_practice` sau `0014_tutor_context`; chưa tự áp lên DB thật. Downgrade chặn nếu có bài luyện tập, cần phục hồi backup phù hợp. Chat hỗ trợ `skill_id` cùng topic/PDF/page; server xác định và kiểm tra khoảng trang theo mapping hiện hành, không nhận khoảng trang tự do từ client.

### Sử dụng và hợp đồng

- Teacher: GET `/api/v1/document-versions/{id}/rag` đọc trạng thái; POST cùng `/rag/enable` công bố/cho phép và chuẩn bị (202, idempotent khi đang xử lý/đã sẵn sàng); POST `/rag/disable` thu hồi nguồn; GET `/rag/pages?needs_review_only=true&limit=...&offset=...`; PATCH `/rag/pages/{pdf_page}` nhận `{revision,action:allow|exclude,transcription?}`, revision fingerprint của cả trang, conflict 409. Thao tác trang khi nguồn đang xử lý trả 409. GET `/api/v1/document-versions/{id}/content` là preview riêng của owner teacher. API corpus/chunk/index cũ giữ để tương thích, không còn là luồng giao diện chính.
- Student: POST/GET `/api/v1/course-runs/{id}/chat-sessions`; POST `/api/v1/chat-sessions/{id}/messages` nhận `{message,request_key,topic_id?,document_version_id?,pdf_page?}` với UUID và tối đa 2000 ký tự. Nếu gửi trang PDF thì phải gửi cả version và số trang 1-based; server xác minh đúng học phần, PDF đã công bố và trang tồn tại. Không nhận role/system_prompt/model/citations/lịch sử/tên nguồn từ client. GET cùng `/messages` trả các lượt hội thoại (`question,answer,status,citations`, context PDF khi được gửi), có phân trang. Legacy messages vẫn tương thích.

Trợ giảng dùng chủ đề và trang PDF đang đọc, kèm tối đa hai lượt hỏi đáp gần nhất của cùng hội thoại nếu citation, phiên bản và quyền nguồn vẫn hợp lệ. Chỉ nguồn RAG hiện hành được dùng làm chứng cứ; câu trả lời cũ chỉ giúp hiểu câu hỏi tiếp. Gemini nhận tối đa 4 đoạn tài liệu (tối đa 14.000 ký tự), tối đa 2 câu hỏi lịch sử × 500 ký tự và 2 câu trả lời đã được kiểm chứng × 1.000 ký tự; câu trả lời cũ chỉ được gửi khi các chunk citation của nó cũng nằm trong context hiện tại. Course title, chủ đề và tên/version/trang đọc được xác minh server; không gửi email, user/run/enrollment ID, điểm hoặc quiz bank. Missing context có thể được lưu thành `needs_clarification` không gọi model; thiếu chứng cứ sau retrieval là `insufficient_sources`. Lượt cũ không có context vẫn đọc được.
- Gửi lại cùng request_key và câu hỏi trả cùng lượt hỏi đáp; key dùng cho câu khác trả 409. Provider lỗi lưu `provider_error`, retry cùng key cập nhật lượt đó. Một enrollment chỉ có một câu hỏi đang xử lý; pending quá thời gian lease cho phép thử lại, generation ID chặn kết quả cũ ghi đè. Tối đa 8 lượt hỏi mới/phút.
- Run real/active mới được tạo phiên/gửi câu hỏi; closed/synthetic chỉ đọc lịch sử. API kiểm tra lại enrollment/run và nguồn sau khi provider trả lời; không giữ transaction/khóa DB trong lúc gọi mô hình.
- Không đủ nguồn trả `insufficient_sources`, citations rỗng. Provider mất kết nối, JSON sai schema hoặc dẫn ID/quote không thuộc nguồn trả 503. Quote phải là đoạn nguyên văn liên tục trong chunk; trang/version/title được lấy từ server. Nội dung PDF là dữ liệu không đáng tin trong prompt, không có quyền đổi phân quyền hoặc gọi tools. Câu trả lời hiển thị dạng văn bản, không chạy HTML/model instructions.

Kiểm thử `scripts/test_backend.py` bao gồm PostgreSQL, PDF và HTTP server local giả lập hợp đồng Gemini và encoder fixture nhỏ. Fixture này **không phải nghiệm thu chất lượng LLM thật**. Trước demo, cấu hình Gemini key, bấm công bố/dùng cho trợ giảng, kiểm tra nguồn/câu hỏi mẫu; lưu kết quả/citations riêng tại `.local/` hoặc `docs/`, đối chiếu RAG01–RAG07. Bộ mẫu CH02/36 (`lib`), CH03/22 (Row/Column), CH03/68 (LayoutBuilder); chỉ từ chối SQLite/MethodChannel/Isolate khi corpus được phép thực sự thiếu chứng cứ, không coi bộ 3 trang cũ là đánh giá toàn bộ corpus tự động. Sao lưu PostgreSQL và volume PDF cùng nhau; Git không chứa corpus/chat/runtime.

### Giáo trình lớn và nghiệm thu tích hợp

Giảng viên vào **Học phần → Tài liệu → Thêm tài liệu**, chọn **Giáo trình chính**, **Bài giảng** hoặc **Tài liệu bổ sung**. Tùy chọn **Hiển thị trong thư viện học phần** độc lập với công bố và nguồn trợ giảng. Lưu nháp để xem PDF; chọn **Chỉ công bố PDF** nếu chỉ phát tài liệu hoặc **Công bố và dùng cho trợ giảng** để xếp hàng chuẩn bị nguồn. Trong **Phạm vi nguồn và chương/chủ đề**, mặc định dùng toàn bộ PDF; có thể bỏ chọn để nhập khoảng trang và tùy chọn chương/chủ đề. Gắn nguồn với chủ đề chỉ ưu tiên tìm kiếm; muốn đưa slide vào bài học, dùng phần gắn tài liệu trong chủ đề.

Sinh viên mở **Giáo trình và tài liệu bổ sung** để đọc tài liệu đã công bố; bài giảng gắn chủ đề vẫn xuất hiện trong nội dung học. Trích dẫn mở đúng phiên bản/trang kể cả khi tài liệu không hiện trong thư viện, với điều kiện vẫn được công bố và sinh viên còn quyền học. Tắt trợ giảng không chặn đọc PDF. **Thêm phiên bản PDF** giữ phiên bản cũ và nguồn cũ hợp lệ; **thay file** thu hồi các phiên bản/nguồn trước và đưa tài liệu về nháp. Phiên bản mới không tự bật RAG.

Với bản cài đã có dữ liệu, sao lưu DB và volume PDF cùng nhau trước khi chạy `alembic upgrade head` (local) hoặc build lại toàn bộ bằng `docker compose up -d --build`. Migration0010/0011 giữ phân loại cũ là bài giảng, bật hiển thị thư viện theo hành vi cũ, không tự cho phép nguồn RAG. Không ép downgrade nếu migration báo mất dữ liệu; khôi phục bộ backup DB/PDF tương thích sau khi dừng dịch vụ ghi dữ liệu.

Kiểm thử tích hợp RAG qua Nginx thật, worker thật và model embedding local:

```powershell
backend/.venv/Scripts/python.exe scripts/test_rag_documents.py
```

Yêu cầu Docker Desktop/Postgres đang chạy, môi trường Python dev, `frontend/node_modules` có Playwright và model đã chuẩn bị tại `.local/embedding`. Trên Windows mặc định dùng Edge; có thể đặt `PLAYWRIGHT_CHANNEL` khác. Runner tạo DB `_test`, PDF tổng hợp, bản sao model và container riêng; không ghi vào học phần thật. Bao gồm upload21MiB, phạm vi/chủ đề, citation, thu hồi, scan/phiên chép, thiếu model/thử lại và responsive/bàn phím. HTTP Gemini được giả lập trên loopback, không dùng key thật hoặc gửi PDF ra Google; đây là kiểm thử hợp đồng/luồng, không chứng minh chất lượng sinh câu trả lời. Bằng chứng nằm tại `.local/pdf-rag-20261030/runs/`; DB thành công được xóa, DB thất bại giữ lại để chẩn đoán. `--skip-build` chỉ dùng khi image khớp mã nguồn hiện tại.

## Không gian học và trình đọc

Trong học phần, dùng sidebar **Tổng quan học phần / Nội dung học phần / Giáo trình và tài liệu bổ sung / Lộ trình & tiến độ / Kết quả**. Có thể thu gọn sidebar; mobile mở **Điều hướng học phần** dưới dạng drawer. Các thao tác cấu hình/làm mới nằm trong **Tùy chọn học phần**. Mở trợ giảng bên cạnh nội dung trên desktop; mobile chuyển giữa tài liệu và hội thoại. Hội thoại và câu hỏi đang nhập được giữ khi đóng panel hoặc xem citation; dùng **Trở lại hội thoại** sau khi xem nguồn.

Viewer mặc định **Từng trang + Vừa trang** cho bài giảng, **Cuộn liên tục + Vừa chiều rộng** cho giáo trình/bổ sung; nhớ lựa chọn theo tài khoản/lớp/loại tài liệu trên trình duyệt. Nhập số trang rồi Enter, chọn mục lục thật hoặc danh sách trang khi PDF không có outline; có zoom, vừa chiều rộng/vừa trang, tìm văn bản bằng Enter/Tìm, chế độ tập trung và fullscreen nếu trình duyệt hỗ trợ. Trang PDF tính từ1, có thể khác số in trên sách. Lớp chữ cho phép chọn/copy; tìm kiếm chỉ dựa vào lớp chữ gốc của PDF; phiên chép OCR không sửa PDF gốc. Vị trí cục bộ tách tài khoản/lớp/phiên bản; resume server hiện có tiếp tục lưu trang gần nhất. Vị trí đọc và số lượt xem không chứng minh đã hiểu bài.

Chỉ trang đã render và nhìn thấy ổn định500ms mới ghi hoạt động; preload không ghi lượt xem. Chế độ cuộn chỉ vẽ các trang gần vùng đọc và giải phóng canvas cũ. Teacher preview không ghi log sinh viên. Quiz có trạng thái lưu, giữ lựa chọn khi lỗi và nút thử lại; xác nhận trước khi nộp. Không đổi ngưỡng đạt, cách chấm hoặc ý nghĩa dữ liệu cũ.

Tìm kiếm chỉ bắt đầu khi xác nhận, có thể dừng; bỏ dấu/hoa thường khi đối chiếu và tô phần chữ tìm được. Giới hạn xử lý:100.000ký tự mỗi trang,10.000kết quả và cache chữ4triệu ký tự. Tài liệu cực dày chữ có thể thiếu kết quả vượt giới hạn; đây không phải OCR. Lựa chọn chế độ/vị trí cục bộ có thể mất khi xóa dữ liệu trình duyệt; resume server vẫn giữ trang gần nhất của lớp.

Runner UI hỗ trợ chọn phạm vi: `scripts/test_website.py --suite workspace` hoặc `--suite website --test-name-pattern "guest search"`; mặc định vẫn là cả hai. Các UI workspace dùng PDF/API fixture, không ghi database thật. Có thể đặt `STUDYHUB_READER_PDF` trỏ giáo trình392trang local để chạy ca reader thực tế trong `frontend/tests/pdf-workspace.test.cjs`; không đưa PDF vào Git.

## Tài liệu để bắt đầu code

1. [Học phần mẫu và kiểm tra nguồn](docs/hoc_phan_mau.md).
2. [Quiz nháp 30 câu](docs/quiz_hoc_phan_mau.md).
3. [Thiết kế dữ liệu và ERD](docs/thiet_ke_du_lieu_mvp.md).
4. [Hợp đồng API và màn hình MVP](docs/hop_dong_api_mvp.md).
5. [Sự kiện học tập và công thức đặc trưng](docs/su_kien_va_dac_trung.md).
6. [Tiêu chí nghiệm thu và thứ tự triển khai](docs/tieu_chi_nghiem_thu_mvp.md).
7. [Khảo sát OULAD trước khi code](docs/khao_sat_oulad_truoc_khi_code.md).

Nội dung để seed nằm tại `content/mobile_multiplatform/course_manifest.json` và `quiz_draft.json`. PDF nguồn local nằm ngoài repository ở thư mục học phần đã cung cấp; chưa đưa tài liệu gốc hoặc bí mật lên Git. Quiz đang draft, cần rà soát trước khi công bố.


## Adaptive Learning v2 — hướng nâng cấp (chưa mặc định đã triển khai)

Mục tiêu nâng cấp: ánh xạ kỹ năng với `Topic`, `QuestionVersion` và khoảng trang `DocumentVersion`; tính trạng thái mastery theo `Enrollment` từ quiz đã chấm; dùng bằng chứng và quan hệ tiên quyết để tạo lộ trình v2 có giải thích; kết nối bước học với PDF/RAG và hiển thị dashboard. Giữ nguyên `path_rules_v1` và snapshot lịch sử, quyền học phần/lớp, idempotency quiz, hai nhánh dự báo OULAD/engagement và giới hạn nguồn RAG. Không coi page view là bằng chứng nắm vững kỹ năng.

**Trạng thái:** đây là mục tiêu phát triển, không phải xác nhận tính năng đã có. Trước khi triển khai, Codex phải kiểm tra code, migration head, `git status` và các test hiện tại. Không giả định tên bảng/file/migration từ kế hoạch. Các phase triển khai và kiểm thử được theo dõi tại `docs/adaptive_learning_v2_progress.md` (file local, không commit theo quy tắc `AGENTS.md`).

**Thứ tự đề xuất:** baseline → skill mapping → mastery → path v2 → tích hợp PDF/RAG → dashboard → hồi quy và đánh giá. Mỗi phase dùng test chọn lọc theo `AGENTS.md`; kiểm tra migration trên DB `_test`. Không tự áp migration lên DB thật hoặc huấn luyện lại model. Khi API, schema hoặc cách chạy thay đổi thực tế, cập nhật README/hợp đồng tương ứng và ghi kết quả test thật.

## Adaptive Learning v2 — mã nguồn và vận hành

Cấu hình được chuẩn bị cho các học phần trong `content/*/adaptive_skills.json`, kèm ngân hàng `adaptive_question_bank.json`. Sau khi sao lưu database, chạy `docker compose exec -T backend python -m app.configure_adaptive` để kiểm tra toàn bộ trong giao dịch rollback. Thêm `--apply` khi được phép ghi cấu hình. CLI bổ sung câu hỏi, kỹ năng, trang PDF và tiên quyết theo mã, kiểm tra chu trình và chạy lại an toàn. Các quiz còn thiếu được tạo ở trạng thái nháp để giảng viên xem lại và công bố.

Bài luyện ba câu ưu tiên câu từng sai, tiếp đến câu chưa có bằng chứng và sau đó các câu đúng đã đánh giá lâu hơn. Tính năng chỉ dùng câu của quiz đang công bố. Màn hình lộ trình hiển thị thứ tự đề xuất và giữ kết quả luyện tập trong workspace, hỗ trợ mở lượt luyện tiếp theo.

Nếu quiz đang công bố chưa đủ ba câu cho từng kỹ năng, CLI chuẩn bị một phiên bản nháp từ ngân hàng cấu hình; không thay quiz công bố hoặc sửa bản nháp có sẵn. Giảng viên cần xem lại nội dung và công bố phiên bản phù hợp trước khi sinh viên luyện các kỹ năng đó.

Đánh giá học tập hiện tại sử dụng kết quả quiz và kỹ năng. Dự báo rủi ro hiển thị điểm gốc và giải thích mô hình, dùng dữ liệu đọc đến hết hôm trước trong phạm vi ngày được artifact hỗ trợ. GET `/api/v1/course-runs/{id}/prediction-history` trả tối đa 20 bản dự báo của enrollment hiện tại. Giao diện chỉ so sánh các mốc dùng cùng model.

Migration `0013_adaptive_skills` thêm kỹ năng, quan hệ tiên quyết, mapping câu hỏi/PDF theo phiên bản và lịch sử mastery. Học phần cũ giữ dữ liệu và lộ trình v1 cho đến khi được cấu hình kỹ năng. Nhiệm vụ phát triển chỉ nâng cấp database `_test`. Trước khi áp dụng bản này vào database đang dùng, cần người vận hành phê duyệt và sao lưu PostgreSQL + PDF tương ứng. Downgrade chặn khi đã có dữ liệu kỹ năng/mastery.

Giảng viên vào **Chủ đề → Biên soạn quiz → Kỹ năng của chủ đề** để tạo/sửa kỹ năng, chọn kỹ năng cần học trước, gắn QuestionVersion và khoảng trang DocumentVersion. Mapping câu hỏi cùng chủ đề; tài liệu cùng học phần; trang bắt đầu từ 1. Phiên bản câu hỏi/PDF mới cần mapping riêng. API kiểm tra quyền chủ học phần, CSRF, chu trình và giới hạn trang. Kỹ năng được tạo trước bước lưu mapping, nên khi mapping lỗi có thể sửa và lưu lại cùng kỹ năng.

Sinh viên xem **Lộ trình & tiến độ → Tiến bộ kỹ năng**. `mastery_rules_v1` dùng ít nhất 3 câu hỏi logic khác nhau đã chấm, tỷ lệ đúng từ 80% để ghi nhận đạt. Chọn lần làm mới nhất trong các QuestionVersion đang mapping. Làm lại cập nhật bằng chứng mới nhất và giữ số câu độc lập; xem PDF chỉ phục vụ hoạt động/đọc tiếp. Snapshot lưu nguồn attempt, quiz item, QuestionVersion, số câu đúng, độ phủ và version thuật toán. Tiêu chí đạt chủ đề vẫn theo quiz hiện hành. Các ngưỡng mastery này là quy tắc thử nghiệm của sản phẩm.

Học phần có kỹ năng dùng `path_rules_v2`, tham chiếu snapshot topic v1 và mastery. Ưu tiên kỹ năng tiên quyết, cần ôn và thiếu bằng chứng, sau đó chủ đề chưa đánh giá. PDF mở đúng version/trang, quyền được kiểm tra lại qua API tài liệu. Trợ giảng ưu tiên ngữ cảnh chủ đề và chỉ truy xuất corpus được phép sẵn có. Mapping kỹ năng không bật nguồn RAG. Hai baseline dự báo ngày 42/engagement tiếp tục độc lập với mastery.

Các endpoint mới đều ở `/api/v1`:

- Teacher: GET `/courses/{course_id}/skills`; POST `/topics/{topic_id}/skills`; PATCH `/skills/{skill_id}` với `{code,title}`; PUT `/skills/{skill_id}/mapping` với `{prerequisite_ids,question_version_ids,materials:[{document_version_id,page_start,page_end}]}`.
- Student: GET `/course-runs/{run_id}/mastery` và `/mastery/history?limit=20&offset=0`; GET `/course-runs/{run_id}/learning-path`, `/learning-path/history` và `/learning-path/{path_id}`. Thêm `?rules_version=path_rules_v1` để đối chiếu lộ trình chủ đề v1. Quyền enrollment hiện tại áp dụng cho cả lịch sử.

Kiểm thử có thể chạy riêng từ root:

```powershell
backend/.venv/Scripts/python.exe scripts/test_backend.py tests/test_adaptive.py tests/test_adaptive_migration.py
backend/.venv/Scripts/python.exe scripts/test_website.py --suite website --test-name-pattern "adaptive skill mapping"
```

Cần đủ câu hỏi đã gắn mapping để đánh giá kỹ năng. Quy tắc mastery và sự phù hợp của lộ trình cần được đánh giá với sinh viên thực tế. Điểm dự báo OULAD/engagement giữ nhãn thử nghiệm và giới hạn chuyển miền đã công bố.

## Hướng triển khai

### Đánh giá đầu kỳ hỗ trợ dự báo kết quả học tập

Source mới có **Lớp học → Đánh giá đầu kỳ** cho giảng viên, chọn 5–10 câu đầu từ quiz
đã công bố. Sinh viên mở mục **Đánh giá đầu kỳ** ở tổng quan học phần.
Kết quả lưu riêng, chỉ phản ánh ban đầu, không ghi vào QuizAttempt, mastery hoặc lộ trình.
Chưa có autosave đáp án đầu kỳ lên server trước khi nộp.

Migration `0017_entry_assessment` đi sau `0016`, tạo bảng cấu hình và bài làm riêng.
Chỉ mới kiểm tra trên PostgreSQL test. Cần sao lưu database và PDF, duyệt áp dụng migration
trước khi cập nhật backend/frontend Docker chính. Không tự downgrade khi có bài làm.

Mục tiêu dự báo chính là Fail so với Pass/Distinction cuối học phần, hiện loại Withdrawn.
Hạn nộp là dữ liệu đầu vào và chức năng nhắc việc. Thử nghiệm model nộp đúng hạn đã dừng,
CLI train_submission bị vô hiệu hóa, kết quả cũ giữ local để đối chiếu.
Chạy `backend/.venv/Scripts/python.exe ml/train_outcome.py <thư-mục-output-mới>`
để thử model kết quả học phần với nhóm hiệu chỉnh điểm riêng theo sinh viên.
Artifact mới chỉ dùng offline, giữ nguyên artifact đang phục vụ.
Đánh giá đầu kỳ chưa được đưa vào model OULAD vì chưa có cặp dữ liệu tương ứng và
kết quả cuối kỳ StudyHub để train. Không suy kết quả học phần từ quiz đầu kỳ.

### Lịch sử hạn quiz và yêu cầu bài làm

Giảng viên vào **Lớp học → Đặt hạn nộp quiz** để đặt hạn, chọn **Bắt buộc/Tự chọn**
và xem lịch sử thay đổi. API cũ vẫn nhận `due_local`. Trường `required` bổ sung là tùy chọn,
giữ yêu cầu cũ khi không gửi. Lịch sử trả tối đa 100 thay đổi mới nhất, chỉ chủ học phần được xem.

Migration `0016_quiz_deadline_history` thêm cờ yêu cầu và bảng lịch sử. Hạn cũ mặc định bắt buộc.
Migration ghi nhận trạng thái cũ từ thời điểm chạy, không suy ngược lịch sử chưa được ghi.
Chỉ chạy trên database test cô lập để kiểm thử. Áp dụng cho database đang sử dụng cần sao lưu
PostgreSQL cùng PDF và phê duyệt migration trước. Chưa áp dụng migration này vào Docker chính.
Downgrade có lịch sử sẽ bị chặn để tránh mất dấu thay đổi.

Thí nghiệm `ml/train_early.py <thư-mục-output-mới>` chọn model ngày 0–13 trên validation 2014B,
kiểm tra 2014J và tách sinh viên giữa các kỳ. Đây là thí nghiệm offline, chưa đổi model phục vụ.
Artifact cũ ở `ml/artifacts/engagement` và `ml/artifacts/current` vẫn được giữ nguyên.

### Hoàn thiện học phần mẫu và demo dự báo

Hai CLI bổ sung hoạt động trên dữ liệu đã có, không seed lại hoặc huấn luyện model. Chạy từ thư mục `backend`, với `DATABASE_URL` đã xác minh. Khi kiểm thử, database phải có hậu tố `_test`, `PDF_STORAGE_PATH` riêng và provider tắt. Mặc định cả hai CLI chỉ lập kế hoạch trong transaction `READ ONLY`:

```powershell
.venv/Scripts/python.exe -m app.complete_sample_courses --publish
.venv/Scripts/python.exe -m app.configure_forecast_demo --course-code MACHINE_LEARNING --student-email student@example.com
```

Lệnh đầu kiểm tra các học phần mẫu hiện có, nguồn PDF/trang và ít nhất ba câu hỏi logic đã ánh xạ cho mỗi kỹ năng. Nó chỉ đề xuất liên kết tài liệu còn thiếu và phiên bản quiz đủ độ phủ; không sửa câu hỏi, đáp án, lần làm hoặc điểm cũ. Câu của quiz hiện hành được giữ nguyên phiên bản. Nếu các phiên bản câu hỏi xung đột, lệnh dừng để rà soát. Không truyền `--publish` nếu chỉ muốn chuẩn bị bản nháp.

Để áp dụng trên database test, thêm `--apply --expect-plan-sha256 <plan_sha256>` vào **đúng lệnh đã lập kế hoạch**. Nội dung thay đổi sau dry-run sẽ làm digest không khớp và giao dịch bị hủy. Chạy lại không tạo quiz hoặc liên kết trùng. Khi công bố quiz mới, bản cũ chuyển thành retired và lịch sử bài làm vẫn giữ; trạng thái chủ đề có thể được đánh giá lại theo quiz hiện hành.

Lệnh demo yêu cầu tài khoản sinh viên đang hoạt động đã tồn tại. Nó tạo bốn lớp riêng tư, `synthetic`, `invite_only`, không nằm trong catalog: `DEMO_STEADY`, `DEMO_SUPPORT`, `DEMO_NO_DATA`, `DEMO_EARLY`. Chỉ thêm hoạt động mô phỏng có định danh ổn định; không bịa điểm, đáp án quiz hoặc mastery, không đổi ngày lớp thật và không kích hoạt lại enrollment bị vô hiệu. Tính dự báo qua chức năng hiện có; nhãn kết quả phụ thuộc artifact model đang dùng, không được gán sẵn theo tên kịch bản.

Database đang sử dụng bị chặn ghi theo mặc định. Chỉ thêm `--allow-existing-database` khi đã được duyệt kế hoạch dữ liệu cụ thể và sao lưu PostgreSQL **cùng** PDF. Không chạy migration, reset hoặc restore đè để hoàn thiện mẫu. Khi phục hồi, kiểm tra cặp backup trên database/storage cô lập trước; giữ dữ liệu học phát sinh sau backup.

Giao diện dự báo dùng chung nút **Cập nhật đánh giá**, vẫn giữ hai nhánh độc lập: lớp thật dùng engagement theo ngày hoàn tất trong ngày 0–41; lớp mô phỏng dùng baseline mốc 42 ngày. SHAP, cutoff, nguồn dữ liệu và lịch sử giữ theo model tương ứng. Cửa sổ dữ liệu chưa đủ hoặc nằm ngoài phạm vi không được hiển thị thành điểm dự báo.

FastAPI + SQLAlchemy + Alembic; React + TypeScript + Vite + PDF.js; PostgreSQL; Docker Compose và volume private dành cho PDF. Đã có RAG theo trang PDF, duyệt corpus, citation và xử lý thiếu nguồn/provider; cần cấu hình Gemini key và nghiệm thu câu trả lời trước demo.

OULAD dùng cho thí nghiệm mô hình; điểm quiz theo chủ đề dùng cho lộ trình. Kết quả OULAD không được coi là độ chính xác đã xác nhận trên sinh viên StudyHub. Lượt học mô phỏng phải có provenance riêng.


### OCR local Việt–Anh cho trang PDF

Trong **Tài liệu → Kiểm tra nguồn**, chọn trang → **Thêm bản phiên chép → Đọc chữ từ ảnh (OCR Việt–Anh)**. Backend tạo bản nháp bằng Poppler/Tesseract trên máy chủ, không gọi Gemini. Giảng viên đối chiếu PDF, sửa chữ/mã nguồn rồi bấm **Lưu phiên chép và cho phép trang**; chỉ lúc này mới dùng workflow duyệt và lập chỉ mục hiện có. Không tự OCR/backfill tài liệu cũ, không sửa PDF gốc hoặc kết quả học tập.

Dockerfile backend bổ sung `poppler-utils`, `tesseract-ocr`, `tesseract-ocr-vie`, `tesseract-ocr-eng`. Khi chạy backend trực tiếp cần cài các công cụ tương ứng vào PATH và đủ `vie`, `eng`; thiếu công cụ thì hiển thị lỗi và vẫn có thể phiên chép thủ công. Không có migration mới. Cần rebuild image backend và frontend khi được phép cập nhật môi trường; sửa source không tự cập nhật container đang chạy.

OCR xử lý từng trang đúng version, yêu cầu quyền chủ học phần/CSRF và kiểm tra lại trạng thái nguồn/revision sau xử lý. Mỗi process backend chỉ nhận một tác vụ OCR đồng thời; mỗi công cụ có timeout, giới hạn kích thước ảnh và kết quả. Bản nháp tối đa 3.500 ký tự, trang dài có cảnh báo cắt ngắn. Đây là nhận dạng chữ, chưa diễn giải được sơ đồ, mũi tên hay cấu trúc mã; chữ nhỏ, dấu tiếng Việt, công thức có thể sai. Confidence của engine không phải độ chính xác đã kiểm chứng.
