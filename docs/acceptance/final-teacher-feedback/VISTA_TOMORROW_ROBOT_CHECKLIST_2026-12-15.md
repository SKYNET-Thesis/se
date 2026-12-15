# Checklist nghiệm thu SO-101 thật, 16/12/2026

Chi tiết lệnh và tiêu chí: `VISTA_REAL_ROBOT_ACCEPTANCE_SCRIPT_2026-12-15.md` và `VISTA_HARDWARE_TEST_READINESS_2026-12-15.md`. Tối nay không thực thi bước nào dưới đây.
Trạng thái đầu ngày: không còn Lab Session mở hoặc lệnh APPROVED/CLAIMED/RUNNING; Dev Rig thuộc VISTA Academy, "Edge: not paired"; Simulation Edge đang Online. Không Revoke Simulation Edge.

1. Cắm Leader và Follower, nguồn robot.
2. Xác minh USB serial (`/dev/serial/by-id`), Desktop thấy Follower.
3. Kiểm tra calibration và giới hạn khớp hiện có (chỉ đọc; không đổi nếu không cần).
4. School Admin tạo mã đăng ký trên Web (School → Edge devices) cho **Edge vật lý riêng**, đúng robot SO-101 Dev Rig; không dùng lại danh tính của Simulation Edge.
5. Desktop → Robot Setup: nhập mã, "Thiết lập" để Binding.
6. Web: Dev Rig báo Edge paired và Online.
7. Desktop: Binding hợp lệ, Follower "đang cắm".
8. Instructor mở Lab Session mới (lớp Level 2 — Python).
9. Instructor duyệt chương trình, chọn Real SO-101 Robot (không phải Fake Follower).
10. Desktop Operator Queue nhận đúng chương trình.
11. Kiểm tra an toàn trước khi chạy (preflight), người đứng cạnh robot, vùng làm việc trống.
12. Chạy có giám sát (Operator xác nhận Start).
13. STOP trong điều kiện an toàn; lưu ý arm có thể mất torque khi dừng.
14. Telemetry hiển thị thật.
15. Digital Twin với robot thật.
16. Execution History và kết quả hiện ở Student.
17. Leader–Follower teleoperation có giám sát.
18. Bàn giao A → B nếu có đủ máy: khi bàn giao dứt điểm, **Revoke** identity cũ qua Web (Suspend không bằng Release hoàn toàn).

Nếu lỗi: dừng, STOP, không ép; ghi mã lỗi; dùng bản mô phỏng làm dự phòng.
