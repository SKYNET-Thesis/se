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


## Bàn giao trạm từ máy A sang máy B (Suspend ≠ Revoke)
| Hành động | Ở đâu | Hiệu lực | Đảo ngược |
|---|---|---|---|
| **Gỡ liên kết trạm này** (Suspend) | Desktop, School Admin | Edge Device của A tạm dừng: không đăng nhập, không nhận chương trình. Tệp cấu hình, calibration, giới hạn khớp, hồ sơ robot và Simulation Edge giữ nguyên | **Có**: "Tiếp tục dùng trạm này" (Resume) |
| **Thu hồi / Change robot** (Revoke) | Web, School Admin (#366) | Thiết bị của A bị thu hồi vĩnh viễn; Change robot tạo thiết bị mới kèm mã đăng ký | **Không**: thiết bị đã thu hồi không Resume được (backend trả 409) |

Quy trình bàn giao dứt điểm: (1) trên A bấm Gỡ liên kết; (2) trên Web thu hồi thiết bị của A hoặc dùng Change robot; (3) trên B mở Thiết lập robot, đăng nhập, chọn trường/robot (mã đăng ký nếu tài khoản không được tự tạo thiết bị), bấm Thiết lập; (4) kiểm thẻ "Trạm hiện tại" của B: tên trường, robot, Binding "Hợp lệ".
Nếu A chỉ bị Suspend, backend vẫn cho B nhận robot và A có thể Resume; vì vậy bước (2) là bắt buộc cho bàn giao cuối.
**Hai trạm không thể cùng chạy một robot**: cơ sở dữ liệu có hai ràng buộc duy nhất theo robot: `ux_python_robot_executions_one_active_per_robot` (chỉ một lượt thực thi ở trạng thái CLAIMED hoặc RUNNING) và `ux_classroom_lab_sessions_one_open_per_robot` (chỉ một Lab Session đang mở), nên lượt thứ hai nhận `ROBOT_BUSY`. Đây là chặn ở mức thực thi; không có ràng buộc "một thiết bị active mỗi robot", nên vẫn phải thu hồi A.
Kiểm chứng: `tests/robot-setup-auto.test.cjs` (vista_lab#24): A→B, A không Resume được sau thu hồi, chỉ còn một thiết bị hoạt động; VERIFIED_SIMULATION (backend giả, Follower giả). Hai máy thật: BLOCKED_BY_HARDWARE.
