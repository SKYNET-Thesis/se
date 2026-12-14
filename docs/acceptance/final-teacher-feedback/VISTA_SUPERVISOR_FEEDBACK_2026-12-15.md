# VISTA — nghiệm thu feedback giảng viên, 15/12/2026

Chưa merge, deploy hay migration; Production vẫn là `c0c820b`. Chưa chạy robot SO-101 thật.
F1–F7 lấy theo các báo cáo nghiệm thu trước (10/12, 11/12); trong repo không có nguyên văn lời thầy.

Trạng thái: VERIFIED · IMPLEMENTED_NOT_VERIFIED · PARTIAL · BLOCKED · FAILED · NOT_RUN.

| Feedback | Implementation | Test | Evidence | Status | Remaining |
|---|---|---|---|---|---|
| F1 Slide bảo vệ | Hồ sơ Capstone do Codex đóng gói; lượt này không mở, không sửa | — | — | NOT_RUN | Nhóm tự rà slide |
| F2 Dữ liệu demo | Seed và gói khoá học | Local 10/12 | `FEEDBACK_COMPLETION_2026-12-10/` | PARTIAL | Không ghi Production; dữ liệu Production do Owner quản lý |
| F3-A Student: Blockly → Python → MuJoCo → Digital Twin → PASS/FAIL → Submit (chỉ Web) | Có trên Production | CI e2e; chuỗi 10 học sinh 10/10 (14/12) | Owner demo 14/12; `evidence-2026-12-14/ten-student-packaged-desktop.json` | VERIFIED | — |
| F3-B Instructor: xem bài, chấm, công bố, duyệt chạy robot riêng, giữ đúng chương trình | Có trên Production; Reject và nhiều lệnh chờ nằm trong se#362 | CI, DB integration, chuỗi 10 học sinh | Owner demo 14/12; lệnh `APPROVED` 14/12 21:25 đọc được trên Production | VERIFIED (duyệt); phần mới của se#362 chưa deploy | Merge, AC, deploy |
| F3-C Desktop Operator: thấy và chạy chương trình đã duyệt | Sửa lỗi `edge_identity_not_bound_to_resource` (Web + Desktop 0.3.12) | Desktop 242 test; Web spec 2 test; gói `.deb` cài sạch | `tests/station-binding.test.cjs`, `tests/robot-setup-auto.test.cjs` (vista_lab), `evidence-2026-12-15/installed-package-0.3.12.txt` | IMPLEMENTED_NOT_VERIFIED | Deploy Web, cài 0.3.12, đăng ký thiết bị gắn robot, thấy chương trình trên Production |
| F3-D SO-101: chạy, preflight, STOP, telemetry, Twin, History | Có | Follower giả (STOP, COMPLETED, History) | chuỗi 10 học sinh | BLOCKED | TC-PHY-01/02/03 trên robot thật |
| F3-D Leader–Follower teleoperation | Có (Desktop) | Unit test | `tests/teleoperation.test.cjs` | IMPLEMENTED_NOT_VERIFIED | Chạy trên robot thật |
| F4 Kiến trúc, ERD, API, sequence | `VISTA_*_ARCHITECTURE.md`, `VISTA_EXECUTION_WORKFLOW.md` | 9 sơ đồ Mermaid render được | thư mục này | VERIFIED (đối chiếu code) | Thầy duyệt |
| F5 Python editor, Blockly, Run & Evaluate, import/export khoá học | Có trên Production | Vitest 1660/1660; browser spec 14/12 | CI se#362 | VERIFIED | — |
| F6 Kiểm thử và bằng chứng | — | Web 1660; Desktop 27 + 242; API + DB qua CI | CI, thư mục này | PARTIAL | Chuỗi 10 học sinh chạy với Desktop `19c0675`, chưa chạy lại với 0.3.12; form Web mới chưa thử trên trình duyệt với API thật; smoke Production; robot thật |
| F7 VLA: import từ Hugging Face → prompt → suy luận thật → hiện action | "VLA Model Demo" trong Desktop | Cài mới từ cache trống, gói 0.3.12, 3 lần suy luận trên GTX 1650 | `evidence-2026-12-15/vla-fresh-install-0.3.12.json` | VERIFIED (phạm vi đã duyệt) | Demo trên máy có môi trường VLA |

## F7: loại suy luận
- **Suy luận model thật** (SmolVLA `Elbarbary/so101_smolvla`), không phải kịch bản hay mock.
- Observation là mẫu đã ghi, lấy từ tập huấn luyện của model: chứng minh pipeline chạy, **không** chứng minh chất lượng trên robot.
- Không điều khiển motor, không camera, không vòng kín. Đường Evo-1 cũ không thuộc phạm vi và không được tính là xong.

## Lỗi đã sửa trong đợt này
1. Web đăng ký thiết bị không bao giờ gắn robot → thiết bị đó không nhận được chương trình.
2. Thiết lập robot từ chối sửa trạm đã cấu hình đúng robot nhưng identity chưa gắn, và đòi Suspend identity mà Simulation Edge đang dùng.
3. Thiết lập robot chấp nhận identity chưa gắn robot rồi mới bị máy chủ từ chối; màn chẩn đoán còn báo đạt.
4. `setup-vla.sh` ghim `lerobot==0.6.2` (không có trên PyPI) nên máy khác không cài được VLA.

## Chưa chạy
`web/robot-edu/tests/e2e/edge-devices.spec.ts`: spec dừng service `vista-edge-agent` của máy, tức Simulation Edge đang phục vụ Production.
