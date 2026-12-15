# VISTA — checklist demo bảo vệ

Dữ liệu: trường VISTA Academy, lớp **Robotics Fundamentals Class A**. Không xoá hay sửa dữ liệu Production để "dọn" trước demo; chỉ mở đúng lớp này (trường còn vài lớp thử như "Test Classroom 123").

## Trước buổi bảo vệ (khoảng 30 phút)
- [ ] `https://api.skynex.best/api/v1/health/ready` trả `ready`; trang https://skynex.best mở được.
- [ ] Simulation Edge: `systemctl --user show vista-edge-agent.service -p ActiveState` là `active`. Máy chạy Simulation Edge phải bật và có mạng.
- [ ] Đăng nhập sẵn ba tài khoản ở ba cửa sổ riêng: Student, Instructor (VISTA Demo Instructor), School Admin.
- [ ] Student chạy một **Run & Evaluate** để chắc MuJoCo trả kết quả.
- [ ] Desktop 0.3.13: đăng nhập Operator, mở Robot Programs không báo lỗi.
- [ ] VLA: chạy một lần Run Inference (lần đầu nạp model khoảng 20 giây).
- [ ] Nếu trình diễn robot thật: đủ các mục ở phần "Robot thật".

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

## Robot thật (chỉ khi Owner cho phép từng lần)
- [ ] USB Follower (serial `5B79016810`) và nguồn đã nối; không ai và không vật gì trong vùng tay robot; người vận hành với tới được công tắc nguồn.
- [ ] Identity trạm riêng, gắn SO-101 Dev Rig; calibration, joint limits, tư thế nghỉ giữ nguyên.
- [ ] TC-PHY-01: một chuyển động biên độ nhỏ và quay về. TC-PHY-02: STOP khi đang chạy. TC-PHY-03: đối chiếu Twin/History với số đo. TC-PHY-04: lệnh trùng hoặc hết hạn không tới motor.
- [ ] Teleoperation: leader–follower, thử chậm, dừng được.

## Khi có sự cố
| Sự cố | Làm gì |
|---|---|
| Run & Evaluate chờ mãi | Kiểm Simulation Edge; chỉ `systemctl --user start vista-edge-agent.service` khi nó không `active` |
| Desktop không thấy lệnh | Lab Session còn hạn không; lệnh còn `APPROVED` không; thiết bị trạm gắn đúng robot không |
| Robot chuyển động lạ | Cắt nguồn robot; không chạy lại trong buổi |
| Không có robot hoặc robot lỗi | Trình diễn đến bước 6 bằng mô phỏng và nói rõ phần vật lý chưa chạy trong buổi |
| Cần quay lại runtime cũ của trạm | Đóng Desktop, chép `execution.json.before-4e32b06` đè lên `execution.json` |
