# Hướng dẫn School Admin: quản lý thiết bị Edge của trường

Dành cho **School Admin**. Bạn không cần AWS, Supabase, SQL, GitHub hay máy chủ backend. Mọi thao tác ở trang web VISTA. (Ảnh chụp lấy từ môi trường thử nghiệm local; tên thiết bị là dữ liệu thử.)

**Thiết bị Edge là gì?** Một máy Ubuntu của trường chạy chương trình Python của học sinh trong sandbox rồi mô phỏng bằng MuJoCo. **Không điều khiển robot thật.** Mỗi trường chỉ thấy và quản lý thiết bị của trường mình.

## 1. Mở trang
Đăng nhập → thanh trái **School administration → Edge devices** (`/school/devices`).

![Danh sách thiết bị](img/edge-devices-list.png)

Mỗi dòng có: **Connection** (Online/Offline/Waiting for enrollment/Not allowed to run jobs), **Last heartbeat**, **Status**, **Can run**.
- **Online** = thiết bị gửi tín hiệu trong 45 giây gần nhất (agent gửi mỗi 15 giây).
- **Offline** = đã ghi danh nhưng không có tín hiệu (máy tắt, mất mạng, dịch vụ dừng).
- **Waiting for enrollment** = đã tạo thiết bị, chưa nhập mã trên máy Ubuntu.
- **Not allowed to run jobs** = đã tạm ngưng hoặc thu hồi.

## 2. Thêm thiết bị mới
1. Nhập **Device name** (ví dụ "Phòng máy 1") → **Generate enrollment code**.
2. Trang hiện khung **Enrollment code** *chỉ một lần*, kèm lệnh:

![Mã ghép nối](img/edge-devices-add-code.png)

3. Bấm **Copy command** và đưa cho kỹ thuật viên (hoặc tự chạy) trên máy Ubuntu — xem `UBUNTU_EDGE_DEVICE_INSTALLATION.md`. Mã **dùng một lần** và **hết hạn sau 24 giờ**; không chia sẻ ra ngoài trường.
4. Sau khi nhập mã và khởi động dịch vụ, dòng thiết bị chuyển sang **Online** trong vài chục giây (trang tự làm mới mỗi 10 giây).

Mất mã hoặc hết hạn: bấm **Re-enroll** ở dòng thiết bị để nhận mã mới (khóa cũ của thiết bị bị vô hiệu).

## 3. Quản lý
| Nút | Khi nào | Hiệu lực |
|---|---|---|
| **Suspend** | cần dừng tạm thời | thiết bị lập tức không nhận job; **Resume** để cho chạy lại |
| **Re-enroll** | mã mất/hết hạn, đổi máy, nghi lộ khóa | thiết bị về "Waiting for enrollment" với mã mới |
| **Revoke** | thiết bị mất, thay thế, ngừng dùng | **vĩnh viễn**: không nhận job nữa, không thể khôi phục — muốn dùng lại phải thêm thiết bị mới |

![Xác nhận thu hồi](img/edge-devices-revoke-confirm.png)
![Đã thu hồi](img/edge-devices-revoked.png)

Mọi thao tác được ghi nhật ký kiểm toán. Thu hồi có hiệu lực ngay (khóa của thiết bị bị từ chối ở yêu cầu kế tiếp).

## 4. Giao bài tập Python
Giảng viên tạo bài ở **Teacher → Assignments → New**, tích **Python Lab assignment** (không dùng cùng thử thách Blockly). Học sinh chỉ chạy được khi trường có **ít nhất một thiết bị Online**. Nếu không, bài chạy của học sinh chờ ở "Queued" tối đa 1 giờ rồi hết hạn.

![Công tắc Python](img/assignment-editor-python-toggle.png)

## 5. Khi có sự cố
| Hiện tượng | Việc cần làm |
|---|---|
| Thiết bị **Offline** | kiểm tra máy bật, có mạng; kỹ thuật viên chạy `vista-edge status` và `vista-edge restart` |
| Học sinh báo "Queued" mãi | xem có thiết bị **Online** không; nếu không, xử lý như trên |
| Nghi mã bị lộ | **Re-enroll** hoặc **Revoke** ngay |
| Máy bị mất/đổi | **Revoke**, rồi **Add** thiết bị mới |

## 6. Giới hạn bảo mật (đã kiểm thử)
Trường A không thấy/không quản lý được thiết bị trường B; học sinh và giảng viên không quản lý được thiết bị; mã sai trường, hết hạn hoặc đã dùng đều bị từ chối; thiết bị đã thu hồi không nhận job. Thiết bị không bao giờ điều khiển robot thật.
