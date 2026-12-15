# VISTA — checklist demo bảo vệ

Dữ liệu: trường VISTA Academy, lớp **Robotics Fundamentals Class A**. Không xoá hay sửa dữ liệu Production để "dọn" trước demo; chỉ mở đúng lớp này (trường còn vài lớp thử như "Test Classroom 123").

## Trước buổi bảo vệ (khoảng 30 phút)
- [ ] `https://api.skynex.best/api/v1/health/ready` trả `ready`; trang https://skynex.best mở được.
- [ ] Simulation Edge: `systemctl --user show vista-edge-agent.service -p ActiveState` là `active`. Máy chạy Simulation Edge phải bật và có mạng.
- [ ] Đăng nhập sẵn ba tài khoản ở ba nơi **không chung phiên**: ví dụ Student ở cửa sổ Chrome thường, Instructor (VISTA Demo Instructor) ở cửa sổ ẩn danh, School Admin ở một hồ sơ Chrome hoặc trình duyệt khác. Hai cửa sổ thường của cùng một hồ sơ dùng chung một phiên đăng nhập.
- [ ] Student chạy một **Run & Evaluate** để chắc MuJoCo trả kết quả.
- [ ] Desktop 0.3.13: đăng nhập Operator, mở Robot Programs không báo lỗi.
- [ ] VLA: chạy một lần Run Inference (lần đầu nạp model khoảng 20 giây).
- [ ] Nếu trình diễn robot thật: đủ các mục ở phần "Robot thật".

## Trạng thái từng bước (15/12, Production `56d7380`)
| Bước | Trạng thái |
|---|---|
| 1–6 | VERIFIED (mô phỏng) trên stack cô lập cùng mã nguồn, riêng AI models/VLA bằng Desktop đã cài. Chưa diễn tập bằng đăng nhập trên Production |
| 7 | BLOCKED_BY_HARDWARE |
| 8 | VERIFIED (Desktop 0.3.13, observation mẫu) |

## Kịch bản
| # | Vai | Thao tác | Kết quả cần thấy |
|---|---|---|---|
| 1 | School Admin | Courses, Edge devices, AI models | Thiết bị trạm có dòng "Robot: SO-101 Dev Rig" |
| 2 | Student | Bài Blockly: kéo khối, xem Python sinh ra | Khối và code khớp |
| 3 | Student | Bài Python: Run & Evaluate → Submit | MuJoCo, Digital Twin, PASS/FAIL; bài bị khoá |
| 4 | Instructor | Chấm, công bố | Student thấy điểm; chấm điểm **không** cho robot chạy |
| 5 | Instructor | Mở Lab Session cho SO-101 Dev Rig → duyệt chạy robot | Lệnh ở trạng thái chờ Operator |
| 6 | Operator | Desktop → Robot Programs | Đúng chương trình vừa duyệt |
| 7 | Operator | Chỉ khi có robot thật và được Owner cho phép: preflight → Start → STOP | Robot chạy và dừng; lịch sử ghi trạng thái |
| 8 | Bất kỳ | AI Models / VLA → Run Inference | 50 × 6 giá trị, ghi rõ "không thực thi" |

Nói rõ khi trình bày: MuJoCo là mô phỏng; observation của VLA là mẫu đã ghi, không phải camera; không tuyên bố VLA điều khiển robot.

## Robot thật (BLOCKED_BY_HARDWARE, chỉ khi Owner cho phép từng lần)
Làm theo `VISTA_REAL_ROBOT_ACCEPTANCE_SCRIPT_2026-12-15.md`. **STOP tắt torque tại chỗ, tay có thể rơi.**
- [ ] USB Follower (serial `5B79016810`) và nguồn đã nối; không ai và không vật gì trong vùng tay robot; người vận hành với tới được công tắc nguồn.
- [ ] Identity trạm riêng, gắn SO-101 Dev Rig; calibration, joint limits, tư thế nghỉ giữ nguyên.
- [ ] TC-PHY-01: một chuyển động biên độ nhỏ và quay về. TC-PHY-02: STOP khi đang chạy. TC-PHY-03: đối chiếu Twin/History với số đo. TC-PHY-04: lệnh trùng hoặc hết hạn không tới motor.
- [ ] Teleoperation: leader–follower, thử chậm, dừng được.

## Khi có sự cố
| Sự cố | Làm gì |
|---|---|
| Run & Evaluate chờ mãi | Kiểm Simulation Edge; chỉ `systemctl --user start vista-edge-agent.service` khi nó không `active` |
| Desktop không thấy lệnh | Lab Session còn hạn không; lệnh còn `APPROVED` không; thiết bị trạm gắn đúng robot không |
| Robot chuyển động lạ | Cắt nguồn robot trước, rồi bấm STOP; không chạy lại trong buổi |
| Không có robot hoặc robot lỗi | Trình diễn đến bước 6 bằng mô phỏng và nói rõ phần vật lý chưa chạy trong buổi |
| Cần quay lại runtime cũ của trạm | Đóng Desktop, chép `execution.json.before-4e32b06` đè lên `execution.json` |


## Bổ sung (vòng cuối)
- Quản lý robot: Edge devices → **Change robot** (se#366, chờ merge) đổi robot của trạm trong một bước; không đổi quyền sở hữu. Khi trình bày chỉ làm trên robot/trạm mô phỏng.
- Khi demo robot thật: không đổi robot của trạm ngay trước giờ bảo vệ; nếu phải đổi, đăng ký lại qua Robot Setup rồi chạy lại preflight (không có Lab Session mở).


## Cập nhật chốt 15/12 (Production `a5b1bd4`, Desktop 0.3.15 chờ merge)
- Web/API đã deploy `a5b1bd4`; health/ready, version, Simulation Edge kiểm chỉ đọc: DONE. Diễn tập có đăng nhập trên Production: NOT_RUN.
- Bàn giao trạm A→B (Suspend/Revoke): VERIFIED_SIMULATION; hai máy thật BLOCKED_BY_HARDWARE.
- Save & run phát preview 3D, zoom/pan có giới hạn (se#371): chờ Release PR; bằng chứng hiện có là CI của #371 và của Release PR (NOT_RUN trên Production).
- Bước 7 (robot thật): BLOCKED_BY_HARDWARE. DEFENSE READY: chưa chốt.
