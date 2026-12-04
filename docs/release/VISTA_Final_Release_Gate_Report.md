# VISTA — Báo cáo kiểm tra cổng release cuối (03/12/2026)

Phạm vi phần mềm đã đóng băng; chỉ sửa **cách cô lập test** (không thêm tính năng). Mọi bằng chứng là local/test. **Không merge, không deploy, không áp dụng migration, không thay đổi Production, không dùng robot.**

## 1. Regression (stack mới, đầy đủ)
| Nhóm | Kết quả | Ghi chú |
|---|---|---|
| Nhóm chính (47 spec: lms-*, platform-*, course-builder, python-lab, edge-devices, rubric, security-matrix, …) trên **stack mới**, 20,3 phút | **177 PASS, 1 FAIL, 2 skipped** | FAIL: `website-public-smoke` (xem dưới); skipped: 2 test `qb-pilot-import` cần thư mục pilot |
| `lms-beginner-lab` (Integrated WF-01→WF-04) | PASS | |
| `blockly-simulation` (fixture WF-03 riêng) | PASS | |
| `platform-invite-security` (GoTrue thật qua harness) | 10 PASS, 1 skipped (đã biết: GoTrue tắt phone/anonymous) | |
| `platform-system-admin` (GoTrue thật) | **1 FAIL** | |
| `lms-robot-lab-access` | PASS **trong lần chạy đầy đủ** | nguyên nhân cũ: xem §1.1 |

**FAIL còn lại — đều tiền tồn tại, không do #316:** `website-public-smoke` (không có `#v2-download` trên trang chủ) và `platform-system-admin` (sau đăng nhập System Admin URL ở lại `/` thay vì `/admin/organizations`). **Cả hai thất bại giống hệt trên `origin/develop` (47eed87) không có thay đổi của tôi** (chạy trên cùng stack). Nghi cùng nguyên nhân: hành vi trang chủ/định tuyến sau đăng nhập đã đổi trên `develop` kể từ báo cáo hồi quy 28/11 (khi hai spec này PASS). Cần nhóm web xem xét; **không nằm trong phạm vi #316 và chưa sửa** (tránh thêm thay đổi ngoài phạm vi).
**Chưa chạy (BLOCKED, cần dịch vụ phụ):** `digital-twin-*`, `wf03-*` (cần Digital Twin/R1 runtime), `ui-screens*`/`visual-audit` (ảnh chụp theo yêu cầu), `student-auth-*`/`staff-*` (cấu hình GoTrue riêng; đã PASS ở báo cáo 28/11).

### 1.1 `lms-robot-lab-access` / `ROBOT_ALREADY_ALLOCATED`
Nguyên nhân gốc: spec giả định robot **chưa** gán cho lớp, nhưng các spec chạy trước trong cùng lần chạy (`lms-independent`, …) để lại allocation → `PUT` trả 409 `ROBOT_ALREADY_ALLOCATED`. Đây là **cô lập test**, không phải lỗi sản phẩm. Đã sửa: spec xóa allocation còn sót trước khi gán và dọn lại sau; đã chạy lại **toàn bộ** nhóm trên stack mới → PASS.
Hai lỗi cô lập khác được phát hiện và sửa cùng cách: `rubric-levels-flow` (dùng chung delivery fixture mà spec trước đã chấm điểm → rubric bị khóa; nay tạo assignment riêng) và test công tắc Python của tôi (dựa vào trang đầu của danh sách; nay đọc bản ghi đã lưu).

## 2. Bảo mật release
| Hạng mục | Trạng thái | Bằng chứng |
|---|---|---|
| `DEVICE_TOKEN_SECRET` đã xoay | ⏳ **cần owner xác nhận** | tôi không đọc/in/đổi secret và không có cách xác minh từ ngoài; API từ chối khởi động nếu khóa thiếu/ngắn |
| Không secret trong log | ✔ | quét log API và journald của Edge trong lần chạy này: 0 lần xuất hiện của `vd1.`, `Bearer ey`, khóa riêng, `DEVICE_TOKEN_SECRET`, mã ghi danh |
| Device provisioning có kiểm quyền | ✔ | mọi thao tác dịch vụ qua `authorize` (School Admin của đúng tổ chức hoặc System Admin); học sinh bị 403/404 (Playwright) |
| Cô lập tenant | ✔ | A↔B: xem, thu hồi, đăng ký chéo bị 403/404; job chỉ tới thiết bị đúng trường (`edge-devices` PASS trong lần chạy đầy đủ) |
| Thu hồi có hiệu lực | ✔ | thiết bị thu hồi không nhận job mới; không thể re-enroll |
| Mã ghi danh | ✔ | một lần, hết hạn bị từ chối, dùng lại bị từ chối |

## 3. Release cơ sở dữ liệu
| Hạng mục | Trạng thái | Bằng chứng |
|---|---|---|
| Scope R-V, thứ tự, SHA-256 | ✔ | `validate_database_migration_manifest.py --release` đạt; R (order 17) `8f776afb…`, V (order 18) `15a3a9ef…` khớp manifest và scope; `sourceCommit` tồn tại |
| Schema gate | ✔ (local) | DB trước R-V: **bị chặn** (“migrations not applied: R, V … the running API was not touched”); sau R-V: `compatible` |
| Fresh bootstrap, verifier | ✔ | CI `fresh-bootstrap`, `database-safety`, `validate-inventory` xanh; diễn tập verifier 76/76 |
| Backup mode / evidence | ⏳ **owner** | xem bước 3 trong bảng phê duyệt |
| Runbook khôi phục | ✔ viết, nêu giới hạn | `docs/operations/PRODUCTION_RELEASE_RUNBOOK_RV.md` |
| P0 blocker | **không có P0 kỹ thuật**; còn các cổng owner (backup, xoay secret, duyệt) | |

## 4. Đóng băng demo
Known-good: commit `HEAD` của nhánh `feat/student-python-edge-lab` (ghi ở phần cuối báo cáo trả lời). Một lệnh: `cd ~/Code/vista/se-student-python-edge && scripts/demo/start_local_demo.sh`. Đã chạy lại **sau** toàn bộ regression và harness: walkthrough 6/6, `vista-edge status` ok. Release preparation không đổi code chạy của demo (chỉ test và tài liệu).

## 5. Trạng thái
| Hạng mục | Trạng thái |
|---|---|
| Software Complete (phạm vi đóng băng) | ✔ |
| CI Green (commit cuối) | xem bên dưới |
| Regression | 0 FAIL không giải thích được trong phạm vi #316; 2 FAIL tiền tồn tại trên `develop` (đã chứng minh) |
| Release Ready | ⏳ PENDING (backup, xoay secret, duyệt, quyết định về 2 FAIL tiền tồn tại) |
| Production Deployed | ⛔ NOT_RUN |
| Production Accepted | ⛔ NOT_RUN |
