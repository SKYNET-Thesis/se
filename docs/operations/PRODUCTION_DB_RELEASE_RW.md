# Production database release — COMBINED scope R-W (R + V + W)

**Trạng thái: PROPOSED, NOT APPROVED. Chưa có gì được áp dụng lên Production.** Owner chọn phương án A (04/12/2026) sau khi phát hiện R-V và W không thể lập kế hoạch riêng từ cùng một manifest. Scope `R-V` và `W` **đã bị gỡ** khỏi `database/release-scopes.json` và khỏi workflow; chỉ còn `R-W`.

| Mục | Nội dung |
|---|---|
| Scope / verifier | `R-W` → `scripts/verify_production_release_rw.py` (tái dùng kiểm tra cấu trúc của `rv`/`w`) |
| Migration (thứ tự áp dụng) | 1. `20261203_r_device_provisioning` → 2. `20261203_v_python_lab_jobs` → 3. `20261204_w_support_and_learning_questions` (SHA-256 ghim trong manifest và scope; **nội dung SQL không đổi**) |
| Phụ thuộc | D…U đã áp dụng (`requiresApplied`, 16 phiên bản, như R-V trước đây) |
| Thay đổi | +9 bảng (+9 RLS, +9 policy), +1 quyền `education.devices.manage` (school_admin). Không đổi bảng/cột/policy/trigger/function sẵn có, không ghi lại dòng nào, không biến môi trường mới cho W |
| Catalog | trước 92/50/49/22/15 → sau 101/59/58/22/15 |
| Vì sao một scope | `build_plan` yêu cầu *toàn bộ manifest = requiresApplied + versions* và *tập pending = versions của scope*; hai scope cùng nằm trong manifest thì không scope nào lập được kế hoạch. R-W giữ nguyên logic an toàn của công cụ (không nới lỏng) |
| Hạn chế | R, V, W phát hành cùng lúc (một lần duyệt, một backup); không thể tách W khỏi R-V. Rollback: xem dưới |
| Ghi chú | Phần đầu (comment) của 3 file SQL còn nhắc "scope R-V"/"scope W" — chỉ là comment, **cố ý không sửa** để giữ nguyên SHA-256 đã ghim |

## Bằng chứng diễn tập (DB dùng một lần, công cụ release thật — KHÔNG phải Production)
Trạng thái đầu: bản sao bootstrap ở mức T-U (16 dòng sổ cái, 92 bảng = `expectedCatalogBefore`).
1. `production_db_release.py plan --scope R-W` → `status: ready`, pending **đúng** `[R, V, W]`, catalog trước 92/50/49/22/15.
2. `snapshot --scope R-W` → ghi số đếm, sổ cái, digest nội dung.
3. `apply --scope R-W --plan … --backup-evidence <file kiểm thử>` → áp dụng một giao dịch; **postflight trong công cụ: 105 đạt, 0 lỗi**. (File backup-evidence ở đây là *tài liệu mẫu của bài kiểm thử*, không phải backup thật.) Bằng chứng: `docs/operations/evidence/rw_rehearsal_20261204_evidence.json`.
4. Sổ cái: R, V, W `executed`; 101 bảng; `plan` lần hai → `nothing_to_do`; verifier độc lập với snapshot trước: 105/105.
5. `compat` sau R-W → `compatible`; với R,V,W chưa áp dụng → **bị chặn**, liệt kê đúng 3 phiên bản.
6. Chuẩn đoán `psql exit 2` trước đó: **lỗi cấu hình, không phải lỗi công cụ** — runner mặc định `sslmode=require`; PostgreSQL cục bộ không có SSL. Dùng `DATABASE_URL=…?sslmode=disable` (và `VISTA_DATABASE_PROJECT_REF` trùng `--expected-project-ref`). Lần chạy công cụ thật còn bắt được một lỗi thật của preview (đọc `robot_devices` trước khi R tồn tại) — đã sửa.
7. Kiểm thử: `test_rw_verifier_postgres.py` 11/11 (scope, thứ tự, quy tắc planner, SQL cộng thêm/idempotent, bảng sự kiện chỉ INSERT, phát hiện quyền thừa/RLS tắt/mất CHECK, DB từ chối job vật lý/bảo hành chưa xác minh/trạng thái sai, áp hai lần + rollback trong một giao dịch); toàn bộ `tests/database` 402 test, 0 lỗi (1 test bootstrap cần nhãn `VISTA_DATABASE_PROJECT_REF`, đạt khi đặt nhãn); validate manifest; workflow safety; API specs support/devices/python-lab 35/35.

## Thứ tự phát hành (sau khi owner duyệt — mỗi bước chờ kết quả)
Xem `docs/release/VISTA_Production_Go_NoGo_20261204.md` (mục "Exact GitHub steps", đã cập nhật cho `R-W`): merge #316 → develop → main; kiểm CI trên main; chạy lại SQL membership; Actions → **Production Database Release** (`scope=R-W`, `backup_mode=logical`, `expected_main_sha`=SHA đầy đủ của `main`); duyệt `production-database-apply` sau khi đọc kế hoạch; xác nhận verifier PASS; chạy lại SQL membership; duyệt `aws-demo` chỉ khi `schema-gate` xanh.

## Rollback
* Trước khi có dữ liệu thật: `DROP TABLE` theo thứ tự ngược W → V → R (header từng migration) và gỡ quyền `education.devices.manage`. Sổ cái không được sửa tay — khôi phục từ backup nếu cần.
* Sau khi có dữ liệu thật: không DROP; khôi phục từ backup đã xác minh, hoặc quay lại image API/web trước (API cũ bỏ qua 9 bảng mới). `DEVICE_PROVISIONING_ENABLED=false` vô hiệu hóa route thiết bị.
* Toàn bộ `apply` chạy trong một giao dịch: lỗi giữa chừng → rollback, sổ cái không ghi.
