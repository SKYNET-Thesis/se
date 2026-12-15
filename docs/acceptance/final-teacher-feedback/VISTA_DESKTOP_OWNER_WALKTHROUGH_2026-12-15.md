# Hướng dẫn nghiệm thu Desktop 0.3.15 (không cần robot thật) — Owner thao tác

Mình không có công cụ bấm trong app Desktop, nên bạn thao tác và chụp màn hình; mình chỉ đọc ảnh. **Không bấm** "Thiết lập", "Gỡ liên kết trạm này", "Xác nhận gỡ liên kết", Start, hay bất kỳ nút nào có thể gửi lệnh motor. Không nhập mã đăng ký. Không đổi calibration hoặc giới hạn khớp.

Đã có sẵn (tối 15/12): đăng nhập Operator bằng tài khoản Instructor được; Robot Programs hiện "Thiết bị Edge chưa gắn robot … Simulation Edge không bị ảnh hưởng", mã `edge_identity_not_bound_to_resource`, nút Thử lại.

| # | Mở | Cách mở | Cần thấy | Ghi kết quả |
|---|---|---|---|---|
| 1 | Robot Setup | Màn hình đăng nhập → liên kết "Thiết lập robot (đổi trường hoặc Resource)", hoặc Devices & Station | Màn hình "Cấu hình trạm" | OK / lỗi |
| 2 | Trạm hiện tại | Trong Robot Setup, thẻ "Trạm hiện tại" | Trường (VISTA Academy), Robot (SO-101 Dev Rig · SO101-DEV-001), SO-101 Follower "KHÔNG thấy" hoặc chưa cấu hình, Edge Device, Binding | Chép lại từng dòng |
| 3 | Kiểm tra lại Binding | Nút "Kiểm tra lại" trong thẻ | Chữ "Đang kiểm tra…", rồi trạng thái Binding chưa hợp lệ/chưa gắn, nói đúng nguyên nhân | OK / lỗi |
| 4 | Devices & Station | Menu trái | Station identity, robot binding, trạng thái Edge | Chụp |
| 5 | USB detection | Devices & Station → mục "Thiết lập SO-101 trên máy này (phát hiện cổng…)" → "Làm mới" | "Bộ chuyển USB đang cắm (0)" hoặc "Chưa thấy…", không báo lỗi lạ, không mở cổng | Chụp |
| 6 | Execution History | Menu trái | Danh sách trống hoặc các lần chạy cũ, không lỗi | Chụp |
| 7 | Robot Programs Queue | Menu trái → "Tải lại danh sách" và "Thử lại" | Vẫn từ chối rõ ràng (chưa Binding); Loading rồi Error rồi Retry hoạt động | Chụp |
| 8 | AI Models / VLA | Menu trái | Danh sách model; nếu chạy inference thì chỉ hiện hành động, không có thông báo "motor"/"đã gửi tới robot" | Chụp |
| 9 | Student bị từ chối | Thoát → đăng nhập bằng tài khoản Student | Bị từ chối ở màn hình đăng nhập Operator | Chụp thông báo (kết quả mong đợi theo quy tắc đã kiểm: `role_not_operator`) |

Sau mỗi bước chụp màn hình cửa sổ Desktop và báo mình "xong bước N". Mình ghi kết quả vào tài liệu nghiệm thu.
Nếu thấy chữ "(dev)" trên tiêu đề cửa sổ: đã biết, bản cài không có `build-info.json`; không ảnh hưởng chức năng.
