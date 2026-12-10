# PR-REL-1 — Thiết kế đề xuất: ghi nhận kết quả đến muộn (DEVICE_LOST) — BLOCKED, CHỜ OWNER

Trạng thái: **BLOCKED — cần thay đổi schema/API contract. Chưa có migration, chưa có mã.** Chỉ trình thiết kế để Owner duyệt.

## 1. Vấn đề còn lại sau PR-REL-1
Edge hiện không mất kết quả (outbox bền). Nhưng nếu API vắng > 180 s, server đã đóng execution là `FAILED/DEVICE_LOST`. Khi Edge gửi lại, server đúng đắn giữ nguyên `FAILED/DEVICE_LOST` (kết quả đầu tiên thắng). Edge ghi `SUPERSEDED` vào outbox, nhưng **server không có dấu vết** rằng thiết bị thực ra đã báo `COMPLETED` (hoặc STOPPED). Giảng viên chỉ thấy DEVICE_LOST.

Hôm nay không có chỗ để lưu báo cáo muộn mà không (a) ghi đè trạng thái cuối, hoặc (b) vứt thông tin.

## 2. Nguyên tắc
1. Trạng thái do server quyết định (`state`, `result_code`) **không bao giờ bị báo cáo muộn ghi đè**.
2. Báo cáo của thiết bị là dữ kiện riêng, **append-only**, không sửa/không xóa.
3. Phân biệt bốn điều: trạng thái server đã đóng; kết quả thiết bị báo; thời điểm server nhận; tình trạng đối soát (reconciliation).
4. Chỉ thiết bị claimant (đã xác thực, cùng org) mới ghi được; engine/physical phải khớp phê duyệt (quy tắc hiện có).

## 3. Phương án tối thiểu (khuyến nghị)
Bảng mới `python_robot_execution_reports` (append-only):

| Cột | Ý nghĩa |
|---|---|
| `id uuid pk` | |
| `execution_id uuid fk` | |
| `organization_id uuid` | để lọc theo school |
| `device_id uuid` | thiết bị báo (phải = `python_robot_executions.device_id`) |
| `reported_state text` | COMPLETED/FAILED/STOPPED/TIMED_OUT theo thiết bị |
| `reported_code text null`, `steps_done int null`, `engine text`, `physical bool` | như body hiện tại |
| `reported_at timestamptz null` | thời điểm Edge tạo kết quả (đồng hồ thiết bị, chỉ để tham khảo, không dùng để quyết định) |
| `received_at timestamptz default now()` | thời điểm server nhận |
| `server_state_at_receipt text`, `server_code_at_receipt text null` | trạng thái server lúc nhận |
| `disposition text` | `APPLIED` (là kết quả đầu, đã áp dụng), `DUPLICATE` (trùng trạng thái đã có), `LATE_AFTER_FINAL` (khác trạng thái đã đóng), `LATE_AFTER_DEVICE_LOST` |

Ràng buộc: `UNIQUE (execution_id, reported_state, coalesce(reported_code,''))` để gửi lại là idempotent; trigger chặn UPDATE/DELETE (giống mẫu `guard_learning_submission_attempt`). RLS/grant: role runtime chỉ INSERT/SELECT.

API (cộng thêm, tương thích ngược):
- `POST /devices/me/robot-executions/:id/result` **giữ nguyên** body và mã trả về. Thêm: nếu body có `reportedAt` (tùy chọn, ISO) thì lưu. Phản hồi thêm `"disposition"` (trường mới; Edge hiện bỏ qua trường lạ). Hàng `python_robot_executions` **không đổi** trong nhánh "muộn".
- `GET /submissions/:id/robot-executions` (Instructor) thêm mảng `deviceReports[]` (đọc từ bảng mới).
- Student view: không đổi (projectForStudent không lộ `deviceReports`).

UI Instructor (PR sau): dòng "Thiết bị báo COMPLETED lúc …, sau khi server đã đóng DEVICE_LOST (chưa đối soát)". Không tự đổi trạng thái; nếu muốn "đối soát" thì là hành động riêng của Instructor (một PR khác, cần Owner duyệt), ghi `reconciled_by/at` trên bảng riêng — **không** nằm trong đề xuất này.

## 4. Vì sao không chọn cách khác
- **Cho phép báo cáo muộn ghi đè `FAILED/DEVICE_LOST`**: làm lịch sử server sai (một robot từng bị coi là mất rồi "sống lại"), mở đường nâng COMPLETED giả; trái yêu cầu "không ghi đè terminal state".
- **Tăng `DEVICE_LOST_SECONDS`**: robot kẹt BUSY lâu hơn, không giải quyết outage dài.
- **Chỉ giữ ở Edge**: đúng cho bây giờ (đã làm), nhưng bằng chứng nằm trên máy Station, không kiểm toán được từ server.

## 5. Phạm vi/rủi ro
- 1 migration additive (bảng + trigger + grant); không động vào bảng hiện có; rollback = DROP TABLE.
- 1 thay đổi service nhỏ trong `result()` nhánh "không OPEN"; 1 DTO field tùy chọn; 1 field phản hồi.
- Edge: không đổi bắt buộc (có thể gửi `reportedAt` khi Owner duyệt).

## 6. Test hồi quy bắt buộc nếu được duyệt
- Báo muộn sau DEVICE_LOST/STOPPED/TIMED_OUT: hàng execution không đổi; 1 hàng report `LATE_*`; gửi lại → không thêm hàng (idempotent).
- Thiết bị khác/wrong execution/engine-physical lệch → từ chối như cũ, không hàng report.
- Báo đầu tiên bình thường → `APPLIED`, hành vi cũ không đổi (toàn bộ `robot-execution*.spec.ts` hiện có).
- UPDATE/DELETE bảng report bị trigger chặn.
- Student không thấy `deviceReports`.
- Concurrent: hai POST song song cùng execution → đúng 1 `APPLIED`.

## 7. Cần Owner quyết định
1. Duyệt thêm bảng `python_robot_execution_reports` (có/không)?
2. Có nhận `reportedAt` từ Edge không (đồng hồ thiết bị không đáng tin; chỉ hiển thị)?
3. Có cần bước "đối soát" của Instructor không (PR riêng)?

**Trước khi có duyệt: KHÔNG triển khai phần này.**
