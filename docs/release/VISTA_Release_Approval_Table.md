# VISTA — Bảng phê duyệt release cuối (03/12/2026)

**Chưa có gì được merge, deploy, áp dụng migration hay cấu hình trên Production.** Cột cuối phân biệt: **[Tự kiểm tra]** = tôi/CI kiểm được không cần quyền Production; **[Owner]** = chỉ owner làm được hoặc phải duyệt.

| # | Step | Action | Preconditions | Evidence | Risk | Owner Approval |
|---|---|---|---|---|---|---|
| 1 | Merge #316 → `develop` | Owner merge PR (draft → ready) | CI xanh ở commit cuối; không còn P0 | CI #316 xanh (xem báo cáo cổng); regression local 0 FAIL không giải thích được trong phạm vi thay đổi | Thấp: thêm bảng/route mới; đổi cách tính membership (xem bước 4) | ☐ **[Owner]** — CI **[Tự kiểm tra]** |
| 2 | Merge `develop` → `main` | Theo quy trình release của nhóm | Bước 1 xong; `expected_main_sha` = đầu `main` sau merge | `main` kích hoạt `Education CI`; `Auto Deploy` bị `schema-gate` chặn đến khi R-V áp dụng (đã chứng minh trên DB dùng một lần) | Thấp (chưa deploy được) | ☐ **[Owner]** |
| 3 | Xác minh backup Production | Chọn `backup_mode` (managed/logical) trong workflow; xem job `backup` và bằng chứng | Quyền workflow `production-database-*` | **Chưa xác minh** — tôi không có quyền; workflow có kiểm tra khôi phục vào PostgreSQL 17 dùng một lần và job `apply` kiểm lại bằng chứng | **Cao nếu bỏ qua**: rollback sau khi có dữ liệu thật phải dùng backup | ☐ **[Owner]** |
| 4 | Chạy lại SQL tác động membership | `membership_window_impact.single_query.sql` trên Supabase SQL Editor, ngay trước bước 5 **và** bước 7 | — | Lần 07:54:05Z: 59 hợp lệ; hết hạn 0; chưa bắt đầu 0; staff `robot.control` bị ảnh hưởng 0; lệch tổ chức 0. **Dữ liệu có thể đổi** | Người hết hạn mất quyền khi API mới chạy | ☐ **[Owner]** chạy; tôi đánh giá JSON |
| 5 | Áp dụng R/V | Actions → "Production Database Release": `scope=R-V`, `backup_mode`, `expected_main_sha`; reviewer duyệt môi trường `production-database-apply` | Bước 2, 3, 4 xong; D…U đã áp dụng | Manifest + SHA-256 đã kiểm (R `8f776afb…`, V `15a3a9ef…`); scope `R-V` ghim đúng; diễn tập 76/76; `fresh-bootstrap` CI xanh; verifier `rv` chạy sau apply | Trung bình: +4 bảng; không đổi bảng cũ. **Rollback sau khi có dữ liệu thật không đơn giản** (xem runbook) | ☐ **[Owner]** + reviewer |
| 6 | Xác minh schema gate | `schema-gate` chạy tự động ở bước 7; có thể chạy trước bằng `production_db_release.py compat` (đọc ledger) | Bước 5 xong | **[Tự kiểm tra]** đã chứng minh: DB trước R-V → *"migrations not applied: R, V … the running API was not touched"* (chặn); sau R-V → `compatible` | Thấp (read-only, fail-closed) | ☐ **[Owner]** xác nhận kết quả trên Production |
| 7 | Deploy API + Web | `Auto Deploy`/dispatch `Education CI action=deploy`; reviewer môi trường `aws-demo` | Bước 5–6; **owner đã xoay `DEVICE_TOKEN_SECRET`** và có `DEVICE_PROVISIONING_ENABLED=true` trong secret; chạy lại SQL (bước 4) | Cấu hình được xác nhận gián tiếp: API từ chối khởi động nếu thiếu/ngắn; `/health` sau deploy. Không secret nào trong log (đã quét) | Trung bình; rollback bằng `action=rollback` (không bị schema-gate) | ☐ **[Owner]** |
| 8 | Ghi danh Edge Production | School Admin thêm thiết bị trên web → `vista-edge enroll --api <API> --code <mã>` → `vista-edge restart` → `vista-edge status` | Bước 7 xong | Toàn bộ luồng đã chạy trên API local (UI → mã một lần → Online → thu hồi); preflight/cài/gỡ đã thử | Thấp: thiết bị chỉ mô phỏng, không serial | ☐ **[Owner]** (School Admin thao tác; tôi hướng dẫn) |
| 9 | E2E Production | 5 tiêu chí PASS trong mục dưới | Bước 8 xong; tài khoản demo do owner nhập trực tiếp | Kịch bản local 6/6 | Thấp (chỉ dữ liệu demo) | ☐ **[Owner]** xác nhận; ghi ACCEPTED chỉ khi có bằng chứng |

