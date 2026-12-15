# VISTA — Kịch bản demo 04/12/2026 (chỉ dùng trạng thái đã kiểm chứng)

## Lộ trình thời gian
**Bản đầy đủ 12–15 phút:** (1) 1′ mở đầu + nhãn SIMULATION → (2) **School Admin thêm thiết bị Edge** 2′ (mục 3A) → (3) Student Python Lab 4′ (mục 3) → (4) lỗi có chủ đích 1′ → (5) nộp bài + Instructor xem/chấm 3′ → (6) Edge/heartbeat/MuJoCo chứng minh 2′ → (7) 1′ kết, giới hạn.
**Bản rút gọn 5 phút:** đăng nhập Student → **Run simulation** → COMPLETED + nhãn `mujoco` → **Submit to assignment** → Instructor mở **Submissions** → chỉ `vista-edge status`.


Mọi thứ chạy **local, loopback, dùng một lần**. Đã chạy lại từ đầu bằng `scripts/demo/start_local_demo.sh` và duyệt bằng trình duyệt thật (`web/robot-edu/scripts/demo-walkthrough.mjs`: 6/6 bước, đăng nhập bằng form thật qua IdP giả lập local). **Không có robot, không serial, không Production.**

## Cập nhật 04/12/2026 — chế độ Production, commit đã kiểm chứng, phương án dự phòng local
* **Commit Production đã kiểm chứng (known-good): `84aa30f319763392b06500a151699b8dc4765ef4`** — web `https://skynex.best`, API `https://api.skynex.best` (cả hai báo đúng SHA này; xem `VISTA_Production_Evidence_20261204.md`). **Chưa đóng băng**: chỉ đóng băng (tag) sau khi `VISTA_Production_E2E_Runbook_20261204.md` đạt PASS toàn bộ.
* **Bản 5 phút (Production, sau khi E0–E2 PASS):** Student đăng nhập → `/python-lab` → Run simulation → `COMPLETED` + `Simulation passed (mujoco)` → Submit vào bài Python → Instructor mở bài nộp. Nhắc rõ: mô phỏng, không robot thật.
* **Bản 12–15 phút (Production):** mục 3A (School Admin thêm thiết bị, Online) → mục 3 (Python Lab + lỗi có chủ đích) → 3C (hỗ trợ kỹ thuật, bảo hành **Unknown**) → 3B (Hỏi giảng viên) → tách tenant (trường khác nhận "not found") → Instructor chấm. Mục vật lý SO-101 **chỉ** nếu owner đã duyệt nghiệm thu vật lý; hiện chưa.
* **Chỉ làm khi đã PASS:** mọi mục trên Production phụ thuộc E0–E7; mục nào chưa PASS thì nói "đã triển khai, chưa nghiệm thu Production".
* **Dự phòng local (không phụ thuộc Production):** `scripts/demo/start_local_demo.sh` (một lệnh; chạy lại sau khi khởi động máy). Lưu ý: sau khi Edge của máy này được ghi danh vào Production, script sẽ tự bật một agent Edge riêng cho local (không dùng service systemd đang trỏ Production).
* **Giới hạn phải nói:** chính sách bảo hành là DRAFT; không có thông báo email/push; Desktop mới (guard, onboarding, refresh) chưa nằm trong bản phát hành Desktop công bố; Physical Accepted = chưa.

## 0. Khởi động (một lệnh, ~1–3 phút; chạy lại sau mỗi lần khởi động máy)
```
cd ~/Code/vista/se-student-python-edge
scripts/demo/start_local_demo.sh
```
Script tự: dựng PostgreSQL + API nếu chưa có, IdP giả lập, venv Edge (cần `bubblewrap`), tạo tài khoản demo + bài tập Python + thiết bị Edge, bật web, bật Edge Agent với MuJoCo. Dừng: `scripts/demo/stop_local_demo.sh`.

