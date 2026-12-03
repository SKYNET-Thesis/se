# VISTA — Kịch bản demo 04/12/2026

Nguyên tắc: **không trình bày mô phỏng như robot thật.** Mỗi phần nói rõ "mô phỏng" hoặc "thật".

## Chuẩn bị (trước giờ demo)
1. Môi trường demo: API + DB đã có migration R/V **chỉ nếu owner đã duyệt**; nếu chưa, dùng stack local: `scripts/local_integration_stack.sh up`, rồi `VISTA_E2E_JWKS_PORT=54323 node web/robot-edu/tests/e2e/local-jwks-server.mjs`.
2. Edge: `cd edge/ubuntu-agent && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt`; ghi danh (`enroll --api … --code …` với mã School Admin cấp); chạy `.venv/bin/python -m vista_edge.agent run` (engine mặc định mujoco). Kiểm tra log có `"engine": "mujoco"`.
3. Mở `/python-lab` bằng tài khoản Student một lần để chắc chắn tải được.

## Demo A — LMS (5–7 phút) — thật
1. Student đăng nhập → danh mục → mở khóa học → đọc một bài.
2. Làm quiz module (chấm phía server) → nộp bài tập.
3. Instructor mở Submissions/Gradebook → xem và chấm.

## Demo B — Python Edge Lab (5 phút) — **MÔ PHỎNG (MuJoCo)**
1. Student mở **Python Lab**: chỉ vào nhãn **SIMULATION / No robot connected** và nút "Run on real robot" bị tắt.
2. Chạy chương trình mẫu → trạng thái chuyển Queued → Running in the sandbox → Simulating → **Completed**; chỉ console, plan (số lệnh), dòng "Simulation passed (mujoco)… no self-collision".
3. Sửa lỗi cố ý: `x = (` → báo "Syntax error (line N)". Thử `robot.move_joint('elbow_flex', 500)` → bị từ chối (ngoài giới hạn), không thực thi.
4. Thử chương trình va chạm (`shoulder_pan 60`, `shoulder_lift 90`, `elbow_flex 60`) → thất bại với **COLLISION** từ MuJoCo.
5. Instructor mở **Python Lab runs** → xem chương trình, console, engine.
6. (Tùy chọn) tắt agent, gửi job → job chờ "Queued"; bật lại agent → hoàn tất (chịu lỗi mất kết nối).

## Demo C — Desktop Operator (5 phút) — **không robot**
1. Mở Desktop → "Đăng nhập người vận hành" (tài khoản instructor có `robot.control`).
2. Mở Robot Control Station: chỉ **Operator** (phiên làm mới tự động), **Action guard** (đang bật), **Quyền robot: NONE**, **Cho phép motor: CHƯA**.
3. Nói rõ: không kết nối robot nên **không có Live 3D thật**; teleoperation thật đã được owner nghiệm thu trước đây (trước khi thêm guard) và cần nghiệm thu lại.

## Điều KHÔNG nói/không làm
- Không nói "robot chạy mã học sinh". Không bấm cấp phép motor. Không chạy Calibration.
- Không nói nội dung giáo trình đã được duyệt học thuật (PENDING).

## Dự phòng
- Agent không nhận job: kiểm tra log agent (`offline`, `result_rejected`), `bubblewrap`, mô hình SO-101; job `TIMED_OUT` sau 1 giờ nếu không có Edge.
- Python Lab báo thiếu quyền: kiểm tra membership của Student còn hiệu lực (cửa sổ `starts_at`/`ends_at`).
