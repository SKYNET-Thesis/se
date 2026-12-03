# VISTA — Báo cáo hoàn thiện phần mềm (03/12/2026)

Phạm vi: phần mềm không cần robot. **Phần cứng không kết nối; không có thao tác nào lên robot, serial hay Production.** Mọi kiểm thử chạy trên PostgreSQL local dùng một lần, API local, IdP giả lập local và các process Edge Agent thật.

## 1. Bảng tổng hợp

| Component | Implemented | Tests | CI | Local E2E | Production | Accepted |
|---|---|---|---|---|---|---|
| Python Lab (editor + trang học sinh + view giảng viên) | ✔ | vitest 921; Playwright 2/2 (trình duyệt + API + DB + Edge thật, engine mujoco) | #316 xanh ở commit cuối (api, web, database-safety, fresh-bootstrap, runtime, docker, syntax) | ✔ | ✘ | ✘ (chờ owner) |
| Backend Jobs | ✔ (module `python-lab`, migration V *staged*) | jest 1553; DB thật 282 | #316 xanh | 39/39 | ✘ | ✘ |
| Edge Agent | ✔ | 34 unit | #316 xanh | ✔ gồm SIGKILL, API outage, 2 agent song song | ✘ | ✘ |
| Sandbox | ✔ bubblewrap | 14 test cách ly | #316 xanh | ✔ | ✘ | ✘ |
| MuJoCo | ✔ engine thật (URDF SO-101, servo, va chạm tự thân, chuỗi hash trạng thái) | 9 test mô hình thật | #316 xanh | 39/39 với `engine=mujoco` | ✘ | ✘ |
| Safety Guard (Edge) | ✔ | fake driver (500°, NaN, Inf, bước, dt, trạng thái hỏng) | #316 xanh | — | ✘ | ✘ |
| Desktop Safety (LeLab guard) | ✔ PR leduc121/vista_lab#16 | 18 test trên lớp bus LeRobot thật + fake packet writer; Desktop 71/71 | #16 xanh trên ubuntu, windows, macOS | — | ✘ | **✘ — chưa kiểm trên robot thật** |
| Membership Security (M9/M9b) | ✔ auth guard + 41 truy vấn | spec DB thật + jest | #316 xanh | ✔ (hết hạn / chưa bắt đầu / thu hồi) | ✘ | ✘ |
| Curriculum Importer | ✔ (qua API công khai, dry-run, idempotent, chỉ draft) | 7 unit | — | local: 2 course, 11 module, 49 lesson, 49 objective; 812/812 câu hỏi xem trước hợp lệ | ✘ | ✘ |
| Session Refresh | ✔ (`0751df2`) | 69 unit; harness thật 11/11 | #15 xanh tại `0751df2` | harness: API thật + IdP giả; **chưa Supabase thật, chưa UI Electron** | ✘ | ✘ |
| UI Polish | một phần: Python Lab + chip guard/operator ở Robot Station | vitest/Desktop tests | — | Playwright (Python Lab) | ✘ | ✘ |

## 2. Bằng chứng chính
- **Local E2E** `edge/ubuntu-agent/e2e/run_local_e2e.py`: engine mock PASS 38; engine mujoco PASS 39 (thêm ca va chạm). FAIL 0. 1 BLOCKED (hardware ownership: không có đường vật lý), 1 NOT_RUN (trạng thái phê duyệt). Bằng chứng: `edge/ubuntu-agent/e2e/last-run-evidence-{mock,mujoco}.json`.
- **MuJoCo**: không đổi nhãn `mock`. Server từ chối báo cáo `mujoco` thiếu bằng chứng (hash mô hình, hash trạng thái, số bước vật lý, không va chạm). Giới hạn: chỉ va chạm tự thân, không có bàn/vật, không mô phỏng kẹp vật.
- **Importer**: dry-run xác nhận checksum, tính toàn vẹn tham chiếu, tách `teacher_restricted`. Chạy lần hai: toàn bộ `exists` (idempotent). Không publish; 0 câu hỏi được commit; không có đáp án nào lộ ra view học sinh.
- **Session refresh** `scripts/operator-refresh-acceptance.cjs` (PR #15): đăng nhập, sống 3 giờ qua refresh tự động, refresh thất bại fail-closed, thu hồi membership, membership hết hạn / chưa bắt đầu (nhờ sửa M9), sai tổ chức, logout, token hết hạn không có refresh token.

## 3. Tách bạch trạng thái
- **Physical Python Execution: NOT_RUN / NOT_ACCEPTED** (không có driver Follower được commissioning; `mode=physical` bị API và ràng buộc DB chặn).
- **Academic Approval: PENDING.** **Production Import: NOT_RUN.** **Production Deployment: NOT_RUN.**
- Teleoperation thật đã được owner quan sát PASS **trước khi có guard**; guard cần nghiệm thu lại trên robot (xem Known Limitations).

## 4. Pull request
| PR | Nội dung | Trạng thái |
|---|---|---|
| SKYNET-Thesis/se#316 (draft, base develop) | Python Lab, Edge, MuJoCo, M9/M9b, importer | draft; không merge |
| leduc121/vista_lab#15 | Robot Control Station + Operator + refresh | giữ nguyên, thêm harness nghiệm thu |
| leduc121/vista_lab#16 (draft, xếp chồng #15) | LeLab action guard + chip UI | draft |
