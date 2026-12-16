# VISTA — đối chiếu 16 điểm feedback của hội đồng, tối 15/12/2026

**Nguồn đối chiếu.** Owner dán danh sách 16 điểm (kèm yêu cầu rà soát) và chỉ vào deck `Present_Order.pptx` (45 slide, thư mục nộp bài). Tin nhắn **không chứa nguyên văn transcript ghi âm**; repo cũng không có transcript. Bảng dưới đối chiếu từng điểm trong danh sách của Owner. Nếu Owner có file transcript, đặt vào repo và mình đối chiếu lại từng câu.

**Phạm vi.** Production `45148df` (web https://skynex.best, API https://api.skynex.best), bốn phiên trình duyệt độc lập, Desktop 0.3.15 đã cài. Không chạy motor, không đổi Binding, không sửa code. Dữ liệu thử gắn nhãn `ACCEPT-20261215`.

Trạng thái: VERIFIED_PRODUCTION · VERIFIED_SIMULATION · VERIFIED_INSTALLED_DESKTOP · PARTIAL · BLOCKED_BY_HARDWARE · NOT_RUN. Không có mục nào ghi DONE vì chưa kiểm chứng.

| # | Điểm feedback | Implementation | Evidence | Trạng thái | Còn thiếu |
|---|---|---|---|---|---|
| 1 | Slide đúng trọng tâm Robotics | Deck 45 slide: vấn đề, mục tiêu, hai ứng dụng, RBAC, luồng, an toàn, kiểm thử, demo, phản hồi hội đồng | Đọc toàn bộ chữ trên 45 slide | **PARTIAL** | Năm chỗ cần Owner sửa, xem mục A |
| 2 | Account, lớp, dữ liệu demo chuẩn bị sẵn | Manifest và script dựng dữ liệu cho stack cô lập (6 tài khoản, 3 lớp, 2 khóa học); Production có lớp Robotics Fundamentals Class A, 2 học sinh demo | `docs/defense/DEFENSE_DEMO_DATA_MANIFEST.md` ghi rõ "PRODUCTION DEMO DATA NOT VERIFIED"; Production đọc tối nay | **PARTIAL** | Slide 36 nói đã có 6 tài khoản, 3 lớp, khóa lý thuyết; trên Production chưa có lớp Theory, chưa thấy Student Level 1/Level 2. Xem mục B |
| 3 | Khóa Robotics thực hành và khóa lý thuyết tách riêng | Hai khóa độc lập được dựng cục bộ ("Introduction to Robotics Programming" 4 module, "…Theory" 3 module, 6 bài đọc, 3 quiz) | Manifest 10/12 (cục bộ). Production hiện có Robotics Fundamentals, Robot Discovery, hai khóa ACCEPT | **PARTIAL** | Production chưa có khóa lý thuyết riêng. Nhập từ gói đã xuất (mục 11) là cách dựng, cần Owner duyệt |
| 4 | Lộ trình Blockly Level 1 → Python Level 2 | Blockly Lab → "Continue in Python" mở chương trình sinh ra trong Python Lab, không chạy, không nộp | Production tối nay: kéo khối "go to home" → hiện `robot.home()` → hộp thoại → Python Lab chứa `robot.home()`; ảnh `student-blockly-to-python.png`. Hai bài nộp riêng (Blockly, Python) đã chạy hết luồng | **VERIFIED_PRODUCTION** (đường Blockly Lab → Python Lab) | Chưa thử nhánh "mở trong bài Python đã giao" khi đã có bản lưu (có hộp thoại hỏi ghi đè, chỉ có unit test) |
| 5 | Student chỉ dùng Web | Student không có màn hình Desktop; Desktop chỉ cho Operator | Mọi bước Student tối nay chỉ trên Web; Desktop hiện "Không cần đăng nhập học sinh", vai trò `robot.control`; ảnh `desktop-operator-queue-unbound.png` | **VERIFIED_PRODUCTION** + VERIFIED_INSTALLED_DESKTOP | Từ chối Student đăng nhập Desktop (TC-DSK-01) chỉ có test cũ, chưa chạy lại |
| 6 | Python Editor có highlight và gợi ý | CodeMirror | Production: gõ `robot.` hiện 5 gợi ý (`home`, `move_joint`, `open_gripper`, `close_gripper`, `wait`); chữ được tô 4 màu; `robot.fly(3)` bị từ chối; ảnh `student-python-autocomplete.png` | **VERIFIED_PRODUCTION** | — |
| 7 | Run & Evaluate, Preview, MuJoCo, Twin | Hai ngôn ngữ cùng pipeline | Python: PASS 15,4 s, 7700 bước, sai số 1,043°, 0 va chạm, Twin phát lại; Blockly: FAIL trung thực rồi PASS; Preview Step 1/2 | **VERIFIED_PRODUCTION** | Giới hạn zoom của Preview mới PARTIAL |
| 8 | Nộp bài, chấm điểm và duyệt trên Web | Chấm và duyệt tách riêng | Nộp 1 và 2; chấm 9/10, công bố, Student thấy điểm sau công bố; duyệt "Approve for Simulation Run" (mô phỏng, không robot thật) rồi hủy | **VERIFIED_PRODUCTION** | — |
| 9 | Desktop Operator lấy đúng chương trình đã duyệt để chạy SO-101 | Edge poll API bằng danh tính thiết bị | Tối nay: Operator Queue của trạm chưa Binding báo `edge_identity_not_bound_to_resource`, không giao chương trình (đúng thiết kế). Giao và chạy với follower giả: chuỗi 10/10 bằng Desktop 0.3.13 (ma trận cũ) | **PARTIAL**: VERIFIED_SIMULATION (bản cũ); với 0.3.15 và robot thật là **BLOCKED_BY_HARDWARE** | Giao chương trình sau Binding, chạy, STOP, telemetry |
| 10 | Hai ứng dụng giao tiếp qua server/database chung | Cùng Education API và PostgreSQL | Duyệt tạo trên Web → thấy trạng thái APPROVED qua API; Desktop nhận mã lỗi từ chính API đó | **VERIFIED_PRODUCTION** | — |
| 11 | Import/export đầy đủ module, lesson, quiz | Gói `vista-course-package` JSON v1 và mẫu Excel | Production: xuất 3 khóa (JSON); xem trước hợp lệ, 0 lỗi, tóm tắt 1 module/1 section/2 activity/1 assignment/1 quiz/3 câu hỏi; nhập lại bị chặn 409 `DUPLICATE_CONTENT`, xác nhận mới tạo bản **draft** (`ACCEPT-20261215 Course (round-trip import)`); mẫu Excel tải được (xlsx hợp lệ); nhập CSV câu hỏi: dòng sai bị từ chối | **VERIFIED_PRODUCTION** (JSON, draft, trùng lặp); Excel mới kiểm mẫu | Chưa tải lên file Excel đã điền để nhập trên Production. Khóa "Robotics Fundamentals" kiểu cũ xuất ra 5 module chỉ có nội dung chữ, không có section/quiz |
| 12 | UI nhất quán | Mẫu layout chung Blockly và Python; UI đã chốt theo Owner | Quét 61 trang không lỗi; responsive 390/768 px không tràn ngang trên các trang đã kiểm | **PARTIAL** | Hai lỗi nhỏ: form bài tập mới điền sẵn tiêu đề/mô tả của bài trước; tiêu đề mặc định "New Reading" giữ nguyên. UI đã chốt, không sửa |
| 13 | Test case có step và expected result | `docs/defense/DEFENSE_TEST_CASES.md` (20 dòng, mỗi dòng có step, kết quả mong đợi, test tự động); slide 34 trích 8 dòng | Đọc tài liệu và slide | **PARTIAL** | Workbook Report 5 (xlsx nộp) còn 13 Pending, 8 kịch bản staging Pending, use case 14/20, ô tự động hóa CI chưa điền (xem `REPORT5_WORKBOOK_REVIEW.md`). Owner phải quyết cách chốt trước khi nói "đủ" |
| 14 | Automated test tích hợp CI | GitHub Actions: unit, DB (PostgreSQL 17), Playwright | #374 CI: 11 đạt, 0 lỗi lúc kiểm; slide 33 nêu 2.362 API test, 1.607 web test (release `a65e40a`, 11/12) | **VERIFIED_PRODUCTION** (CI chạy trên mọi PR) | Số liệu slide 33 là bản 11/12, Production nay là `45148df`: cần ghi ngày hoặc cập nhật |
| 15 | Unit Test đã cập nhật | Có spec mới cho handover (4 test trên PostgreSQL thật) và change-robot (6) | `device-handover.db.spec.ts`; workbook Unit Test ghi 176/176 Passed ở working tree `4fa1fb5+local`, không trùng commit nộp | **PARTIAL** | Workbook Unit Test chưa gắn đúng commit nộp; chưa chạy lại tối nay (không cần cho phần mềm, chỉ cho hồ sơ) |
| 16 | VLA từ Hugging Face, nhập prompt, inference thật; phân biệt inference và điều khiển robot đầu-cuối | Desktop "VLA Model Demo": SmolVLA `Elbarbary/so101_smolvla`, 50 bước × 6 khớp, GTX 1650, 2,5 s/lần; chỉ đề xuất trong MuJoCo, kiểm giới hạn, **không có đường chạy VLA xuống robot thật** | `evidence-2026-12-14/vla-e2e.json`, `vla-installed-0.3.13.txt`; `docs/defense/VLA_CURRENT_STATE_AUDIT.md` | **VERIFIED** cho inference; điều khiển robot đầu-cuối **BLOCKED / không có** | Slide 12, 21, 40, 42, 43 nói robot thật thực thi VLA: sai so với phạm vi đã triển khai (mục A) |

## A. Slide cần Owner sửa (mình không sửa file nộp)

1. **Slide 40, 42, 43 (và 12, 21): VLA.** Chữ hiện nói prompt → kế hoạch → "Instructor approves → real arm executes". Triển khai chỉ có suy luận thật và đề xuất trong mô phỏng; Edge không có đường VLA xuống robot thật. Cần đổi thành "inference thật; kế hoạch chỉ chạy mô phỏng; chưa điều khiển robot thật". Đây là điểm hội đồng hỏi rõ (điểm 16).
2. **Slide 39 và 42: "chạy trên SO-101 thật".** Chưa có bằng chứng, nghiệm thu thật là ngày mai. Giữ như kịch bản dự kiến, không viết như đã đạt.
3. **Slide 36: dữ liệu demo.** Ghi 6 tài khoản, 3 lớp, khóa lý thuyết riêng; Production chưa có (mục B). Manifest cục bộ ghi 20 bài, slide ghi 19.
4. **Slide 33 và 42: số test.** Đúng cho release `a65e40a` ngày 11/12; ghi ngày hoặc cập nhật theo CI mới nhất.
5. **Slide 44: "table overflow on narrow screens".** Tối nay không thấy tràn ngang ở 390 và 768 px trên các trang đã kiểm; chưa đủ để bỏ dòng, cần Owner xem lại.
6. **Slide 1.** Tiêu đề phụ là "Vision-Language-Action System for Tabletop Manipulation with Dual Robot Arms", trong khi nội dung là nền tảng giáo dục VISTA và slide 44 ghi dual-arm chưa có trong demo. Owner xác nhận đây là tên đề tài đăng ký.
7. Thư mục `05_PRESENTATION/README_MISSING.md` nói chưa có deck được duyệt; `09_PRESENTATION_SLIDES/Present_Order.pptx` có mặt. Owner xác nhận file nào là bản chính thức.

## B. Dữ liệu demo trên Production (chưa làm, cần Owner duyệt)

Production có: lớp Robotics Fundamentals Class A (khóa Robotics Fundamentals, bài Python/Blockly), 2 học sinh demo, Instructor, School Admin, System Admin, Operator. Chưa có: lớp Theory, khóa lý thuyết riêng, Student Level 1/Level 2, lớp Level 1/Level 2. Cách dựng không cần code: nhập gói khóa học (đã kiểm ở mục 11) và tạo lớp qua giao diện School Admin. Việc này ghi vào Production nên chưa làm.

## C. Việc còn lại để ngày mai chỉ nghiệm thu SO-101 thật

Phụ thuộc robot: USB serial, Physical Edge Binding, an toàn và calibration, Physical Execution, STOP và telemetry, Digital Twin với robot thật, Leader–Follower, chuyển giao A → B, giao chương trình đã duyệt cho Operator sau Binding, và (nếu có thời gian) kiểm Robot Setup / "Kiểm tra lại" / màn hình USB trên Desktop (tối nay NOT_RUN vì không có công cụ bấm).

Không phụ thuộc robot nhưng cần Owner quyết trước buổi bảo vệ: sửa slide (mục A), dựng dữ liệu lý thuyết trên Production (mục B), chốt workbook Report 5 (điểm 13, 15).

## D. Dữ liệu thử còn lại trên Production (nhãn ACCEPT-20261215)

Hai khóa draft (`ACCEPT-20261215 Course` và bản `(round-trip import)`), 2 bài nộp Python, 1 bài nộp Blockly, 1 lần làm Blockly chưa nộp, thiết bị thử đã Revoke. Không ảnh hưởng học sinh (khóa draft không hiện trong danh mục học sinh).