## 1. URL local
| Thành phần | URL |
|---|---|
| Web LMS (mở bằng Chrome) | `http://127.0.0.1:4173` |
| Education API | `http://127.0.0.1:3001/api/v1` (health: `/health`) |
| IdP giả lập (không phải Supabase thật) | `http://127.0.0.1:54323` |

**URL Production:** không được ghi trong repo nên báo cáo này không đoán; owner điền khi demo. Production **chưa có** scope R-W (R, V, W) và chưa deploy API/web mới, nên các mục 3, 3A, 3B, 3C chỉ chạy được trên **local**; không mô tả chúng là đã chạy trên Production. Phương án dự phòng khi Production lỗi/chưa duyệt: chạy toàn bộ trên local bằng `scripts/demo/start_local_demo.sh`. Mục vật lý (SO-101) **không** nằm trong demo trừ khi owner đã duyệt nghiệm thu vật lý (xem `VISTA_Physical_SO101_Acceptance_Report.md`).

## 2. Tài khoản demo (mật khẩu KHÔNG nằm trong báo cáo)
Email và vai trò: `/tmp/vista-demo/setup.json`. Mật khẩu sinh ngẫu nhiên mỗi lần chạy, chỉ ở `/tmp/vista-demo/accounts.json` (quyền 600): `cat /tmp/vista-demo/accounts.json`.
| Vai trò | Email | Dùng cho |
|---|---|---|
| Student | `phase243-student@vista.test` | Demo A, B |
| Instructor | `phase243-instructor@vista.test` | Demo A, B (xem/chấm bài) |
| School Admin | `phase243-school-admin@vista.test` | cấp mã ghi danh Edge (đã làm sẵn) |
| System Admin | `phase243-admin@vista.test` | quản trị |

## 3A. School Admin thêm thiết bị (≈2 phút, tùy chọn)
Đăng nhập **School Admin** → **Edge devices** (`/school/devices`): chỉ vào cột **Connection = Online** và **Last heartbeat** của thiết bị Edge đang chạy, nhãn **Physical robot: never**. Gõ tên → **Generate enrollment code** → khung mã hiện **một lần** kèm lệnh `vista-edge enroll …` (nói: mã dùng một lần, hết hạn 24 giờ; School Admin không cần AWS/SQL). Bấm **Revoke** trên thiết bị vừa tạo để cho thấy "Not allowed to run jobs". **Đừng revoke thiết bị Edge đang dùng cho demo.** Hướng dẫn đầy đủ: `docs/guides/SCHOOL_ADMIN_EDGE_DEVICE_GUIDE.md`.

## 3B. Hỗ trợ học tập — "Hỏi giảng viên" (≈2 phút, tùy chọn; **chỉ local**, chưa deploy Production)
1. **Student** → menu **Ask instructor** → chọn lớp, nhập tiêu đề + câu hỏi → **Send to instructor** (trạng thái *Waiting for instructor*). Nội dung `<b>…</b>` hiện dạng chữ thường (không bị diễn giải HTML).
2. **Instructor** → **Student questions** → mở câu hỏi → **Send reply** (trạng thái *Answered*).
3. **Student** → trang hiện "1 new answer" → đọc → **Follow-up** hoặc **Mark as resolved**.
4. Nói rõ: học sinh khác, giảng viên lớp khác, trường khác đều nhận "not found"; thông báo là bộ đếm trong ứng dụng, không gửi e-mail; không có chat thời gian thực/diễn đàn.

## 3C. Hỗ trợ kỹ thuật thiết bị (≈2 phút, tùy chọn; **chỉ local**, chưa deploy Production)
1. **School Admin** → **Device support** → chọn thiết bị (hiển thị *Warranty: Unknown — no verified warranty record*) → danh mục + tóm tắt + mô tả → **Send to VISTA support** (*Open*).
2. **System Admin** → **Support inbox** → mở yêu cầu → **Assign to me** → **Start / reopen work** → nhắn tin → **Ask school for information**; ghi **Warranty record** (ACTIVE + nhà cung cấp + hạn) — chỉ khi đã kiểm tra giấy tờ.
3. **School Admin** thấy phản hồi và *Active (verified)*, trả lời, bấm **Start / reopen work**; operator **Mark resolved**; School Admin **Close**.
4. Nói rõ: đây là **yêu cầu hỗ trợ, không phải yêu cầu bảo hành**; chính sách bảo hành là **DRAFT chưa duyệt** (`docs/policies/WARRANTY_AND_MAINTENANCE_POLICY_DRAFT.md`); không hứa miễn phí sửa/thay, thời gian phản hồi hay thời hạn bảo hành; trường khác/học sinh nhận "not found".

