# Checklist nghiệm thu một đợt (Production + Desktop + robot thật), 16/12/2026

Chưa thực hiện bước nào. Mật khẩu do Owner nhập. Không ghi mật khẩu, token, mã đăng ký vào bất kỳ tài liệu hay ảnh. Chi tiết lệnh robot: `VISTA_REAL_ROBOT_ACCEPTANCE_SCRIPT_2026-12-15.md`, `VISTA_HARDWARE_TEST_READINESS_2026-12-15.md`.
Điều kiện đầu ngày: không còn Lab Session mở hay lệnh APPROVED/CLAIMED/RUNNING; SO-101 Dev Rig thuộc VISTA Academy, "Edge: not paired"; Simulation Edge Online (không Revoke, không dừng).
Production: web https://skynex.best, API https://api.skynex.best/api/v1, `45148df`. Desktop 0.3.15.

## A. Tài khoản
System Admin; School Admin `school-admin@vista.demo`; Instructor/Operator `instructor@vista.demo`; Student Level 1 `student@vista.demo`; Student Level 2 (WF03 Demo Student). Dùng bốn cửa sổ trình duyệt riêng.

## B. Phần Production, không cần robot (làm trước)
| # | Việc | Mong đợi | Nếu lỗi |
|---|---|---|---|
| 1 | Student Level 1: /my-learning | Thấy khóa Practical và Theory | Ghi lỗi; kiểm thành viên lớp Level 1 |
| 2 | Student Level 1: /assignments | Thấy Blockly 1, Blockly 2 | Như trên |
| 3 | Student Level 2: /assignments | Thấy 4 lab (đã kiểm 15/12, kiểm lại nhanh) | — |
| 4 | Student Level 2: làm Blockly → Continue in Python → Python 1 → Run & Evaluate → Submit | Luồng như kịch bản demo | Fallback video |
| 5 | Instructor: chấm, công bố | Student thấy điểm | — |
| 6 | (Tùy chọn) giao quiz Theory cho lớp, thử giới hạn lượt | Ghi Production, ghi rõ | Bỏ qua |
| 7 | (Tùy chọn) email mời: chỉ với địa chỉ Owner cung cấp | — | Bỏ qua |

## C. Desktop, chưa cần robot (Owner thao tác, chụp ảnh)
Theo `VISTA_DESKTOP_OWNER_WALKTHROUGH_2026-12-15.md` (9 màn hình). Không bấm Thiết lập hay Gỡ liên kết trong bước này. Cuối cùng thử đăng nhập Student: mong đợi bị từ chối.

## D. Robot thật (sau B và C)
| # | Việc | Điều kiện an toàn | Mong đợi | Nếu lỗi |
|---|---|---|---|---|
| 1 | Cắm Leader và Follower, bật nguồn | Vùng làm việc trống, người đứng cạnh, tay gần nút nguồn | Đèn nguồn | Dừng, rút nguồn |
| 2 | Kiểm USB serial (`/dev/serial/by-id`) | — | Desktop thấy Follower | Cắm lại, đọc mã `follower_not_detected` |
| 3 | Đọc calibration và giới hạn khớp, không đổi | Chỉ đọc | Khớp cấu hình | Dừng nếu lệch, hỏi Owner |
| 4 | School Admin tạo mã đăng ký cho Edge vật lý riêng | Không dùng danh tính Simulation Edge | Mã dùng một lần | — |
| 5 | Desktop Robot Setup: Binding | Chưa bật motor | Binding hợp lệ | Kiểm trường/robot; rollback tự động |
| 6 | Web: Dev Rig paired và Online | — | Edge Online | Kiểm lại Binding |
| 7 | Instructor mở Lab Session mới (Level 2 — Python) | Chỉ một session | Session mở | — |
| 8 | Instructor duyệt chương trình, chọn Real SO-101 Robot | Chương trình đã chấm | APPROVED, SHA-256 | Chọn mô phỏng và nói rõ |
| 9 | Operator Queue nhận đúng chương trình | — | Đúng id | Tải lại, xem mã lỗi |
| 10 | Preflight an toàn, Operator xác nhận | Người đứng sẵn STOP | Sẵn sàng | Hủy |
| 11 | Chạy có giám sát (không chạy khi Owner chưa cho phép từng lần) | Tốc độ thấp nhất, quỹ đạo ngắn | Chạy xong, kết quả báo về | STOP ngay |
| 12 | STOP an toàn | Tay đỡ cánh tay (có thể mất torque) | Trạng thái STOPPED | Ngắt nguồn |
| 13 | Telemetry | — | Góc khớp thật | Ghi lại |
| 14 | Digital Twin với robot thật | — | Twin theo robot | Ghi lại |
| 15 | Execution History và kết quả trên Student | — | Khớp | Ghi lỗi |
| 16 | Leader–Follower teleoperation | Giám sát | Follower bám Leader | STOP |
| 17 | Bàn giao A → B nếu có thiết bị | Hủy lệnh còn mở | B nhận, A bị từ chối | Dừng |
| 18 | Revoke danh tính cũ trên Web khi bàn giao dứt điểm | Suspend ≠ Release hoàn toàn | Thiết bị cũ Revoked | — |

## E. Kết thúc
Không còn Lab Session/lệnh mở; Simulation Edge vẫn Online; ghi trạng thái từng bước (VERIFIED_PRODUCTION, VERIFIED_INSTALLED_DESKTOP, PARTIAL, FAILED...). Không ghi PASS khi chưa chạy.
Sau bảo vệ: archive các khóa draft `ACCEPT-20261215`.
