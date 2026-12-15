# VISTA — kịch bản demo chính (luồng 2)

Student Web → Blockly → MuJoCo/Twin → Continue in Python → Python → Submit → Instructor chấm → duyệt → Desktop Operator → SO-101 → telemetry.
Không demo tạo trường, lớp, account, quiz trước luồng chính. Quản trị chỉ khi hội đồng hỏi.
Đăng nhập bằng mật khẩu do Owner nhập; không ghi vào tài liệu.

## Chuẩn bị trước giờ bảo vệ
- Desktop 0.3.15 mở sẵn, đã Binding, USB cắm (xem checklist robot). Đăng nhập Operator bằng tài khoản Instructor.
- Hai cửa sổ trình duyệt riêng: Student (WF03 Demo Student) và Instructor (VISTA Demo Instructor).
- Instructor mở Lab Session mới của lớp **Level 2 — Python** (robot đã allocation) ngay trước phần Desktop, vì Lab Session và phê duyệt hết hạn cùng nhau.

## Các bước
| # | Ai | Thao tác | URL / nút | Kết quả mong đợi | Nếu lỗi |
|---|---|---|---|---|---|
| 1 | Student | Mở Robotics Practical | https://skynex.best/my-learning → "Introduction to Robotics Programming — SO-101 Demo" → Continue Learning | Module Robot Fundamentals, bài đọc | Dùng Student Level 1 |
| 2 | Student | Blockly Level 1 | https://skynex.best/assignments → "Blockly 1 — Wave the Arm and Return Home" → Start Assignment | Workspace có khối Start | Mở https://skynex.best/blockly-lab |
| 3 | Student | Hoàn thành khối, Validate, Run simulation | nút Validate, Run simulation | MuJoCo PASS hoặc FAIL trung thực; Digital Twin phát lại | Nếu FAIL, sửa khối và chạy lại (ngay cả kết quả FAIL cũng là điểm trình bày "honest verdict") |
| 4 | Student | Continue in Python | https://skynex.best/blockly-lab: Copy Python / Continue in Python → "Practice workspace" → Open in Python Lab | Python Lab chứa chương trình sinh từ khối, chưa chạy, chưa nộp | Copy Python rồi dán |
| 5 | Student | Python Level 2 | https://skynex.best/assignments → "Python 1 — Two-Joint Pose" → Start Assignment | Starter code | — |
| 6 | Student | Highlight và gợi ý | gõ `robot.` | 5 lệnh: home, move_joint, open_gripper, close_gripper, wait; chữ có màu | — |
| 7 | Student | Run & Evaluate | nút Run & Evaluate | PASS, Digital Twin, kiểm tra tiêu chí | Chạy lại; nếu hàng đợi MuJoCo chậm, đợi Simulation Edge |
| 8 | Student | Submit | Submit assignment | Bài nộp bất biến, "awaiting review" | — |
| 9 | Instructor | Duyệt bài | https://skynex.best/teacher/submissions | Code, bằng chứng MuJoCo, Twin | — |
| 10 | Instructor | Chấm và công bố | Save Assessment, Release Grade | Student thấy điểm sau công bố | — |
| 11 | Instructor | Lab Session và duyệt | https://skynex.best/teacher/classes/17b18d31-6203-4d1e-be67-3da8cd1b228d → Start Lab Session; mở bài nộp → Physical robot demonstration → Approve (chọn Real SO-101 Robot, chỉ khi Binding hợp lệ) | Một bản APPROVED (kế hoạch + SHA-256), chưa chạy | Nếu chưa Binding, chọn Simulation Run và nói rõ |
| 12 | Operator | Operator Queue | Desktop → Robot Programs | Hiện đúng chương trình đã duyệt | Tải lại danh sách; xem mã lỗi |
| 13 | Operator | Preflight, xác nhận, Start | theo màn hình Desktop | SO-101 chạy, STOP luôn sẵn sàng | Dùng STOP; chuyển sang video/mô phỏng dự phòng (`docs/defense/DEFENSE_DEMO_FALLBACK.md`) |
| 14 | Student | Xem kết quả | Assignments | Kết quả đã làm sạch (không lộ chi tiết thiết bị) | — |

## Nói rõ khi trình bày
- Student chỉ dùng Web; Desktop chỉ Operator.
- Chấm điểm ≠ duyệt ≠ chạy robot.
- VLA: inference thật, chưa điều khiển robot.
