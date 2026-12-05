# Tác động membership sau khi deploy API mới — hướng dẫn chạy SQL (chỉ đọc)

**Mục đích:** biết trước ai sẽ mất quyền khi API mới (chỉ tính membership trong `[starts_at, ends_at)`) lên Production. **Chỉ đọc, chỉ đếm, không PII, không đổi dữ liệu.**

## Cách chạy qua Supabase SQL Editor
1. Supabase Dashboard → dự án VISTA Production → **SQL Editor** → **New query**.
2. Mở file `docs/operations/sql/membership_window_impact.single_query.sql`, dán **toàn bộ** nội dung (một câu `SELECT` duy nhất; trình soạn thảo chỉ hiển thị kết quả cuối nên file này trả đúng một dòng).
3. Bấm **Run**. Kết quả là một ô JSON `membership_window_impact`.
4. Sao chép JSON đó gửi lại (nó chỉ chứa số đếm và tên vai trò, không có email/định danh).
Tùy chọn: `membership_window_impact.readonly.sql` cho kết quả nhiều bảng (chạy qua `psql`, không dùng cho SQL Editor).

## Cách đọc kết quả và việc cần làm
| Trường | Ý nghĩa | Nếu khác 0 |
|---|---|---|
| `A_active_and_valid_unchanged` | không đổi | — |
| `B_active_but_EXPIRED…` | `ends_at` đã qua nhưng status vẫn `active` | **sẽ mất quyền ngay sau deploy** — thông báo trước, gia hạn qua quy trình quản trị nếu họ vẫn cần |
| `C_active_but_NOT_STARTED…` | `starts_at` ở tương lai | sẽ bị từ chối cho đến ngày bắt đầu — kiểm tra có nhập nhầm ngày không |
| `D_not_active…` | đã bị từ chối bởi status | không đổi |
| `E_active_in_inactive_organization…` | đã bị coi là suspended | không đổi |
| `affected_B_or_C_by_role` | B+C theo vai trò, số tổ chức | xác định ai cần được báo |
| `HIGH_IMPACT_staff_B_or_C_with_robot_control` | instructor/school_admin có `robot.control` bị ảnh hưởng | **xử lý trước deploy**: họ mất quyền Operator |
| `HIGH_IMPACT_staff_B_or_C_any` | giảng viên/quản trị viên bị ảnh hưởng | họ mất quyền giảng dạy/quản trị |
| `students_with_active_classroom_affected` | học sinh còn lớp hoạt động | họ mất truy cập bài học |
| `classroom_members_with_organization_mismatch` | liên kết lớp ↔ membership lệch tổ chức | lỗi dữ liệu: xử lý riêng |
| `valid_now_but_expire_within_7_days` | sắp hết hạn | lên kế hoạch gia hạn |

Sau khi bạn gửi JSON, tôi sẽ đánh giá từng nhóm và đề xuất danh sách việc cần xử lý. **Tôi không thay đổi membership.**