## Tiêu chí PASS của E2E Production
1. Student: Python Lab → Run simulation → `COMPLETED`, nhãn `Simulation passed (mujoco)`, `mjSteps` > 0.
2. DB (đọc): job có `claimed_by_device_id` = thiết bị Edge Production; `result.simulation.engine='mujoco'`; `modelSha256` khớp `vista-edge status`.
3. `vista-edge logs`: `job_claimed` đúng job.
4. Student nộp vào bài tập Python; Instructor thấy bài nộp; không điểm tự động.
5. Chương trình lỗi/500° bị từ chối; nút "Run on real robot" tắt; `mode=physical` bị từ chối (403).

## Chưa nằm trong release này
Thực thi vật lý; import câu hỏi/rubric/PDF (`PENDING_ACADEMIC_DECISION`); nghiệm thu guard Desktop trên robot; refresh Operator với Supabase thật.


## Scope W (mới, 04/12/2026) — hỗ trợ kỹ thuật thiết bị + "Hỏi giảng viên"
**Độc lập với R-V; chưa được duyệt; chưa có gì chạy trên Production.** Chi tiết: `docs/operations/PRODUCTION_DB_RELEASE_W.md`. Nếu owner **không** duyệt W, vẫn có thể phát hành R-V: API đã gộp module `support` sẽ báo lỗi chỉ ở các route mới (`/support/*`, `/me/questions*`…) vì bảng chưa có, route cũ không ảnh hưởng — **do đó nếu W chưa duyệt, hãy ẩn/không quảng bá 4 màn hình mới (menu Ask instructor, Student questions, Device support, Support inbox) hoặc chờ W áp dụng trước khi deploy API.**

| # | Step | Action | Preconditions | Evidence | Risk | Owner Approval |
|---|---|---|---|---|---|---|
| W1 | Backup đã xác minh (sau R-V) | như bước 3 | R-V đã áp dụng + verify xanh | Chưa — owner/workflow | Thấp | ☐ **[Owner]** |
| W2 | Áp dụng W | Actions → "Production Database Release": `scope=W`, `backup_mode`, `expected_main_sha`; reviewer `production-database-apply` | W1 xong | Diễn tập 69/69 trên DB dùng một lần; test DB 7/7 (xem tài liệu W) | Thấp: +5 bảng rỗng, không đổi dữ liệu cũ, không quyền/biến môi trường mới | ☐ **[Owner]** |
| W3 | Xác minh | `verify_production_release_w.py --verify` (69 kiểm tra) | W2 xong | — | — | ☐ **[Owner/CI]** |
| W4 | Deploy API/Web chứa module `support` | như bước 7 (sau W3) | W3 xanh | Build/jest/vitest/E2E local xanh | Thấp | ☐ **[Owner]** |
| W5 | Chính sách bảo hành | Owner điền và duyệt `docs/policies/WARRANTY_AND_MAINTENANCE_POLICY_DRAFT.md` | — | DRAFT, mọi điều khoản `PENDING_OWNER_POLICY_APPROVAL` | — | ☐ **[Owner/Pháp lý]** |
