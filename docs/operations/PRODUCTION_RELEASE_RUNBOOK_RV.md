# Runbook phát hành Production: Python Lab + Edge (scope R-V)

**Chưa thực hiện bước nào trên Production.** Mỗi bước mutating cần owner duyệt riêng; nếu một bước thất bại: **dừng**, giữ bằng chứng, đánh giá tác động, khôi phục theo runbook, xin quyết định trước khi thử lại.

## Điều kiện trước
| # | Điều kiện | Trạng thái | Ghi chú |
|---|---|---|---|
| 1 | CI xanh ở commit sẽ merge | ✔ (#316 ở `fbb0d9e`; commit sau đó sẽ chạy lại) | kiểm lại ngay trước merge |
| 2 | Tác động membership | ✔ PASS lúc 2026-12-03T07:54:05Z: 59 hợp lệ; hết hạn 0; chưa bắt đầu 0; staff `robot.control` bị ảnh hưởng 0; lệch tổ chức 0; học sinh bị ảnh hưởng 0 | **dữ liệu có thể đổi**: chạy lại `membership_window_impact.single_query.sql` ngay trước migration và trước deploy API |
| 3 | Secret API | owner báo đã thêm `DEVICE_PROVISIONING_ENABLED`, `DEVICE_TOKEN_SECRET` | **owner phải xoay `DEVICE_TOKEN_SECRET`** (từng lộ một phần trong ảnh chụp) trước khi dùng; tôi không đọc/in/đổi secret; xác nhận gián tiếp: API từ chối khởi động nếu `DEVICE_PROVISIONING_ENABLED=true` mà secret thiếu hoặc < 48 ký tự (`production-config.ts`) và `/health` OK sau deploy |
| 4 | Backup | **chưa xác minh** | workflow `Production Database Release` có job `backup` (managed hoặc logical + thử khôi phục vào PostgreSQL 17 dùng một lần) và job `apply` kiểm lại bằng chứng; owner chọn `backup_mode` và xem kết quả — tôi không có quyền truy cập Production nên không thể xác nhận backup tồn tại |
| 5 | D…U đã áp dụng trên Production | cần owner xác nhận | `verify_production_release_rv.py --preview` (đọc ledger) hoặc `schema-gate` sẽ chặn |
| 6 | Thiết bị Edge | sẵn sàng (local) | chưa ghi danh với Production |

## Thứ tự (do pipeline ép buộc)
1. Merge #316 → `develop` → `main` (owner). `main` chạy `Education CI`; `Auto Deploy` được gửi đi nhưng **`schema-gate` chặn deploy cho đến khi R-V áp dụng** (API đang chạy không bị đụng).
2. `Production Database Release`: `scope=R-V`, `backup_mode`, `expected_main_sha`=đầu `main`. Môi trường `production-database-apply` cần reviewer. Verifier `rv` chạy sau apply (76 kiểm tra).
3. Deploy API + Web (`Auto Deploy` hoặc dispatch `Education CI action=deploy`; môi trường `aws-demo` cần reviewer). `schema-gate` phải đạt.
4. Kiểm tra `/api/v1/health`; trên Web: `/python-lab`, `/school/devices`.
5. School Admin thêm thiết bị (web) → trên Ubuntu `vista-edge enroll` (xem hướng dẫn) → `vista-edge status`.
6. E2E Production (tiêu chí PASS ở `VISTA_Release_Approval_Table.md` mục C).

## Khôi phục / rollback — nói thẳng giới hạn
| Tầng | Cách | Giới hạn |
|---|---|---|
| Web/API | `Education CI action=rollback` về image trước (không bị schema-gate; xem `rollback-guard`) | cấu hình lấy từ snapshot env của image trước |
| Cấu hình thiết bị | đặt `DEVICE_PROVISIONING_ENABLED=false` rồi deploy lại → route thiết bị tắt | job/thiết bị đã có vẫn nằm trong DB |
| Migration R-V | **trước khi có dữ liệu thật**: `DROP TABLE` 4 bảng (header của R và V); R-V chỉ thêm bảng nên không có dữ liệu cũ để mất | **sau khi đã có thiết bị/job thật không có rollback đơn giản**: DROP làm mất chúng; khôi phục DB từ backup làm mất mọi thay đổi sau thời điểm backup. Vì vậy ưu tiên tắt tính năng bằng cờ cấu hình thay vì xóa bảng |
| Edge | `vista-edge stop`; School Admin **Revoke** | — |

## Bằng chứng cần lưu cho mỗi bước
SHA `main` đã merge; run ID của workflow DB release và kết quả verifier (76/76); run ID deploy và commit API/Web đang chạy; JSON membership (hai lần: trước migration, trước deploy); `vista-edge status` (che mã thiết bị); không lưu secret.
