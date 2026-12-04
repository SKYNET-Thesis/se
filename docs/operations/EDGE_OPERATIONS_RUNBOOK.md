# Edge — sổ tay vận hành

| Tình huống | Chẩn đoán | Xử lý |
|---|---|---|
| Khởi động / dừng / khởi động lại | `vista-edge status` | `vista-edge start|stop|restart` |
| Kiểm tra sức khỏe | `vista-edge status` (exit 0 chỉ khi mọi cổng đạt) | đọc trường `error` của cổng lỗi |
| Heartbeat | `api_auth_and_heartbeat.heartbeat = "active"`; web School Admin: **Online**; DB: `now()-last_seen_at` ≤ ~15 s | nếu không: xem `offline` trong log |
| Log | `vista-edge logs -f` (`agent_start`, `job_claimed`, `offline`, `result_rejected`, `lease_lost_discarding`) | không có token/khóa trong log |
| Offline (mất mạng/API) | log `offline`, lùi dần tối đa 60 s | tự kết nối lại; job đang chạy hết lease được xếp lại (tối đa 3 lần) |
| Dịch vụ chết | `systemctl --user status vista-edge-agent` | `Restart=always` tự chạy lại; nếu `ExecStartPre` lỗi: `vista-edge doctor` |
| Sandbox hỏng sau nâng cấp OS | `vista-edge status` → `sandbox.ok=false` | **cần owner duyệt** cấu hình AppArmor/sysctl cho bubblewrap; không chạy không sandbox |
| Mất khóa/đổi máy | — | School Admin **Re-enroll** (mã mới) hoặc **Revoke** + thêm thiết bị mới |
| Nghi lộ khóa | — | **Revoke** ngay trên web (hiệu lực ở yêu cầu kế tiếp) |
| Cập nhật | `git pull` | `vista-edge update` (cài lại mã + restart) |
| Gỡ | — | `vista-edge uninstall [--purge]`; Revoke thiết bị trên web trước |
| Job kẹt "Queued" | trường có thiết bị Online? | khởi động Edge; job quá 1 giờ → `TIMED_OUT` |
| Job `FAILED` `WORKER_LOST` | worker mất kết nối nhiều lần | kiểm tra máy/mạng, gửi lại |
