> **SUPERSEDED (04/12/2026): scope `W` không còn tồn tại. Migration W được phát hành trong scope hợp nhất `R-W` — xem `PRODUCTION_DB_RELEASE_RW.md`. Nội dung dưới đây chỉ còn giá trị mô tả migration W.**

# Production database release — scope W (hỗ trợ kỹ thuật thiết bị + "Hỏi giảng viên")

**Trạng thái: PROPOSED, NOT APPROVED.** Không chạy migration nào lên Production khi chưa có phê duyệt của owner. **CẢNH BÁO (04/12): khẳng định "độc lập với R-V" bên dưới đã bị bác bỏ — xem `docs/release/VISTA_Production_Go_NoGo_20261204.md` (P0: manifest chứa cả R,V,W nên công cụ release không lập được kế hoạch cho R-V lẫn W). ~~Scope W độc lập với R-V~~: không nằm trong R-V, có phê duyệt riêng; chỉ cần R và V đã áp dụng (`requiresApplied`).

| Mục | Nội dung |
|---|---|
| Scope | `W` trong `database/release-scopes.json` (workflow "Production Database Release" có lựa chọn `W`) |
| Migration | `20261204_w_support_and_learning_questions` (SHA-256 ghim trong manifest và scope) |
| Phụ thuộc | D-L, N, O-Q, S, T-U, R-V đã áp dụng (R cần cho `robot_devices`) |
| Thay đổi | +5 bảng, mỗi bảng RLS bật + 1 policy `vista_app_runtime_backend_access`: `device_support_requests`, `device_support_events` (chỉ SELECT/INSERT), `device_warranty_records`, `learning_help_questions`, `learning_help_messages` (chỉ SELECT/INSERT). **Không** quyền mới, **không** biến môi trường mới, không đổi bảng/cột/policy/trigger/function sẵn có, không ghi lại dòng nào |
| Catalog | trước 96/54/53/22/15 → sau 101/59/58/22/15 (tables/rls/policies/triggers/functions) |
| Verifier | `scripts/verify_production_release_w.py` (`--preview`, `--snapshot`, `--verify`; mọi truy vấn trong `BEGIN READ ONLY`); đăng ký trong `scripts/production_db_release.py` |
| Tên bảng | `learning_questions` **đã tồn tại** (ngân hàng câu hỏi) nên bảng hỏi-đáp dùng tên `learning_help_*` — không đụng bảng cũ |

## Thứ tự (khi được duyệt)
1. R-V đã áp dụng và xác minh (điều kiện tiên quyết). 2. Backup đã xác minh (quy trình hiện có). 3. `--preview` (chỉ đọc) → `--snapshot`. 4. Workflow "Production Database Release", scope `W`, reviewer duyệt. 5. `--verify` (69 kiểm tra). 6. **Sau đó** deploy API có module `support`. Không cần cấu hình Production mới.

## Tương thích ngược
API cũ bỏ qua 5 bảng mới. API mới cần các bảng này cho route `/support/*`, `/education/devices/:id/support-requests|warranty`, `/me/questions*`, `/me/classrooms/:id/questions`, `/learning/questions*` (route cũ không phụ thuộc). **Migration trước, API sau.** Nếu API mới chạy khi chưa có bảng: chỉ các route mới trả lỗi 500; route cũ không ảnh hưởng.

## Rollback
Trước khi có dữ liệu thật: `DROP TABLE public.device_support_events, public.device_support_requests, public.device_warranty_records, public.learning_help_messages, public.learning_help_questions;` (header của migration). Sau khi có dữ liệu thật: không DROP; dùng backup + khôi phục, hoặc ẩn menu bằng bản deploy trước. Code API/web: quay lại image trước.

## Bằng chứng (môi trường dùng một lần, KHÔNG phải Production)
* Diễn tập: DB ở trạng thái R-V → `--snapshot` → áp W trong một giao dịch + ghi sổ cái → `--verify`: **69/69**. `--verify` trước khi áp dụng báo lỗi (fail closed).
* `tests/database/test_w_verifier_postgres.py` (7 test): scope/ghim/độc lập R-V, SQL chỉ cộng thêm/idempotent/không giao dịch/không DELETE-GRANT PUBLIC, bảng sự kiện chỉ INSERT, phát hiện quyền thừa/RLS tắt/mất CHECK, DB từ chối bảo hành chưa xác minh / trạng thái sai / đóng không có `closed_at` / danh mục sai, nâng cấp áp hai lần + rollback trong một giao dịch.
* Bootstrap mới từ manifest + `dev-schema-expectation.json` tái tạo (101 bảng). Các verifier K-L/K-M/S/T-U/R-V cập nhật để chấp nhận W đã áp dụng (`expected_catalog`, `RELEASED_EXTENSION_FILES`).
* Lưu ý môi trường cục bộ: các test verifier cần DB **mới tinh** (bảng mới phải rỗng) — CI dùng container mới; chạy lại E2E trên cùng DB sẽ làm bảng không rỗng.
