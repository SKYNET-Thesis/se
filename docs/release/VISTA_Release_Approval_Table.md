# VISTA — Bảng phê duyệt release (Production Python Lab) — 03/12/2026

**Chưa có gì được merge, deploy, áp dụng migration hay cấu hình trên Production.** Bảng này liệt kê các bước theo đúng thứ tự bắt buộc của hệ thống release hiện có, bằng chứng đã có và việc chỉ owner làm được. Đánh dấu ☐ khi duyệt.

## A. Thứ tự bắt buộc (do pipeline ép buộc, không phải lựa chọn)
`main` → CI xác nhận → **Production Database Release (scope R-V)** → **schema-gate** → deploy API/Web → ghi danh Edge → E2E Production.
Lý do thứ tự: `schema-gate` (read-only `compat`) **từ chối deploy API/Web** khi Production thiếu migration mà bản build yêu cầu; workflow DB release chỉ chạy trên `main` với `expected_main_sha` = đầu của `main`. Vì vậy sau khi merge, API mới sẽ **tự bị chặn cho đến khi R-V được áp dụng** (đã định: "fail closed", API đang chạy không bị đụng).

| # | Bước | Ai | Chi tiết cụ thể | Bằng chứng hiện có | Rollback | Duyệt |
|---|---|---|---|---|---|---|
| 1 | ✔ **Đã chạy lúc 2026-12-03T07:54:05Z — PASS** (59 hợp lệ; hết hạn 0; chưa bắt đầu 0; staff `robot.control` bị ảnh hưởng 0; lệch tổ chức 0). **Chạy lại ngay trước migration và trước deploy API** (dữ liệu có thể đổi) | Owner | `docs/operations/MEMBERSHIP_IMPACT_RUNBOOK.md` + `membership_window_impact.single_query.sql`; gửi JSON cho tôi | SQL đã kiểm trên DB local | — (chỉ đọc) | ☐ |
| 2 | Xử lý nhóm B/C, staff có `robot.control` (nếu có) | Owner | gia hạn `ends_at`/sửa ngày qua quy trình quản trị; không sửa bằng SQL ghi | tôi đánh giá sau khi nhận JSON | — | ☐ |
| 3 | Xác nhận Production đã áp dụng D…U | Owner | `scripts/verify_production_release_rv.py --preview` (đọc ledger) hoặc xem ledger `vista_schema_migrations` | verifier + test | — | ☐ |
| 4 | Merge PR #316 vào `develop`, rồi `develop` → `main` (theo quy trình hiện có của nhóm) | Owner | PR draft #316 (CI xanh ở `84883b2`); **tôi không merge** | CI: api, web, database-safety, fresh-bootstrap, validate-inventory, docker, runtime, syntax | revert merge | ☐ |
| 5 | Production Database Release, **scope `R-V`** | Owner + reviewer | Actions → "Production Database Release": `scope=R-V`, `backup_mode` (managed hoặc logical), `expected_main_sha` = 40 ký tự đầu `main`; environment `production-database-apply` yêu cầu reviewer | diễn tập **76/76**; 9 test Postgres; fresh bootstrap CI xanh | `docs/operations/PRODUCTION_DB_RELEASE_RV.md` (DROP 4 bảng khi chưa có dữ liệu; sau đó dùng backup) | ☐ |
| 6 | ✔ Owner báo đã thêm 2 khóa. **BẮT BUỘC xoay `DEVICE_TOKEN_SECRET`** (từng lộ một phần trong ảnh chụp) trước khi Production dùng. Tôi không đọc/đổi secret; cấu hình được xác nhận gián tiếp qua việc API khởi động + health sau deploy (API từ chối khởi động nếu khóa thiếu/ngắn) | Owner | khóa `DEVICE_PROVISIONING_ENABLED=true` và `DEVICE_TOKEN_SECRET` (chuỗi ngẫu nhiên ≥ 48 ký tự, tạo bằng `openssl rand -base64 48`); deploy script chuyển nguyên các khóa này vào `/opt/vista/api.env`; **không dùng lại secret khác, không ghi vào Git** | `production-config.ts` kiểm tra và từ chối khởi động nếu thiếu/ngắn | xóa khóa → API không có route thiết bị | ☐ |
| 7 | Deploy API + Web | Owner | tự động sau CI `main` (`Auto Deploy`) hoặc dispatch `Education CI` với `action=deploy`; môi trường `aws-demo` cần reviewer | schema-gate + health check của deploy script | action `rollback` (không bị schema-gate; chú ý rollback-guard) | ☐ |
| 8 | Ghi danh thiết bị Edge Production | School Admin | `deploy/register_device.py --api <API_URL>/api/v1 --org <ORG> --name ubuntu-edge-01` (mật khẩu nhập tại chỗ), rồi trên Ubuntu: `vista-edge enroll --api … --code …`, `vista-edge restart`, `vista-edge status` | đã kiểm toàn bộ luồng với API local | `vista-edge stop`; School Admin thu hồi thiết bị (revoke) | ☐ |
| 9 | E2E Production | Owner + tôi hướng dẫn | tài khoản Student/Instructor thật do owner cung cấp trực tiếp trên trình duyệt (tôi không nhận mật khẩu); xem mục C | kịch bản local 6/6 | hủy job; `vista-edge stop` | ☐ |