## 3. Demo B — Python → Edge → MuJoCo → LMS (≈6 phút) — **MÔ PHỎNG**
Thứ tự màn hình và nút bấm:
1. **Đăng nhập** `http://127.0.0.1:4173/login` bằng Student. Thanh trái: mục **Python Lab** (dưới "Build").
2. **Python Lab** (`/python-lab`). Chỉ vào nhãn **SIMULATION** và **No robot connected**; nút **Run on real robot (unavailable)** bị tắt. Editor đã có sẵn chương trình mẫu (starter code, tô màu cú pháp).
3. Bấm **Run simulation**. Trạng thái đổi: *Queued → Running in the sandbox → Simulating the robot plan → COMPLETED* (vài giây).
4. **Kết quả mong đợi** (đã chạy thật): Console `done`; **Robot plan (7 commands)**; khung xanh: `Simulation passed (mujoco) — 15.4s, 7700 physics steps, max tracking error ~1°, no self-collision. Simulated only; no robot moved.`
5. **Hand in this run**: chọn *Python Lab — Demo assignment* (danh sách có thể còn vài bài Python từ lần test; chọn bài "Demo"), bấm **Submit to assignment** → "Submitted to your instructor… Nothing is graded automatically."
6. **Lỗi có chủ đích** (tùy chọn): xóa nội dung, gõ `x = (` → Run → báo **Syntax error (line 1)**. Gõ `robot.move_joint('elbow_flex', 500)` → bị từ chối (ngoài giới hạn), không chạy. Chương trình va chạm (`shoulder_pan 60`, `shoulder_lift 90`, `elbow_flex 60`, mỗi lệnh 3 giây) → thất bại với **COLLISION** do MuJoCo.
7. Đăng xuất, đăng nhập **Instructor**: **Python Lab runs** (`/teacher/python-jobs`) → chọn một dòng COMPLETED → chương trình, console, engine. Rồi **Submissions** (`/teacher/submissions`) → mở bài nộp: thấy **Python source** + plan; chấm bằng rubric hiện có (Sequence /6, Safety /4) và **Release grade & feedback** (luồng LMS sẵn có).

**Chương trình Python mẫu ngắn** (nếu cần gõ lại):
```python
robot.home()
robot.move_joint("shoulder_pan", 30, 2)
robot.move_joint("elbow_flex", 40, 2)
robot.open_gripper()
robot.wait(1)
robot.close_gripper()
robot.home()
print("done")
```

## 4. Cách chứng minh MuJoCo là thật (không phải nhãn)
- UI hiện `Simulation passed (mujoco) … 7700 physics steps … max tracking error`: con số bước vật lý và sai số bám là của vòng lặp `mj_step`.
- Log Edge: `grep agent_start /tmp/vista-demo/agent.log` có `"engine": "mujoco"`.
- DB (chỉ đọc): `docker exec vista-int-pg psql -U vista_test -d vista_test_int -Atc "select result->'simulation'->>'engine', result->'simulation'->>'mjSteps', left(result->'simulation'->>'modelSha256',16), left(result->'simulation'->>'stateDigest',16) from public.python_lab_jobs where result->'simulation'->>'engine'='mujoco' order by created_at desc limit 1"` → `mujoco | 7700 | <hash mô hình> | <hash trạng thái>`.
- Server **từ chối** báo cáo gắn nhãn `mujoco` mà thiếu hash mô hình, hash trạng thái, số bước vật lý hoặc có va chạm.
- Va chạm: chương trình ở bước 6 thất bại với COLLISION — chỉ một engine vật lý thật mới tạo ra kết quả này.
- Mô hình: URDF SO-101 trong `web/robot-edu/public/assets/so101` (hash mô hình có trong báo cáo job).

