# Quản lý robot SO-101: những gì có sẵn (main `56d7380`)

Đọc từ mã nguồn và test; chưa chụp ảnh giao diện, chưa thử trên Production.

| Nghiệp vụ | Backend | Giao diện | Cách làm hiện tại |
|---|---|---|---|
| Đăng ký robot (resource) | Có (`POST /robot-resources`, serial không trùng) | Có, Web System Admin → Robots | Nhập serial, tên, model; chọn trường sở hữu (không đổi được sau này) |
| Gán robot cho trường | Có, một lần | Có, trong chi tiết robot | Chọn trường → xác nhận |
| Cấp robot cho lớp / Release khỏi lớp | Có | Có, School → Robots | Nút Release có hộp xác nhận |
| Tạm ngưng, kích hoạt lại, ngừng hẳn robot | Có (school admin) | Có | Ngừng hẳn phải gõ lại serial |
| Đăng ký thiết bị Edge gắn robot | Có | Có, School → Edge devices | Chọn robot từ danh sách → mã đăng ký dùng một lần |
| Đổi khoá (Re-enroll), tạm ngưng, thu hồi thiết bị | Có | Có | Thu hồi cần lý do và xác nhận; thu hồi là vĩnh viễn |
| Đổi robot của một thiết bị đã có | Có (**se#366**, chưa merge): `POST …/devices/:id/replace-robot`, một giao dịch | Có, School → Edge devices → **Change robot** | Chọn robot mới từ danh sách (không gõ UUID), đặt tên thiết bị mới → thiết bị cũ bị thu hồi, thiết bị mới có mã đăng ký dùng một lần; Owner/School Admin vẫn là người đưa mã vào Robot Setup |
| Cấu hình lại trạm, đổi hồ sơ trạm | Phía Desktop | Có, Desktop → Thiết lập robot | Chọn hồ sơ, preflight, Áp dụng; hoàn tác được; không đụng calibration |
| **Chuyển quyền sở hữu robot giữa hai trường** | **Bị cấm có chủ đích** | Không | Xem dưới |

## Quy tắc đã chốt và có test
- Quyền sở hữu gán **một lần**: "Robot ownership cannot be revoked or transferred" và "Ownership cannot be reassigned" (`robot-resource.service.ts`; test "assigns once, never revokes the owner").
- Chỉ một entitlement **xung đột** mới được kết thúc, và chỉ khi trường đó không còn Lab Session hay lệnh đang chạy.
- Ba khái niệm tách bạch: **Ownership** (trường sở hữu), **allocation** (robot thuộc lớp nào), **identity Edge** (thiết bị trạm gắn robot).
- Gỡ liên kết thiết bị không bao giờ xoá quyền sở hữu của trường.

## Đổi robot cho trạm (se#366)
- Dùng lại luồng thu hồi + đăng ký đã có; không sửa trực tiếp identity hay quyền sở hữu; không đổi calibration, giới hạn khớp, hồ sơ robot; không gửi lệnh motor; không ảnh hưởng Simulation Edge (thiết bị không gắn robot không có nút này và bị API từ chối).
- Từ chối rõ ràng, không đổi gì: thiết bị không phục vụ robot; cùng robot; robot không thuộc quyền của trường; tên trùng; thiết bị đã thu hồi (yêu cầu lặp/cũ); robot hiện tại đang có Lab Session mở, phiên điều khiển chưa xong, hoặc chương trình đã duyệt/đang chạy. Không bao giờ huỷ Lab Session hay execution để cho phép đổi.
- Chống bấm đúp: một yêu cầu duy nhất; giao dịch có khoá (advisory + row lock) nên hai yêu cầu đồng thời chỉ một thành công.
- Phục hồi khi lỗi: form giữ nguyên với lỗi ngay trong khung, thử lại được; sau khi đổi thành công, danh sách tự làm mới.
- Test: DB thật (6 ca), Web vitest (5), Playwright `edge-device-change-robot.spec.ts` (đạt). Ảnh: `docs/acceptance/final-teacher-feedback/evidence-2026-12-15/robot-management/`.
- **BLOCKED_BY_HARDWARE**: đổi robot cho một trạm gắn SO-101 thật, rồi đăng ký lại bằng Robot Setup trên Desktop và kiểm Teleoperation. Chỉ kiểm bằng robot mô phỏng/fake follower.

## Chuyển quyền sở hữu giữa hai trường
Không làm và không cần: quy tắc ownership giữ nguyên (Owner xác nhận). Muốn chuyển robot sang trường khác, vẫn phải tạo robot resource mới ở trường đó.
