# VISTA — nghiệm thu feedback giảng viên, 15/12/2026

Cập nhật sau phát hành 15/12: Production là `4e32b06` (đã deploy, migration AC và Notification Center đã áp), Desktop 0.3.13 đã cài. Chưa smoke bằng đăng nhập trên bản mới; chưa chạy robot SO-101 thật.
F1–F7 lấy theo các báo cáo nghiệm thu trước (10/12, 11/12); trong repo không có nguyên văn lời thầy.

Trạng thái: VERIFIED · IMPLEMENTED_NOT_VERIFIED · PARTIAL · BLOCKED · FAILED · NOT_RUN.

| Feedback | Expected behavior | Implementation | Test | Evidence | Status | Remaining |
|---|---|---|---|---|---|---|
| F1 Slide bảo vệ | Slide đúng mẫu, đã nộp và trình bày được | Owner đã nộp hồ sơ lên EduNext sáng 15/12 (Owner xác nhận; chưa kiểm được từ repo) | — | — | NOT_RUN | Nhóm tập trình bày theo slide đã nộp |
| F2 Dữ liệu demo | Dựng lại được kịch bản demo đủ vai trò | Lớp Robotics Fundamentals Class A trên Production có bài đã nộp; seed và fixture cho stack cô lập | Đọc dữ liệu Production (chỉ đọc); chuỗi 10 học sinh trên stack cô lập | `VISTA_DEFENSE_CHECKLIST_2026-12-15.md` | PARTIAL | Diễn tập một lượt theo checklist |
| F3-A Student | Blockly → Python → MuJoCo → Digital Twin → PASS/FAIL → Submit, chỉ trên Web | Đã deploy `4e32b06` | CI; chuỗi 10/10 trên stack cô lập; Owner demo 14/12 (bản cũ) | `production-release-4e32b06.txt` | IMPLEMENTED_NOT_VERIFIED | Smoke trên `4e32b06`: chưa có job MuJoCo nào sau deploy |
| F3-B Instructor | Xem bài, chấm, công bố, duyệt chạy robot riêng, từ chối được, nhiều lệnh chờ | Đã deploy | CI, DB integration, chuỗi 10/10; Owner demo duyệt 14/12 (bản cũ) | `production-release-4e32b06.txt` | IMPLEMENTED_NOT_VERIFIED | Smoke trên `4e32b06` |
| F3-C Desktop Operator | Thấy đúng chương trình đã duyệt và chạy khi người vận hành bấm Start | Deploy; Desktop 0.3.13 đã cài; runtime trạm `4e32b06` | Desktop 27 + 242; trình duyệt + API thật; sửa trạm với API thật; chuỗi 10/10; runtime 145/145 | `station-repair-real-api-0.3.13.txt`, `physical-runtime-4e32b06.txt` | IMPLEMENTED_NOT_VERIFIED | Đăng ký identity gắn SO-101 Dev Rig; duyệt một bài và thấy trong hàng đợi trên Production |
| F3-D SO-101 | Preflight, chạy, STOP, telemetry đo thật, Twin, History | Có | Follower giả | Chuỗi 10/10 (không phải bằng chứng vật lý) | BLOCKED | TC-PHY-01/02/03 trên robot thật |
| F3-D Teleoperation | Leader điều khiển Follower an toàn | Desktop | Unit test | `tests/teleoperation.test.cjs` | IMPLEMENTED_NOT_VERIFIED | Chạy trên robot thật |
| F4 Kiến trúc, ERD, API, sequence | Tài liệu khớp mã nguồn | `VISTA_*_ARCHITECTURE.md`, `VISTA_EXECUTION_WORKFLOW.md` | 9 sơ đồ Mermaid render được | Thư mục này | VERIFIED (đối chiếu code) | Thầy duyệt |
| F5 Python, Blockly, import/export | Soạn, chạy thử, import/export khoá học | Đã deploy `4e32b06` | Vitest 1660/1660; browser spec 14/12 | CI se#362 | IMPLEMENTED_NOT_VERIFIED | Smoke Blockly và Python trên `4e32b06` |
| F6 Kiểm thử và bằng chứng | Test matrix và bằng chứng cho bản phát hành | — | Web 1660; Desktop 27 + 242; API + DB qua CI; chuỗi 10/10; runtime 145/145; thông báo DB 17/17 | CI, thư mục này | PARTIAL | Smoke Production; robot thật |
| F7 VLA | Import từ Hugging Face → prompt → suy luận thật → hiện action | "VLA Model Demo" trong Desktop 0.3.13 đã cài | 3 lần suy luận trên GTX 1650 bằng app đã cài; cài mới từ cache trống (gói 0.3.12, mã VLA không đổi) | `vla-installed-0.3.13.txt`, `vla-fresh-install-0.3.12.json` | VERIFIED (phạm vi đã duyệt) | Chạy thử lại trước buổi bảo vệ |

## F7: loại suy luận
- **Suy luận model thật** (SmolVLA `Elbarbary/so101_smolvla`), không phải kịch bản hay mock.
- Observation là mẫu đã ghi, lấy từ tập huấn luyện của model: chứng minh pipeline chạy, **không** chứng minh chất lượng trên robot.
- Không điều khiển motor, không camera, không vòng kín. Đường Evo-1 cũ không thuộc phạm vi và không được tính là xong.

## Lỗi đã sửa trong đợt này
1. Web đăng ký thiết bị không bao giờ gắn robot → thiết bị đó không nhận được chương trình.
2. Thiết lập robot từ chối sửa trạm đã cấu hình đúng robot nhưng identity chưa gắn, và đòi Suspend identity mà Simulation Edge đang dùng.
3. Thiết lập robot chấp nhận identity chưa gắn robot rồi mới bị máy chủ từ chối; màn chẩn đoán còn báo đạt.
4. `setup-vla.sh` ghim `lerobot==0.6.2` (không có trên PyPI) nên máy khác không cài được VLA.
5. Thiết lập robot từ chối cấu hình khi robot đang có lệnh duyệt chờ chạy (máy chủ báo robot "executing"), tức đúng lúc trạm cần nhận lệnh. Sửa ở 0.3.13; phát hiện khi chạy đường sửa trạm với API thật.
6. Sau khi bật Notification Center: học sinh cũng giữ quyền `robot.control` nên nhận thông báo về trạm (se#363, chờ merge).

## Spec có thể dừng Simulation Edge
`web/robot-edu/tests/e2e/edge-devices.spec.ts` giờ chỉ dừng service `vista-edge-agent` khi đặt `VISTA_E2E_MANAGE_EDGE_SERVICE=1`. Spec đầy đủ đó chưa chạy lại; phần đăng ký gắn robot được kiểm bằng `edge-devices-robot.spec.ts`, không đụng service nào.
