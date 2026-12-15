# VISTA — Kịch bản nghiệm thu robot SO-101 thật

Trạng thái toàn bộ tài liệu này: **BLOCKED_BY_HARDWARE**. Chưa bước nào được thực hiện trên robot thật. Không đánh PASS nếu chưa làm.

Bản áp dụng: Web/API `56d7380`, Desktop VISTA Lab Station 0.3.13, runtime `release-4e32b06`.
Robot: SO-101 Dev Rig. Follower serial `5B79016810`, Leader serial `5B8E116773`.

## 0. Trước khi cắm
- [ ] Người vận hành đứng cạnh công tắc nguồn tay robot suốt buổi. Đây là E-stop thật.
- [ ] Bàn trống quanh tay, không ai trong tầm với, dây không vướng.
- [ ] Không chạy `lelab` hoặc script nào khác từ Terminal.
- [ ] Không calibrate lại, không đổi giới hạn khớp, servo, tư thế nghỉ.

## Điều phải biết về STOP
STOP **tắt torque ngay tại chỗ**: tay không tự về vị trí ban đầu mà **thả lỏng và có thể rơi theo trọng lực**. Lỗi khi đang chạy cũng vậy.
Chỉ khi chạy xong (COMPLETED) tay mới tự quay về tư thế lúc bắt đầu rồi tắt torque. Vì vậy luôn bắt đầu từ tư thế nghỉ đã hiệu chuẩn và giữ vùng dưới tay không có vật dễ vỡ.
STOP trên phần mềm không thay thế công tắc nguồn.

Giới hạn đã commissioning (đọc từ máy trạm ngày 15/12): pan, lift, elbow, wrist flex ±90°; wrist roll ±150°; tốc độ tối đa 60°/s; đoạn di chuyển vào/ra 30°/s; sai lệch bám tối đa 15°. Mất liên lạc với máy chủ quá 5 giây thì tự dừng.

## 1. Kết nối và identity trạm
- [ ] Cắm nguồn và USB **Follower**.
- [ ] Web, School Admin, `/school/devices`: tạo `VISTA SO-101 Station`, **Robot = SO-101 Dev Rig**, **Copy code** (không dán mã vào chat).
- [ ] Desktop: **Thiết lập robot → Cấu hình thủ công**, đăng nhập giảng viên, dán mã, **Chạy preflight**, **Áp dụng**.
- [ ] Kết quả: thiết bị mới `Active`, gắn đúng robot; Simulation Edge (`VISTA Edge Ubuntu — acceptance`) vẫn `Active`.

Dừng nếu có mục preflight FAIL, hoặc màn hình đòi Suspend thiết bị khác.

## 2. Duyệt và hàng đợi
- [ ] Instructor: lớp Robotics Fundamentals Class A → **Start Lab Session** cho SO-101 Dev Rig.
- [ ] Instructor: mở bài nộp → **Review & Approve** → **Approve for Real Robot**.
- [ ] Desktop, tài khoản Operator: **Robot Programs** thấy đúng bài, đúng học sinh. Tay **không** cử động.

## 3. Chạy lần đầu (chuyển động nhỏ)
Dùng một bài nộp chỉ gồm chuyển động nhỏ (một khớp, không quá 20°, chậm) rồi nộp và duyệt như mục 2.
- [ ] **Kiểm tra tư thế (torque tắt, chỉ đọc)** đạt.
- [ ] Người vận hành xác nhận, **Chạy chương trình đã duyệt**.
- [ ] Tay đi đúng khớp, đúng chiều, quay về tư thế bắt đầu, trạng thái `COMPLETED`.
- [ ] Student và Instructor trên Web thấy `Completed`.

## 4. STOP
Chạy lại một chương trình dài hơn, đặt tay ở độ cao thấp.
- [ ] Bấm **STOP** giữa chừng: tay ngừng nhận lệnh và thả torque.
- [ ] Desktop và Web cùng hiện `STOPPED`; không có `COMPLETED` đến muộn.
- [ ] Ghi thời gian từ lúc bấm đến lúc dừng (quan sát bằng video).

