# VISTA — Báo cáo hoàn thiện cuối (03/12/2026)

Mọi bằng chứng dưới đây là **local/test** (PostgreSQL dùng một lần, API local, IdP giả lập local, Edge Agent thật, MuJoCo thật). **Chưa có gì được merge, deploy, áp dụng migration hay cấu hình trên Production; không dùng robot.**

## 1. Trạng thái theo mức (không gộp thành một chữ DONE)
| Mức | Trạng thái |
|---|---|
| M1 Software Implemented | ✔ trong phạm vi (Python Lab, Edge, MuJoCo, School Admin quản lý thiết bị, tích hợp Assignment, công tắc Python) |
| M2 Release Ready | ⏳ chưa: thiếu backup xác minh, xoay `DEVICE_TOKEN_SECRET`, duyệt scope R-V, CI của commit cuối |
| M3 Production Deployed | ⛔ NOT_RUN (chờ owner) |
| M4 Production Accepted | ⛔ NOT_RUN |
| M5 Academic Accepted | ⏳ PENDING (gói giáo trình tự khai báo academic/safety PENDING) |
| M6 Physical Robot Accepted | ⛔ NOT_RUN — HARDWARE UNAVAILABLE |

## 2. Ma trận
| Component | Implemented | Local Tested | CI | Merged | Deployed | Accepted | Blocker |
|---|---|---|---|---|---|---|---|
| WF01 | có sẵn, không đổi | regression trình duyệt 73/73 (71 trong lần chạy đầy đủ trên stack mới + 2 spec chạy lại riêng, xem §3); chưa ánh xạ từng test về WF | jest 1554, DB 282 xanh | (trước đó) | (trước đó) | chưa nghiệm thu lại trên Production | — |
| WF02 | như trên | như trên | như trên | — | — | — | — |
| WF03 | như trên (Blockly simulation spec đạt) | như trên | như trên | — | — | — | — |
| WF04 | như trên (assignment/rubric/release spec đạt) | như trên | như trên | — | — | — | — |
| Python Lab | ✔ | Playwright 4/4; walkthrough 6/6 | #316 xanh (`fbb0d9e`); commit mới nhất đang chạy lại | ✘ | ✘ | ✘ | R-V + cấu hình |
| Assignment Integration | ✔ (+ công tắc Python trong editor giảng viên) | API E2E 19/19; browser | như trên | ✘ | ✘ | ✘ | — |
| MuJoCo | ✔ engine thật | 39/39; trong dịch vụ systemd: 3600 bước | như trên | ✘ | ✘ | ✘ | — |
| Ubuntu Edge | ✔ systemd user service, preflight, `vista-edge install/update/uninstall/doctor/status/logs` | cài/gỡ/cài lại, `kill -9` tự hồi phục, heartbeat, job qua dịch vụ | — | ✘ | ✘ (chỉ máy này, API local) | ✘ | ghi danh Production |
| School Admin Enrollment | ✔ trang `/school/devices` | Playwright `edge-devices` 1/1 (UI thật + API + DB + 3 tiến trình agent) | #316 (web job) | ✘ | ✘ | ✘ | R-V |
| Multi-school Isolation | ✔ (đã có ở API) | A xem/quản B bị 403/404; mã dùng lại, hết hạn bị từ chối; job chỉ tới thiết bị đúng trường; thiết bị thu hồi không nhận job | — | ✘ | ✘ | ✘ | — |
| Curriculum Importer | ✔ công cụ | 11 test; import local draft; 812/812 preview | xanh | ✘ | ✘ | ✘ (Academic PENDING) | quyết định học thuật |
| Desktop Safety | ✔ PR #16 | 18 test bus LeRobot thật + fake packet writer | xanh 3 nền tảng | ✘ | ✘ | **NOT_RUN vật lý** | robot |
| Desktop Session Refresh | ✔ PR #15 | harness 11/11 (IdP giả lập + API thật) | xanh | ✘ | ✘ | **BLOCKED**: chưa Supabase thật/UI Electron (cần môi trường đăng nhập của owner) | owner |
| Migration R/V | ✔ scope R-V | rehearsal 76/76; fresh-bootstrap CI | xanh (`database-safety`, `fresh-bootstrap`, `validate-inventory`) | ✘ | ✘ | ✘ | backup, duyệt |
| Production E2E | kịch bản + tiêu chí PASS có sẵn | — | — | — | — | ⛔ NOT_RUN | các bước trước |
| Report 6 | **chưa cập nhật** | — | — | — | — | — | xem §5 |

## 3. Regression trình duyệt (local, stack mới)
`lms-*`, `course-builder`, `global-course-*`, `lab-session`, `python-lab`, `edge-devices`: 71 PASS / 1 FAIL trên stack mới; spec thất bại `lms-robot-lab-access` **PASS khi chạy riêng trên stack mới** (nó phụ thuộc thứ tự: một spec trước đó đã gán robot cho lớp nên PUT trả `ROBOT_ALREADY_ALLOCATED`; không liên quan thay đổi của tôi). `blockly-simulation` (cần fixture WF-03 riêng) PASS. Hai lần chạy đầu trên DB dùng lại hoặc thiếu biến môi trường (`VISTA_E2E_ADMIN_DATABASE_URL`) cho kết quả sai do **môi trường**, đã chạy lại đúng cách. Playwright không nằm trong CI của repo; các suite jest/DB/vitest nằm trong CI.

## 4. Việc owner phải làm (còn lại)
1. **Xoay `DEVICE_TOKEN_SECRET`** trên AWS Secrets Manager (từng lộ một phần).
2. **Backup**: chọn `backup_mode` và xác nhận bằng chứng trong workflow release (tôi không có quyền xác minh).
3. **Duyệt từng bước 4–9** của `VISTA_Release_Approval_Table.md`; chạy lại SQL membership ngay trước migration và deploy.
4. Cung cấp môi trường đăng nhập Supabase thật nếu muốn nghiệm thu refresh trên UI Electron (hoặc ghi nhận BLOCKED).
5. Quyết định học thuật cho importer; nghiệm thu lại guard Desktop trên robot khi có phần cứng.

## 5. Report 6 (Software User Guides)
Report 6 là tài liệu của Claude Agent 02 (ngoài git, theo mẫu trường, ảnh Production chụp bằng công cụ riêng) nên tôi **không sửa trực tiếp**. Đã chuẩn bị nội dung cho phần mới với **ảnh thật** từ giao diện đã kiểm chứng: `docs/guides/SCHOOL_ADMIN_EDGE_DEVICE_GUIDE.md`, `UBUNTU_EDGE_DEVICE_INSTALLATION.md`, `docs/operations/EDGE_OPERATIONS_RUNBOOK.md`, ảnh trong `docs/guides/img/` (Python Lab, bài nộp, xem của giảng viên, thiết bị Edge). Ảnh Production cho Report 6 chỉ chụp được sau khi triển khai. **Việc còn lại: Claude 02/owner tích hợp các mục này vào Report 6.**

## 6. Pull request (không merge, không deploy)
SKYNET-Thesis/se#316 (draft) · leduc121/vista_lab#15 · #16 (draft).