## 5a. Edge là dịch vụ systemd (đã cài, chạy local)
| Việc | Lệnh |
|---|---|
| Trạng thái + tự kiểm (identity, bubblewrap, MuJoCo, heartbeat, không serial) | `vista-edge status` |
| Heartbeat | `vista-edge status` → `api_auth_and_heartbeat.heartbeat: "active"`; DB: `docker exec vista-int-pg psql -U vista_test -d vista_test_int -Atc "select name, now()-last_seen_at from public.robot_devices where name='ubuntu-edge-systemd'"` (≤ ~15 s) |
| Log job | `vista-edge logs -f` (dòng `job_claimed`) ; audit: bảng `python_lab_job_events` |
| Khôi phục dịch vụ lỗi | `vista-edge restart`; nếu vẫn lỗi: `vista-edge status` đọc trường `error`; cài lại: `edge/ubuntu-agent/deploy/install_user_service.sh` |
| Khôi phục sau khi máy khởi động lại | `scripts/demo/start_local_demo.sh` (dựng lại DB/API/web, đăng ký lại thiết bị local, khởi động lại dịch vụ) |

## 5. Xem log của Edge
`tail -f /tmp/vista-demo/agent.log` — JSON mỗi dòng: `agent_start`, `job_claimed`, `offline`, `result_rejected`, `lease_lost_discarding`. Không có token/khóa trong log (đã kiểm). Job và audit: bảng `python_lab_jobs`, `python_lab_job_events`.

## 6. Nếu Edge offline
- Triệu chứng: job đứng ở **Queued**.
- Kiểm tra: `pgrep` không cần — xem `/tmp/vista-demo/agent.log` (dòng `offline`), hoặc `curl http://127.0.0.1:3001/api/v1/health`.
- Khởi động lại Edge: `scripts/demo/start_local_demo.sh` (idempotent) hoặc chỉ agent: `cd edge/ubuntu-agent && .venv/bin/python -m vista_edge.agent run --identity /tmp/vista-demo/edge/device.json --engine mujoco`.
- Job đang chờ sẽ được nhận ngay khi agent trở lại (đã kiểm: chịu mất kết nối API, kill giữa job → requeue). Job không có Edge sau 1 giờ → `TIMED_OUT`.
- Thiếu `bubblewrap` hoặc MuJoCo/mô hình: agent không khởi động (báo lỗi rõ), **không** tự chuyển sang `mock`.

## 7. Demo A — LMS (5–7 phút)
Student: **Courses/Catalog** → mở khóa học → đọc bài → làm quiz → **My Learning/Assignments**. Instructor: **Submissions** → xem và chấm. (Dữ liệu là fixture local; nội dung giáo trình thật đã nhập dạng draft qua importer, chưa publish.)

## 8. Demo C — Desktop Operator (không robot)
Trên Desktop (PR #15/#16): đăng nhập Operator → Robot Control Station: chip **Operator** (phiên tự làm mới), **Action guard** (đang bật), **Quyền robot: NONE**, **Cho phép motor: CHƯA**. Nói rõ: **không có Live 3D thật** khi không có robot; teleoperation thật đã được owner nghiệm thu trước khi có guard và cần nghiệm thu lại.

## 9. KHÔNG làm / KHÔNG nói khi demo
- Không nói "robot chạy mã học sinh" — mọi thứ là **mô phỏng**. Không bấm cấp phép motor, không Calibration, không mở serial.
- Không nói giáo trình đã được duyệt học thuật (PENDING) hoặc đã publish.
- Không nói đây là Production hay Supabase thật (đăng nhập qua IdP giả lập local).
- Không chạy lệnh nào trên Production; không dùng `--allow-remote` của importer.
- Không dừng container `vista-int-pg` giữa demo (mất dữ liệu).
