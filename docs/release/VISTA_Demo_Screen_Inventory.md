# VISTA — Danh mục màn hình demo (04/12/2026)

Địa chỉ gốc local: `http://127.0.0.1:4173`. Ảnh chụp từ lần chạy trình duyệt thật gần nhất: `/tmp/vista-demo/screens/` (tạo lại bằng `node web/robot-edu/scripts/demo-walkthrough.mjs`).

| # | Màn hình | Đường dẫn | Vai trò | Trạng thái | Ảnh / ghi chú |
|---|---|---|---|---|---|
| 1 | Đăng nhập | `/login` | tất cả | đã kiểm (form thật, IdP giả lập) | `01-student-home.png` |
| 2 | **Python Lab** (editor, chạy mô phỏng, console, plan, kết quả, nộp bài, lịch sử) | `/python-lab` | Student | **mới, đã kiểm** | `02-python-lab-empty.png`, `03-run-completed.png`, `04-submitted.png` |
| 3 | **Python Lab runs** (chương trình, console, engine) | `/teacher/python-jobs` | Instructor | **mới, đã kiểm** | `05-instructor-runs.png` |
| 4 | Danh sách bài nộp (có bài Python) | `/teacher/submissions` | Instructor | đã kiểm | `06-instructor-submissions.png` |
| 5 | Chi tiết bài nộp: **Python source**, plan, rubric, Release grade | `/teacher/classes/:classroomId/submissions/:submissionId` | Instructor | **mới (nhánh Python), đã kiểm bằng Playwright** | luồng chấm/release hiện có không đổi (spec `lms-assignment-grading` vẫn đạt) |
| 6 | Danh mục khóa học / bài học / quiz | `/catalog`, `/courses`, `/courses/:id/lessons/:id` | Student | có sẵn | |
| 7 | My Learning / Assignments | `/my-learning`, `/assignments` | Student | có sẵn | |
| 8 | Quản trị tổ chức, robot | `/admin/organizations`, `/admin/robots` | System Admin | có sẵn | |
| 9 | Thiết bị Edge | API `education-admin/organizations/:org/devices` | School Admin | chỉ API (chưa có UI) | mã ghi danh đã tạo sẵn bởi `setup_local_demo.py` |
| 10 | Desktop: đăng nhập Operator, Robot Control Station (chip Operator, Action guard) | app Desktop | Operator | có (PR #15/#16); **chưa chạy trên UI Electron trong lượt này** | cần chạy Desktop riêng |
| 11 | Desktop: Live 3D | LeLab nhúng | Operator | **cần robot** | không có dữ liệu thật khi không có robot |

Không có màn hình nào cho thực thi vật lý bằng Python (nút bị tắt có chủ đích).
