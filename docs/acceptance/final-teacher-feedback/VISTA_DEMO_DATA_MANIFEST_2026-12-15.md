# VISTA — dữ liệu demo trên Production (VISTA Academy), 15/12/2026

Không có mật khẩu, token hay mã đăng ký trong tài liệu này. Dữ liệu dựng tối 15/12 qua API nghiệp vụ chính thức bằng phiên đăng nhập của Instructor và School Admin (không ghi trực tiếp database). Owner đã cho phép trong phạm vi này. Sau đó Owner yêu cầu không ghi thêm Production; không có thao tác ghi nào sau thời điểm đó.

## Khóa học (nhập từ gói local, SHA-256 đã khớp)
| Khóa | Id (8 ký tự đầu) | Nội dung | Gói nguồn |
|---|---|---|---|
| Introduction to Robotics & AI — Theory | `0143d9d7` | 3 module, 6 bài đọc, 3 quiz (12 câu), không có lab | `CLAUDE02_2026-12-11/course-packages/theory.course.json` `c332bb38…` |
| Introduction to Robotics Programming — SO-101 Demo | `1903e503` | 4 module, 19 bài đọc + 1 kiểm tra (6 câu), 4 lab (Blockly 1–2, Python 1–2) có starter, tiêu chí MuJoCo và rubric | `practical-so101.course.json` `2c084b93…` |
Nhập qua `admin/courses/import` (xem trước: 0 lỗi, 0 trùng), rồi publish. Khóa cũ (Robotics Fundamentals, Robot Discovery, khóa nghiệm thu 02/12) không bị đổi.

## Offering và lớp
| Offering (active) | Lớp | Khóa | Thành viên | Robot |
|---|---|---|---|---|
| `DEMO-DEF-L1` | Level 1 — Blockly (`a2edf93f`) | Practical | VISTA Demo Instructor; Student Level 1 = VISTA Demo Student | SO-101 Dev Rig (chỉ allocation) |
| `DEMO-DEF-L2` | Level 2 — Python (`17b18d31`) | Practical | VISTA Demo Instructor; Student Level 2 = WF03 Demo Student | SO-101 Dev Rig |
| `DEMO-DEF-TH` | Robotics Theory (`eb28a0f4`) | Theory | VISTA Demo Instructor; cả hai Student | không |

## Lab đã publish
- Level 1: Blockly 1 — Wave the Arm and Return Home; Blockly 2 — Gripper Cycle.
- Level 2: cả hai Blockly và Python 1 — Two-Joint Pose; Python 2 — Pick and Place Sequence.
- Chưa giao quiz cho lớp Theory (ưu tiên lab); quiz nằm trong khóa, Instructor giao được khi hội đồng yêu cầu.

## Tài khoản (dùng lại tài khoản có sẵn, không tạo mới)
| Vai trò demo | Tài khoản | Ghi chú |
|---|---|---|
| System Admin | tài khoản admin hiện có | quản trị robot, trường |
| School Admin | `school-admin@vista.demo` | không có `robot.control` |
| Instructor / Operator | `instructor@vista.demo` (VISTA Demo Instructor) | có `robot.control`; dùng cho Web và đăng nhập Desktop |
| Student Level 1 | `student@vista.demo` (VISTA Demo Student) | |
| Student Level 2 | WF03 Demo Student (mã `WF03DEMO`) | Owner tự nhập mật khẩu |

## Đã kiểm
- Student Level 2 (phiên Production) thấy hai Course Track (Theory và Practical), mở được bài học của cả hai, và thấy bốn lab trong Assignments.
- Student Level 1: **NOT_RUN** (không có phiên). Lớp Level 1 có 2 lab đã publish và 1 học sinh; Owner đăng nhập thử một lần.

## Dữ liệu thử còn lại (nhãn `ACCEPT-20261215`, không ảnh hưởng học sinh)
Hai khóa draft từ gói JSON (`…Course`, `…(round-trip import)`), một khóa draft từ Excel (`ACCEPT-20261215 Excel Course`), hai bài nộp Python, một bài nộp Blockly, một lần làm Blockly chưa nộp, một thiết bị đã Revoke. Có thể archive sau bảo vệ.
