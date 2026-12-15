# VISTA — chốt cuối 2026-12-15

Nhãn: DONE · VERIFIED_PRODUCTION · VERIFIED_SIMULATION · IMPLEMENTED_NOT_VERIFIED · BLOCKED_BY_HARDWARE · NOT_RUN. Không có mục nào dưới đây được đánh dấu PASS nếu chưa chạy.

## Phiên bản phát hành
| Thành phần | Phiên bản / SHA | Trạng thái |
|---|---|---|
| Web + API (Production) | `a5b1bd42c15b2bd85217fe8ee6414883b7478346` (merge commit se#369; gồm #351, #364, #365, #366, #367, #368 và email mời) | DONE; VERIFIED_PRODUCTION chỉ mức chỉ đọc (xem dưới) |
| `main` / `develop` | cùng SHA `a5b1bd4`, Ahead 0 / Behind 0 | DONE |
| Desktop 0.3.14 | `006ca49` (vista_lab#23), `.deb` build từ SHA đó, SHA-256 `ac924f5f647901975e2cec31a2d0df1b6d648bdb21f5c050db96efc631c0303c` | build DONE; chưa cài, chưa nghiệm thu trên máy cài — bị thay bởi 0.3.15 |
| Desktop 0.3.15 (UI Robot Setup chốt, tên trường/robot thật, kiểm chứng A→B) | vista_lab#24 | IMPLEMENTED; test trong repo; installer NOT_RUN cho tới khi Owner merge |

## Production, chỉ đọc (đã chạy)
- `/api/v1/version` trả `a5b1bd4`; `/api/v1/health` = ok (postgres up); `/api/v1/health/ready` = ready (4 check true); web 200.
- Simulation Edge (`vista-edge-agent.service`) active, NRestarts 0.
- Bundle Production có giao diện Change robot (loading, Done); route replace-robot trả 401 khi không đăng nhập.

## Smoke Production có đăng nhập / ghi dữ liệu
NOT_RUN: Student Python Lab, Blockly Lab, MuJoCo, Digital Twin, Instructor grading/approval, Operator Queue, Notification Center, Course Authoring, Question Bank/Quiz, Email invitation, Change robot (thao tác thật), VLA trên Production. Cần Owner đăng nhập và cho phép từng thao tác ghi. Bằng chứng VERIFIED_SIMULATION trước đó: `evidence-2026-12-15/simulation-acceptance-56d7380.txt` và CI #369 (fresh-bootstrap, e2e-lms, e2e-demo, e2e-robot-sim xanh).

## Chuyển giao trạm (Desktop)
- Gỡ liên kết trên Desktop = Suspend (đảo ngược được). Thu hồi (revoke) và Change robot chỉ làm trên Web (#366). Quyền sở hữu robot không đổi.
- Test A→B (vista_lab#24): A gỡ → Web thu hồi → B (máy mới) tiếp nhận robot trong một lần chạy; chỉ còn 1 thiết bị active; A không đổi trên đĩa.
- Cảnh báo đã kiểm: nếu A chỉ Suspend, backend vẫn cho B nhận robot → tồn tại thiết bị suspended của A và active của B; A có thể Resume. Bàn giao dứt điểm phải thu hồi A trên Web trước.

## Chưa làm (không PASS)
- Robot thật SO-101, Physical Edge, Operator Queue với robot, STOP, telemetry thật, Twin theo robot thật, Leader–Follower: **BLOCKED_BY_HARDWARE** (chưa đủ USB hub; Leader/Follower chưa thấy qua USB). Quy trình: `VISTA_REAL_ROBOT_ACCEPTANCE_SCRIPT_2026-12-15.md`.
- Slide F1: Owner báo đã nộp; chưa kiểm từ repo (NOT_RUN).
- DEFENSE READY: **chưa chốt** — thiếu smoke Production có đăng nhập và nghiệm thu robot thật.

## PR còn mở (không đưa vào đợt này)
#343/#344/#345/#347/#348/#349/#172: nội dung đã có trong main (đề xuất đóng); #352 thay bằng sửa generator; #162, #153, #183, #224, #322: cũ/ngoài phạm vi; #313, #333: cần đánh giá và phê duyệt riêng (an toàn robot thật / migration).