## 5. Telemetry và Digital Twin
- [ ] Trong lúc chạy, **SO-101 Digital Twin** trên Desktop chuyển động khớp với tay thật.
- [ ] Quay video hai thứ cùng khung hình.

## 6. Teleoperation Leader–Follower
Đường chạy thật là **Robot Control Station** (LeLab nhúng trong Desktop). Màn hình Teleoperation "fake devices" chỉ là mô phỏng, không dùng để nghiệm thu.
- [ ] Đã hoàn tất checklist `docs/desktop/SO101_SUPERVISED_TELEOP_CHECKLIST.md` (repo vista_lab).
- [ ] Cắm Leader và Follower; station nhận đúng vai theo serial.
- [ ] Đặt hai tay ở tư thế gần giống nhau, rồi mới bấm Start.
- [ ] Follower bám Leader; rút USB Leader hoặc bấm dừng thì Follower ngừng nhận lệnh.
- [ ] Không quay dataset, không train, không Hugging Face (station đã chặn).

Lưu ý: đường teleoperation qua station **chưa từng được chạy với robot thật**. Nếu nó từ chối (`OUT_OF_RANGE`, sai calibration, cổng bận), ghi nguyên văn thông báo và dừng, không nới giới hạn.

## Khôi phục sự cố
| Tình huống | Làm |
|---|---|
| Tay chạy sai hoặc bất ngờ | Cắt nguồn tay robot trước, rồi mới bấm STOP |
| Cổng motor bận | Đóng Robot Control Station hoặc tiến trình đang giữ cổng, không xóa lock bằng tay |
| `CALIBRATION_CHANGED` | Dừng. Không calibrate lại trong buổi nghiệm thu |
| `OUTSIDE_COMMISSIONED_LIMITS` | Đặt tay (torque tắt) về tư thế nghỉ, chạy lại kiểm tra tư thế |

## Biên bản
| Mục | Kết quả | Người vận hành | Giờ | Bằng chứng |
|---|---|---|---|---|
| 1 Identity trạm | BLOCKED_BY_HARDWARE | | | |
| 2 Duyệt → hàng đợi | BLOCKED_BY_HARDWARE | | | |
| 3 Chạy thật | BLOCKED_BY_HARDWARE | | | |
| 4 STOP | BLOCKED_BY_HARDWARE | | | |
| 5 Telemetry, Twin | BLOCKED_BY_HARDWARE | | | |
| 6 Teleoperation | BLOCKED_BY_HARDWARE | | | |


## Bước bổ sung: đổi robot cho trạm (BLOCKED_BY_HARDWARE)
1. School Admin: Edge devices → Change robot trên trạm của SO-101, chọn robot mới → nhận mã mới (thiết bị cũ bị thu hồi).
2. Desktop → Thiết lập robot: đăng ký bằng mã mới, chạy preflight. Không chạy chuyển động nếu chưa có Owner cho phép.
3. Chỉ chuyển sang bước chuyển động của kịch bản chính khi preflight đạt. Kết quả: NOT_RUN cho tới khi có robot thật.


## Bước bổ sung: bàn giao A → B (BLOCKED_BY_HARDWARE)
Cần hai máy (hoặc hai lần cấu hình) và một School Admin. Không chạy motor trong bước này.
1. Máy A: Thiết lập robot → thẻ Trạm hiện tại ghi đúng trường, robot, Binding Hợp lệ → Gỡ liên kết trạm này. Ghi kết quả: Edge Device Suspended, tệp cấu hình và calibration không đổi.
2. Web: School → Edge devices → thu hồi thiết bị của A (hoặc Change robot). Ghi nhận thiết bị "revoked".
3. Máy B: Thiết lập robot với tài khoản School Admin (hoặc mã đăng ký) → Done. Thẻ Trạm hiện tại của B: Binding Hợp lệ.
4. Máy A: Thẻ Trạm hiện tại báo "Không còn hợp lệ"; Tiếp tục dùng trạm này bị từ chối. Simulation Edge của A vẫn chạy.
5. Chưa có chương trình robot thật nào được chạy ở bước này; Physical Execution vẫn chờ Owner cho phép từng lần.
