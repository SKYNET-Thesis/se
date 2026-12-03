# VISTA — Danh mục màn hình demo (04/12/2026)

| # | Màn hình | Đường dẫn / nơi mở | Vai trò | Trạng thái | Ghi chú |
|---|---|---|---|---|---|
| 1 | Đăng nhập | `/login` | tất cả | có sẵn | |
| 2 | Danh mục khóa học | `/catalog`, `/courses` | Student | có sẵn | |
| 3 | Chi tiết bài học / reading | `/courses/:id/lessons/:id` | Student | có sẵn | |
| 4 | Quiz theo module | từ bài học | Student | có sẵn | Chấm phía server |
| 5 | Bài tập / My Learning | `/my-learning`, `/assignments` | Student | có sẵn | |
| 6 | Gradebook / bài nộp | `/teacher/submissions`, `/teacher/classes/:id` | Instructor | có sẵn | |
| 7 | Quản trị tổ chức, robot | `/admin/organizations`, `/admin/robots` | System Admin | có sẵn | |
| 8 | Quản lý thiết bị Edge | API `education-admin/organizations/:org/devices` | School Admin | API (chưa có UI riêng) | Tạo mã ghi danh cho Edge |
| 9 | **Python Lab** | `/python-lab` | Student | **mới** | Editor CodeMirror, Run simulation & submit, console, plan, kết quả, lịch sử |
| 10 | **Python Lab runs** | `/teacher/python-jobs` | Instructor | **mới** | Chương trình, console, engine mô phỏng; chỉ đọc |
| 11 | Desktop: đăng nhập Operator | app Desktop → "Đăng nhập người vận hành" | Operator | có (PR #15) | Cần đăng nhập mỗi lần mở app |
| 12 | Desktop: Robot Control Station | app Desktop | Operator | có (#15) + chip mới (#16) | Chip **Action guard** và **Operator** |
| 13 | Desktop: Live 3D | trong LeLab nhúng | Operator | có | **Cần robot** để có dữ liệu thật; không có robot chỉ là khung trống |

**Dữ liệu cần chuẩn bị**: tài khoản demo (System Admin, School Admin, Instructor có `robot.control`, Student) trên môi trường demo; thiết bị Edge đã ghi danh; gói Curriculum (importer, chỉ bản draft) nếu muốn có nội dung thật.
**Không có**: thực thi robot vật lý bằng Python; nút "Run on real robot" bị tắt có chủ đích.
