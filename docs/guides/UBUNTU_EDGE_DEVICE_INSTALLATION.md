# Cài đặt thiết bị Edge trên Ubuntu (dành cho kỹ thuật viên)

Edge Agent chạy như **dịch vụ systemd của người dùng** (không cần quyền root khi chạy). Chỉ **kết nối ra ngoài bằng HTTPS**, không mở cổng nào, không mở cổng serial, chỉ mô phỏng.

## Yêu cầu
Ubuntu 22.04 trở lên (đã thử trên 24.04/26.04), Python ≥ 3.10 + `python3-venv`, **bubblewrap**, RAM ≥ 3 GB, ≥ 2 GB đĩa trống, mạng ra HTTPS tới API của VISTA.

## 1. Lấy mã nguồn Edge
```
git clone <repo VISTA> && cd <repo>/edge/ubuntu-agent
```
## 2. Kiểm tra trước (chỉ đọc, không thay đổi gì)
```
deploy/preflight.sh
```
Kết quả `READY` là đủ. Mỗi mục `[FAIL]` kèm lệnh sửa; một số cần `sudo` (cài bubblewrap/python3-venv, bật linger, hoặc cấu hình AppArmor cho bubblewrap). **Không bao giờ chạy agent mà không có sandbox.**

## 3. Cài đặt (không sudo)
```
deploy/install_user_service.sh
```
Tạo venv riêng (cài `cryptography`, `mujoco`), sao chép mã Agent và mô hình SO-101, cài unit `vista-edge-agent.service` và lệnh `vista-edge`. Chưa ghi danh, chưa chạy. Chạy lại script là an toàn (idempotent).

## 4. Ghi danh (một lần)
School Admin tạo thiết bị trên web (xem `SCHOOL_ADMIN_EDGE_DEVICE_GUIDE.md`) và đưa lệnh có mã dùng một lần:
```
vista-edge enroll --api https://<API>/api/v1 --code <mã>
vista-edge start
vista-edge status
```
Khóa riêng của thiết bị nằm ở `~/.config/vista-edge/device.json` (quyền 600); máy chủ chỉ lưu khóa công khai. Không có khóa quản trị nào trên máy này.

## 5. Kiểm tra hoạt động
`vista-edge status` phải báo `"ok": true` với: identity, sandbox (bubblewrap), engine (`mujoco`), `api_auth_and_heartbeat` (heartbeat `active`), `no_serial_access`. Trên trang web School Admin, thiết bị hiện **Online**.

## 6. Vận hành hằng ngày
| Việc | Lệnh |
|---|---|
| Trạng thái đầy đủ | `vista-edge status` |
| Kiểm tra môi trường + trạng thái | `vista-edge doctor` |
| Log (journald) | `vista-edge logs -f` |
| Khởi động lại / dừng / chạy | `vista-edge restart` / `stop` / `start` |
| Cập nhật Agent (sau `git pull`) | `vista-edge update` |
| Gỡ cài đặt | `vista-edge uninstall` (giữ danh tính) hoặc `vista-edge uninstall --purge` (xóa cả danh tính). **Nhờ School Admin Revoke thiết bị trên web trước.** |

Dịch vụ tự chạy lại khi lỗi (`Restart=always`), tự chạy sau khi khởi động máy nếu linger bật (`loginctl show-user $USER -p Linger`; nếu `no`: `sudo loginctl enable-linger $USER`, cần quyền quản trị — owner duyệt). Giới hạn: bộ nhớ 2 GB, 256 tiến trình, 2 CPU.

## 7. Nguyên tắc an toàn
Không đưa mã ghi danh/khóa qua chat hay email công khai; không copy `device.json` sang máy khác (mỗi máy một thiết bị); không thêm quyền truy cập `/dev/ttyACM*` cho dịch vụ; không bỏ sandbox; mọi nghi ngờ lộ khóa → Revoke thiết bị trên web.
