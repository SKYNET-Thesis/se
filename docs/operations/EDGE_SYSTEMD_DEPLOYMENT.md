# Ubuntu Edge Agent — triển khai bằng systemd (user service)

Trạng thái đã kiểm chứng trên máy này (endpoint **local/test**): cài đặt, enroll, chạy, tự khởi động lại, heartbeat, journald, xử lý job thật qua dịch vụ. **Chưa trỏ vào Production.**

## Thiết kế
| Yêu cầu | Cách đáp ứng |
|---|---|
| Tự chạy sau reboot | systemd **user** service + `Linger=yes` (đã bật: `loginctl show-user $USER -p Linger`) |
| Tự khởi động lại khi lỗi | `Restart=always`, `RestartSec=5`, `StartLimitIntervalSec=0` (không bao giờ bỏ cuộc); đã kiểm: `kill -9` → hoạt động lại sau vài giây (`NRestarts=1`) |
| Heartbeat | agent gọi `POST /devices/me/heartbeat` mỗi 15 s; thấy trong DB `robot_devices.last_seen_at` |
| Chỉ HTTPS outbound | agent chỉ tạo kết nối ra; không lắng nghe cổng nào; `http` chỉ chấp nhận cho `127.0.0.1` |
| Xác thực | khóa Ed25519 của thiết bị (file `~/.config/vista-edge/device.json`, mode 600); token ngắn hạn do API ký; không service-role key |
| Bubblewrap bắt buộc | `ExecStartPre` chạy tự kiểm (sandbox + MuJoCo + identity); lỗi → service không khởi động; code học sinh không có đường chạy ngoài bwrap |
| MuJoCo thật | `--engine mujoco` mặc định; không tự rơi về `mock` |
| Journald | `journalctl --user -u vista-edge-agent` (JSON mỗi dòng, không có token/khóa) |
| Giới hạn tài nguyên | `MemoryMax=2G`, `TasksMax=256`, `CPUQuota=200%`, `NoNewPrivileges`, `UMask=0077` (đã kiểm giá trị hiệu lực qua `systemctl --user show`) |
| Không serial / motor | agent không có mã mở serial; `vista-edge status` kiểm service không giữ fd `/dev/tty*`/`/dev/serial*`; `mode=physical` bị API và CHECK của DB từ chối |

## Cài đặt (không cần sudo)
```
cd ~/Code/vista/se-student-python-edge/edge/ubuntu-agent
deploy/install_user_service.sh          # venv + bản sao mã + mô hình SO-101 + unit + lệnh `vista-edge`
```
Cần `bubblewrap` (`sudo apt install bubblewrap` — chỉ khi chưa có). Script **không** enroll và **không** start dịch vụ.

## Enroll và chạy
```
# 1) School Admin của tổ chức tạo thiết bị và nhận mã dùng một lần (mật khẩu nhập tại chỗ, không lưu):
VISTA_SUPABASE_URL=… VISTA_SUPABASE_ANON_KEY=… python3 deploy/register_device.py --api <API_URL>/api/v1 --org <ORG_UUID> --name ubuntu-edge-01
# 2) Trên máy Edge:
vista-edge enroll --api <API_URL>/api/v1 --code <mã>
vista-edge start
vista-edge status
```

## Lệnh vận hành
| Việc | Lệnh |
|---|---|
| Trạng thái + tự kiểm đầy đủ | `vista-edge status` (JSON; exit 0 chỉ khi mọi cổng đạt: identity, sandbox, engine, auth+heartbeat, không giữ serial) |
| Heartbeat | `vista-edge status` → `api_auth_and_heartbeat.heartbeat = "active"`; hoặc DB: `select now()-last_seen_at from robot_devices where name='…'` |
| Log | `vista-edge logs -f` (sự kiện: `agent_start`, `job_claimed`, `offline`, `result_rejected`, `lease_lost_discarding`) |
| Khởi động lại | `vista-edge restart` |
| Dừng | `vista-edge stop` |
| Job logs | bảng `python_lab_job_events` (audit) và `python_lab_jobs` (kết quả, stdout, chẩn đoán); giảng viên xem ở `/teacher/python-jobs` |

## Khôi phục khi lỗi
| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| `service: failed`, `ExecStartPre` lỗi | thiếu bubblewrap / mô hình / identity sai quyền | `vista-edge status`, đọc `error`; cài lại bằng `deploy/install_user_service.sh` |
| `offline` lặp trong log | mất mạng / API tắt | không cần làm gì: agent lùi dần (tối đa 60 s) và tự kết nối lại; job đang chạy hết lease thì được xếp lại |
| `401`/`Device authentication failed` | thiết bị bị thu hồi/tạm ngưng hoặc DB mới | School Admin kiểm tra thiết bị; enroll lại bằng mã mới |
| job `TIMED_OUT` | không có Edge trong 1 giờ | khởi động Edge; gửi lại |
| sandbox lỗi sau nâng cấp Ubuntu | AppArmor chặn user namespace | `vista-edge status` báo sandbox lỗi; báo lại để cấu hình profile (cần sudo, owner duyệt) |

## Chuyển sang Production — CẦN OWNER DUYỆT
Chỉ làm sau khi scope R-V đã áp dụng và API mới đã deploy (xem `VISTA_Release_Approval_Table.md`): (1) School Admin chạy `register_device.py` với API Production; (2) `vista-edge enroll` với mã đó (ghi đè identity local) ; (3) `vista-edge restart`; (4) `vista-edge status`. Không làm bước nào trước khi có phê duyệt.