## B. Bảng cổng (Gate)
| Gate | Status | Evidence | Owner Action |
|---|---|---|---|
| Ubuntu Edge Service | ✔ **chạy local/test**; ⛔ chưa trỏ Production | systemd user service đã cài và `enabled`, Linger=yes; `vista-edge status` 5/5 cổng; `kill -9` → tự sống lại (`NRestarts=1`); journald; giới hạn `MemoryMax=2G`, `TasksMax=256` đã kiểm; job thật xử lý qua dịch vụ (sự kiện audit ghi đúng thiết bị) | bước 8 (sau khi duyệt) |
| Edge Heartbeat | ✔ local | `last_seen_at` của thiết bị cập nhật mỗi 15 s; `vista-edge status` → heartbeat `active`, độ trễ ~28 ms | xem lại sau bước 8 trên Production |
| MuJoCo on Edge | ✔ local | `status`: engine `mujoco 4.1.0`, hash mô hình, 2400 bước vật lý; job qua dịch vụ: 3600 bước, `COMPLETED`; E2E mujoco 39/39 | — |
| Membership Impact | ⏳ chờ số liệu Production | SQL một câu + runbook; đã kiểm trên DB local | bước 1–2: chạy và gửi JSON |
| R/V Release Scope | ✔ chuẩn bị, **chưa duyệt** | scope `R-V`, manifest ghim SHA, verifier `rv` 76/76, fresh-bootstrap CI xanh, validate-inventory xanh, tài liệu phát hành/rollback | bước 3–5 |
| Production API Readiness | ⏳ | code + CI xanh; **phụ thuộc** bước 5 (schema) và bước 6 (secret cấu hình); schema-gate sẽ chặn nếu thiếu | bước 5, 6, 7 |
| Production Web Readiness | ⏳ | bundle có `/python-lab`, `/teacher/python-jobs`; vitest 922, Playwright 3/3, `tsc` sạch; cùng pipeline deploy | bước 7 |
| Production E2E | ⛔ NOT_RUN | chỉ chạy được sau bước 5–8; kịch bản và tiêu chí PASS ở mục C | bước 9 |

## C. Tiêu chí PASS của E2E Production (để tôi xác nhận bằng bằng chứng, không suy diễn)
1. Student đăng nhập Production → `/python-lab` → **Run simulation** → `COMPLETED`, nhãn `Simulation passed (mujoco)`, `mjSteps` > 0.
2. DB (read-only): job có `claimed_by_device_id` = thiết bị Edge Production, `result.simulation.engine='mujoco'`, `modelSha256` khớp `vista-edge status`.
3. `journalctl --user -u vista-edge-agent` có `job_claimed` đúng job đó.
4. Student nộp vào một bài tập Python (giảng viên tạo qua API tạo bài có `language:"python"`), Instructor thấy bài nộp ở Submissions; **không có điểm tự động**.
5. Chương trình lỗi (`x = (`, 500°) bị từ chối với chẩn đoán rõ; nút "Run on real robot" vẫn tắt; `mode=physical` bị từ chối (403).
Kết quả chỉ được ghi **ACCEPTED** sau khi 1–5 đều có bằng chứng.

## D. Những gì KHÔNG nằm trong release này
Thực thi vật lý; công tắc UI tạo bài Python; import câu hỏi/rubric/PDF (mapping `PENDING_ACADEMIC_DECISION`); nghiệm thu guard Desktop trên robot; refresh Operator với Supabase thật.
