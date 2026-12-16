# VISTA — sẵn sàng nghiệm thu robot SO-101 thật (đêm 15/12)

Nhãn: DONE · VERIFIED_PRODUCTION · VERIFIED_SIMULATION · IMPLEMENTED_NOT_VERIFIED · BLOCKED_BY_HARDWARE · NOT_RUN. Không mục nào ghi PASS nếu chưa chạy. Chưa chạy motor, chưa đổi binding, calibration, giới hạn khớp hay Simulation Edge.

## Phiên bản
| | Giá trị | Nhãn |
|---|---|---|
| Web/API Production | `45148df5a79810b0689d649dff09aa2ab3840f21` (merge #372); `/api/v1/health` ok, `/health/ready` ready, web 200 | VERIFIED_PRODUCTION (chỉ đọc) |
| main / develop | cùng SHA, Ahead 0 Behind 0 | DONE |
| Desktop trên máy này | `vista-lab-station` 0.3.15 (dpkg), `dpkg --verify` sạch; build từ `6501415` (vista_lab#24), SHA-256 `51e11501d9728a79be108d0fb3e8f7f68d0c62dbebaa6c04bbe3d2bda49cd5ac` | DONE |
| Simulation Edge | `vista-edge-agent.service` active, NRestarts 0, danh tính `2dada88f` tại `~/.config/vista-edge-production/device.json` (theo `VISTA_EDGE_IDENTITY`; đính chính 16/12) | VERIFIED (chỉ đọc) |

## Máy hiện tại (chỉ đọc)
- USB: chưa thấy `/dev/ttyACM*`, `/dev/serial/by-id`; `lsusb` chỉ có Bluetooth, bàn phím, chuột, webcam. Người dùng thuộc nhóm `dialout`, `plugdev`. → Leader/Follower **BLOCKED_BY_HARDWARE**.
- Runtime vật lý `venv-physical-mj317`: mujoco 3.17.0, lerobot 0.6.0, pyserial 3.5, numpy 2.2.6, torch 2.11 (import được, không mở cổng nào). GPU GTX 1650.
- Cấu hình trạm (`~/.config/vista-lab-station`): follower serial `5B79016810`, leader `5B8E116773`; tệp calibration follower tồn tại, SHA-256 khớp `commissioning.json`; thư mục calibration leader/follower tồn tại.
- Danh tính Edge vật lý của trạm: `~/.config/vista-edge-production/device.json` (**đính chính 16/12:** đây **cùng là** danh tính của Simulation Edge, `2dada88f`; không Gỡ liên kết, Suspend hay Revoke nó). Trạng thái phía máy chủ của nó chưa kiểm (cần Desktop: Thiết lập robot → Kiểm tra lại). NOT_RUN.
- `commissioning.json` không có trường `jointLimitsDeg`; mình không sửa. Giới hạn khớp thực tế do agent áp; kiểm ở bước 3 bên dưới, không chỉnh trước.

## Backend thật, môi trường cô lập (PostgreSQL 17 dùng một lần)
`device-handover.db.spec.ts` (4/4) và `device-robot-change.db.spec.ts` (6/6) đạt: thiết bị enroll bằng khoá Ed25519 thật.
1. Suspend: A bị từ chối ngay (token cũ và challenge mới → 401); Resume cho A dùng lại được.
2. Revoke: không Resume (409), không Suspend lại, không challenge, token cũ chết; B (thiết bị mới cho cùng robot) đăng nhập được; A vẫn revoked.
3. Chỉ Suspend A rồi đăng ký B cho cùng robot: được phép, A Resume được → hai thiết bị active. **Hành vi đã biết: bàn giao dứt điểm phải Revoke A trên Web.**
4. Ràng buộc DB: `ux_python_robot_executions_one_active_per_robot` (một lượt CLAIMED/RUNNING mỗi robot) và `ux_classroom_lab_sessions_one_open_per_robot` (một Lab Session mở mỗi robot) → hai trạm không chạy cùng lúc một robot. Nhãn: VERIFIED_SIMULATION (CSDL thật, thiết bị giả).
Desktop: A→B, Resume sau Revoke bị từ chối, tên trường/robot thật trên thẻ trạm: 27 + 251 test; 5/5 và 7/7 acceptance Electron (Follower giả).

## Production smoke
- Không cần đăng nhập, đã chạy: version, health, ready, web, bundle có Change robot và #371. **VERIFIED_PRODUCTION (chỉ đọc).**
- Cần đăng nhập Owner (trình duyệt đã mở trang đăng nhập): Student Python/Blockly, Save & Run + 3D Preview + Zoom/Pan, MuJoCo, Digital Twin, Instructor grading/approval, Operator Queue, Notification Center, Course Authoring, Question Bank/Quiz, email mời, Change robot, VLA. **NOT_RUN** cho tới khi Owner đăng nhập và cho phép từng thao tác ghi. Bằng chứng mô phỏng đã có: `evidence-2026-12-15/simulation-acceptance-56d7380.txt`, CI #369/#372.
- PR se#373 (ẩn Retake, StatusBadge): chỉ chỉnh giao diện, không sửa lỗi nghiệp vụ → không đề xuất tích hợp trước nghiệm thu.

## Lỗi/giới hạn còn tồn tại (không chặn nghiệm thu, không sửa trước nghiệm thu)
1. Backend không cấm hai thiết bị active cho một robot; chặn ở mức thực thi (xem trên). Bàn giao cuối = Revoke A.
2. Cần Owner kiểm trạng thái thiết bị vật lý phía máy chủ (chưa chạy).
3. Không có kiểm chứng Leader/Follower, STOP, telemetry thật: BLOCKED_BY_HARDWARE.

## Checklist ngày mai (theo thứ tự; dừng nếu bước nào không đạt)
**A. Trước khi cắm** (Web + Desktop)
1. Web (admin): School → Edge devices: thiết bị của trạm `active`, đúng robot; xem robot không có Lab Session đang mở.
2. Desktop: Thiết lập robot → thẻ Trạm hiện tại: tên trường, robot, Binding **Hợp lệ**. Không bấm Thiết lập/Gỡ liên kết ở bước này.
3. Giữ Simulation Edge chạy (không dừng dịch vụ).
**B. Cắm phần cứng** — Cấp nguồn, cắm Follower rồi Leader; nút dừng nguồn trong tầm tay.
4. Terminal không cần; trong Desktop thấy Follower `5B79016810` "đang cắm" (thẻ trạm); Leader `5B8E116773`.
5. Calibration: thẻ không báo lệch SHA; **không hiệu chuẩn lại**.
**C. Không chuyển động**
6. Preflight Desktop xanh; Physical Execution vẫn TẮT. Owner tự bật và nói "cho phép chạy" mới sang D.
**D. Chạy lần đầu (chỉ khi Owner cho phép)**
7. Student gửi chương trình nhỏ (home); Instructor duyệt trên Web (Lab Session mở).
8. Desktop Operator Queue thấy đúng chương trình; Operator bấm Start; quan sát robot, tay trên nút STOP.
9. STOP ngay giữa chuyển động nhỏ: robot dừng, Desktop ghi STOPPED.
10. Telemetry và Digital Twin: số đo thật hiện đúng; ghi lại.
**E. Teleoperation**
11. Leader–Follower: bắt đầu chậm, vùng thoáng; dừng bằng STOP.
**F. Bàn giao (tuỳ chọn, cần hai máy)**: làm theo mục "Bàn giao A → B" trong `VISTA_REAL_ROBOT_ACCEPTANCE_SCRIPT_2026-12-15.md`; Revoke A trên Web trước khi B nhận.
**Dừng khẩn:** STOP trên Desktop; nếu không đáp ứng thì ngắt nguồn Follower. Ghi bất thường vào Biên bản.

## HARDWARE TEST READY?
**Phần mềm: có** (Production `45148df`, Desktop 0.3.15 đã cài, backend A→B kiểm trên CSDL thật). **Phần cứng: chưa kiểm được ở đêm nay** (không thấy USB). Điều kiện còn lại: cắm đủ Leader/Follower qua hub, Owner kiểm B-1…B-5 và cho phép bước D.
