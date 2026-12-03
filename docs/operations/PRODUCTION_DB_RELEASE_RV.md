# Production database release — scope R-V (device provisioning + Student Python Lab jobs)

**Trạng thái: PROPOSED, NOT APPROVED.** Không chạy migration nào lên Production khi chưa có phê duyệt của owner. Tài liệu này chỉ mô tả cách phát hành khi được duyệt.

| Mục | Nội dung |
|---|---|
| Scope | `R-V` trong `database/release-scopes.json` (workflow "Production Database Release" chỉ chạy scope đã định nghĩa) |
| Migration | `20261203_r_device_provisioning` (R) → `20261203_v_python_lab_jobs` (V); SHA-256 ghim trong manifest và scope |
| Phụ thuộc | D-L, N, O-Q, S, T-U đã áp dụng (`requiresApplied`); V cần R (`robot_devices`) |
| Thay đổi | +4 bảng (+4 RLS, +4 policy), +1 quyền `education.devices.manage` cấp cho school_admin. Không đổi bảng/cột/policy/trigger/function sẵn có, không ghi lại dòng nào |
| Catalog | trước 92/50/49/22/15 → sau 96/54/53/22/15 (tables/rls/policies/triggers/functions), đo trên DB dùng một lần bootstrap từ `origin/develop` và từ manifest mới |
| Verifier | `scripts/verify_production_release_rv.py` (`--preview`, `--snapshot`, `--verify`; mọi truy vấn trong `BEGIN READ ONLY`) |

## Thứ tự
1. **Backup đã xác minh** (`scripts/production_db_backup.py`, theo quy trình release hiện có).
2. `--preview` trên Production (chỉ đọc): xem số liệu, đặc biệt `membership_impact_of_the_api_change` (xem dưới).
3. `--snapshot` trước khi áp dụng.
4. Workflow "Production Database Release", scope `R-V`, reviewer duyệt.
5. `--verify` sau khi áp dụng: 76 kiểm tra (ledger, catalog, RLS, quyền chính xác, policy, bảng rỗng, CHECK `mode='simulation'`, quyền school_admin, mọi dòng cũ không đổi).
6. **Sau đó** mới deploy API có module `python-lab` với `DEVICE_PROVISIONING_ENABLED=true` và `DEVICE_TOKEN_SECRET` (≥ 48 ký tự).

## Tương thích ngược
API cũ bỏ qua 4 bảng mới. API mới cần các bảng này cho route job/thiết bị (route cũ không phụ thuộc). Vì vậy: **migration trước, API sau**.

## Tác động dữ liệu hiện có
Không dòng nào bị ghi lại. Điều duy nhất đổi hành vi Production là **bản sửa API** đi kèm (membership chỉ có hiệu lực trong `[starts_at, ends_at)`): `--preview` báo số membership active nhưng đã hết hạn / chưa bắt đầu, theo vai trò và số tổ chức (không có định danh). Cần owner xem kết quả này trước khi deploy API.

## Rollback
- Trước khi API mới chạy trên bảng: `DROP TABLE public.python_lab_job_events; DROP TABLE public.python_lab_jobs; DROP TABLE public.device_enrollment_challenges; DROP TABLE public.robot_devices;` và gỡ quyền `education.devices.manage` (xem header của R). Không có dữ liệu cũ để mất.
- Sau khi đã có dữ liệu thật (thiết bị, job): không DROP; dùng backup + khôi phục, hoặc vô hiệu hóa bằng `DEVICE_PROVISIONING_ENABLED=false`.
- Code API: quay lại image trước.

## Kiểm thử đã chạy (môi trường dùng một lần, không phải Production)
- `tests/database/test_rv_verifier_postgres.py`: 9 test (scope, SQL cộng thêm/idempotent/không giao dịch, bảng audit chỉ INSERT/SELECT, phát hiện quyền thừa/RLS tắt/mất CHECK, job vật lý và trạng thái sai bị DB từ chối, nâng cấp áp hai lần trong một giao dịch rollback).
- Diễn tập đầy đủ: DB ở trạng thái `origin/develop` → snapshot → áp R và V → verify: **76/76**.
- Bootstrap từ manifest mới + `dev-schema-expectation.json` tái tạo; `test_migration_manifest`, `test_production_db_release`, `test_bootstrap_dev_database`, `test_km_migration_contract` đạt.
