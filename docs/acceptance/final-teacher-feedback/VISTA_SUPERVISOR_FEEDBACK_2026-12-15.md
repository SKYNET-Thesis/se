# VISTA — nghiệm thu feedback giảng viên, 15/12/2026

> **Cập nhật tối 15/12:** bản đối chiếu theo 16 điểm của hội đồng, dựa trên Production `45148df`, nằm ở `VISTA_FEEDBACK_16_POINTS_2026-12-15.md` và thay thế các ghi chú `56d7380` bên dưới. Bảng F1–F7 dưới đây giữ làm lịch sử.

Cập nhật chiều 15/12: Production là `56d7380` (đã deploy, health đạt). Chưa có robot SO-101 bên cạnh; chưa smoke bằng đăng nhập trên Production.
F1–F7 lấy theo các báo cáo nghiệm thu trước (10/12, 11/12); trong repo không có nguyên văn lời thầy.

Trạng thái: VERIFIED · PARTIAL · BLOCKED_BY_HARDWARE · NOT_RUN. **VERIFIED (mô phỏng)** nghĩa là đã kiểm trên stack cô lập và CI cùng mã nguồn với Production, không phải thao tác đăng nhập trên Production và không phải robot thật.

| Feedback | Expected behavior | Implementation | Test | Evidence | Status | Remaining |
|---|---|---|---|---|---|---|
| F1 Slide bảo vệ | Slide đúng mẫu, đã nộp và trình bày được | Owner đã nộp hồ sơ lên EduNext sáng 15/12 (Owner xác nhận; chưa kiểm được từ repo) | — | — | NOT_RUN | Nhóm tập trình bày theo slide đã nộp |
| F2 Dữ liệu demo | Dựng lại được kịch bản demo đủ vai trò | Lớp Robotics Fundamentals Class A trên Production có bài đã nộp; seed và fixture cho stack cô lập | Đọc Production (chỉ đọc); chuỗi 10 học sinh | `VISTA_DEFENSE_CHECKLIST_2026-12-15.md` | PARTIAL | Diễn tập một lượt trên Production |
| F3-A Student | Blockly → Python → MuJoCo → Digital Twin → PASS/FAIL → Submit, chỉ trên Web | Đã deploy `56d7380` | python-lab 6/6, ide-ux 4/4, blockly-drawer 4/4, chuỗi 10/10, CI e2e-robot-sim | `simulation-acceptance-56d7380.txt` | VERIFIED (mô phỏng) | Smoke đăng nhập trên Production |
| F3-B Instructor | Xem bài, chấm, công bố, duyệt chạy robot riêng, từ chối được, nhiều lệnh chờ | Đã deploy | Chuỗi 10/10, CI (security matrix, lab session) | `simulation-acceptance-56d7380.txt` | VERIFIED (mô phỏng) | Smoke đăng nhập trên Production |
| F3-C Desktop Operator | Thấy đúng chương trình đã duyệt, chạy khi người vận hành bấm Start, STOP đồng bộ | Deploy; Desktop 0.3.13 đã cài; runtime trạm `4e32b06` | Chuỗi 10/10 bằng app đã cài với follower giả; runtime 145/145 | `simulation-acceptance-56d7380.txt`, `station-repair-real-api-0.3.13.txt` | VERIFIED (follower giả) | Identity trạm thật và hàng đợi trên Production: BLOCKED_BY_HARDWARE |
| F3-D SO-101 | Preflight, chạy, STOP, telemetry đo thật, Twin, History | Có | Follower giả | Không có bằng chứng vật lý | BLOCKED_BY_HARDWARE | `VISTA_REAL_ROBOT_ACCEPTANCE_SCRIPT_2026-12-15.md` mục 1–5 |
| F3-D Teleoperation | Leader điều khiển Follower an toàn | Desktop (Robot Control Station) | Unit test với thiết bị giả | `tests/teleoperation.test.cjs` | BLOCKED_BY_HARDWARE | Kịch bản mục 6 |
| F4 Kiến trúc, ERD, API, sequence | Tài liệu khớp mã nguồn | `VISTA_*_ARCHITECTURE.md`, `VISTA_EXECUTION_WORKFLOW.md` | 9 sơ đồ Mermaid render được | Thư mục này | VERIFIED (đối chiếu code) | Thầy duyệt |
| F5 Python, Blockly, import/export | Soạn, chạy thử, import/export khoá học | Đã deploy `56d7380` | Browser spec Python, Blockly, import/export; CI e2e-demo | `simulation-acceptance-56d7380.txt` | VERIFIED (mô phỏng) | Smoke đăng nhập trên Production |
| F6 Kiểm thử và bằng chứng | Test matrix và bằng chứng cho bản phát hành | — | CI se#363; browser spec chiều 15/12; runtime 145/145; VLA | CI, thư mục này | PARTIAL | Smoke Production; robot thật |
| F7 VLA | Import từ Hugging Face → prompt → suy luận thật → hiện action | "VLA Model Demo" trong Desktop 0.3.13 đã cài | 3 lần suy luận trên GTX 1650 bằng app đã cài; cài mới từ cache trống (gói 0.3.12, mã VLA không đổi) | `vla-installed-0.3.13.txt`, `vla-fresh-install-0.3.12.json` | VERIFIED (phạm vi đã duyệt) | Chạy thử lại trước buổi bảo vệ |
| F11 Xuất bản bài học / thêm câu hỏi vào quiz (WF-02) | Sau khi xuất bản bài học báo rõ hoạt động nháp còn ẩn; câu hỏi mới và import vào quiz đang mở | se#351 đã vào `main` qua se#369 (`a5b1bd4`), **đã deploy** | Spec trình duyệt F11 2/2 (kịch bản tạm, không lưu repo) và hồi quy e2e-lms (se#367); CI #369 xanh | `VISTA_PR_AUDIT_351_364_365_2026-12-15.md`, `VISTA_FINAL_CLOSURE_2026-12-15.md` | **VERIFIED_SIMULATION**; VERIFIED_PRODUCTION chỉ ở mức: bản `a5b1bd4` đang chạy, chưa smoke có đăng nhập | Smoke Production có đăng nhập (NOT_RUN) |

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
6. Sau khi bật Notification Center: học sinh cũng giữ quyền `robot.control` nên nhận thông báo về trạm (se#363, đã deploy `56d7380`). 52 thông báo đã gửi nhầm trước đó vẫn còn lưu.

## Spec có thể dừng Simulation Edge
`web/robot-edu/tests/e2e/edge-devices.spec.ts` giờ chỉ dừng service `vista-edge-agent` khi đặt `VISTA_E2E_MANAGE_EDGE_SERVICE=1`. Spec đầy đủ đó chưa chạy lại; phần đăng ký gắn robot được kiểm bằng `edge-devices-robot.spec.ts`, không đụng service nào.

## Chưa chạy trong đợt này
`blockly-simulation.spec` (cần fixture WF-03 cũ) và các spec `digital-twin-*` (dịch vụ twin riêng). Phần Twin được kiểm là phát lại trong Python Lab và IDE; Twin theo robot thật thuộc F3-D.
