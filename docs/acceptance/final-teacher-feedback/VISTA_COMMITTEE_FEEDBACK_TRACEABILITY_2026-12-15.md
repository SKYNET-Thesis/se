# VISTA — truy vết feedback gốc của thầy/hội đồng, 15/12/2026

**Nguồn tiêu chí:** danh sách 18 điểm Owner dán vào phiên làm việc (tối 15/12). Nguyên văn transcript ghi âm chưa được cung cấp và không có trong repo; khi có, đối chiếu lại từng câu. Production `45148df`, repo `99e1da8`, Desktop 0.3.15 (`6501415`).
Trạng thái: VERIFIED_PRODUCTION · VERIFIED_INSTALLED_DESKTOP · VERIFIED_SIMULATION · PARTIAL · FAILED · NOT_RUN · BLOCKED_BY_HARDWARE. Không có mục nào ghi DONE.

| # | Feedback | Implementation | Evidence | Status | Remaining |
|---|---|---|---|---|---|
| 1 | Sửa slide, tập trung Robotics | Deck 45 slide đã đọc | `VISTA_SLIDE_CORRECTION_LIST_2026-12-15.md` | PARTIAL | Owner sửa theo danh sách (VLA, số test, dữ liệu demo, slide 39) |
| 2 | Chuẩn bị sẵn account, lớp, khóa học, dữ liệu | Production: 3 lớp, 2 khóa, 6 lab, 5 tài khoản vai trò (dùng lại tài khoản có sẵn) | `VISTA_DEMO_DATA_MANIFEST_2026-12-15.md`; Student Level 2 thấy 2 khóa và 4 lab | PARTIAL | Student Level 1 chưa có phiên để kiểm (NOT_RUN); Owner đăng nhập thử một lần |
| 3 | Khóa thực hành tập trung điều khiển robot | "Introduction to Robotics Programming — SO-101 Demo": 4 module, 19 bài đọc, 4 lab Blockly/Python có MuJoCo | Student mở được bài học; 4 lab hiện trong Assignments | VERIFIED_PRODUCTION | — |
| 4 | Khóa lý thuyết tách riêng | "Introduction to Robotics & AI — Theory": 3 module, 6 bài đọc, 3 quiz, lớp Robotics Theory | Student thấy hai "Course Track" riêng, mở được bài Theory | VERIFIED_PRODUCTION | Chưa giao quiz cho lớp (không ưu tiên) |
| 5 | Chỉ tạo dữ liệu mới khi hội đồng yêu cầu | Dữ liệu đã dựng sẵn; kịch bản demo không tạo trường/lớp/account/quiz | `VISTA_DEFENSE_DEMO_SCRIPT_2026-12-15.md` | VERIFIED_PRODUCTION (dữ liệu có sẵn) | — |
| 6 | Student: Blockly → mô phỏng → Python Level 2 → nộp trên Web | Blockly Lab, "Continue in Python", Python Lab, Submit | Production 15/12: kéo khối, `robot.home()` sang Python Lab; Blockly và Python nộp, chấm 9/10 | VERIFIED_PRODUCTION | Chuyển tiếp từ bài lab đã giao (nhánh có ghi đè) chỉ có unit test |
| 7 | Student không dùng Desktop | Desktop chỉ cho `robot.control` trong vai trò nhân sự | Quy tắc cài trong Desktop 0.3.15 chạy trên dữ liệu Production: Student (có `robot.control`) → `role_not_operator`; Instructor → ok; School Admin, System Admin → `missing_robot_control` | VERIFIED_INSTALLED_DESKTOP (quy tắc) | Màn hình đăng nhập Desktop bằng tài khoản Student: NOT_RUN (cần thao tác tay, xem hướng dẫn Desktop) |
| 8 | Instructor chấm trên Web rồi dùng chương trình đã xử lý để thị phạm robot thật qua Desktop | Chấm và duyệt tách biệt; Operator Queue | Web: VERIFIED_PRODUCTION (chấm, duyệt, hủy). Desktop khi chưa Binding từ chối đúng | PARTIAL | Giao chương trình cho Operator và chạy SO-101: BLOCKED_BY_HARDWARE |
| 9 | Giới thiệu hai ứng dụng | Slide 9–11, 14–20 | Slide đã đọc, khớp thực tế | PARTIAL | Cần trình bày; chưa phải kiểm thử |
| 10 | Giao tiếp qua server/database chung | Cùng Education API + PostgreSQL | Duyệt tạo trên Web, Desktop nhận mã lỗi từ chính API | VERIFIED_PRODUCTION | — |
| 11 | Python Editor có gợi ý và highlight | CodeMirror | Gõ `robot.` ra 5 lệnh; chữ 4 màu; `robot.fly(3)` bị từ chối | VERIFIED_PRODUCTION | — |
| 12 | UI nhất quán | Layout chung Blockly/Python; UI đã chốt | Quét 61 trang; 390/768 px không tràn ngang | PARTIAL | Hai lỗi nhỏ đã ghi, không sửa |
| 13 | Điều chỉnh Run & Evaluate, Preview | Run không nộp; Submit riêng; Preview 3D | PASS 15,4 s, Twin phát lại, Preview Step 1/2 | VERIFIED_PRODUCTION | Giới hạn zoom Preview PARTIAL |
| 14 | Import/export khóa, module, lesson, quiz | Gói JSON `vista-course-package` và mẫu Excel | Production: xuất JSON; xem trước; trùng bị chặn 409; nhập draft; Excel điền từ mẫu: chuyển đổi, xem trước hợp lệ (2 module, 3 section, 4 activity, 3 assignment, 1 quiz, 2 câu hỏi, 3 tiêu chí rubric) và nhập draft; hai gói demo nhập sạch (0 lỗi, 0 trùng); unit 85 test đạt (local, tuần tự) | VERIFIED_PRODUCTION | Không có nút xuất Excel (chỉ mẫu nhập) |
| 15 | Sửa test case, thêm step và expected | `DEFENSE_TEST_CASES.md` (20 dòng) và workbook bổ sung | `report5-supplement/SEP490_Report5_Test_Cases_SUPPLEMENT_2026-12-15.xlsx` | PARTIAL | 13 Pending: 5 BLOCKED_BY_HARDWARE hoặc NOT_RUN, còn lại PARTIAL; tỉ lệ đạt ghi nhận 88,8% < 90% |
| 16 | Automated test tích hợp CI | GitHub Actions, 6 workflow | Run 49569466336/371/296/281/319/221 trên `99e1da8` đều success | VERIFIED_SIMULATION (CI) | Playwright chạy ở release check/smoke tuần, không nằm trong run của PR này |
| 17 | Cập nhật Unit Test | 9 file spec của workbook | Chạy lại tuần tự 1 worker tại `99e1da8`: 9 suite, 97/97; `report5-supplement/SEP490_Report5_Unit_Test_SUPPLEMENT_2026-12-15.xlsx` | PARTIAL | Con số 176/176 của workbook gốc (cột UTCID) không được suy lại; gắn với working tree cũ |
| 18 | Hoàn thiện VLA với prompt | Desktop "VLA Model Demo": SmolVLA `Elbarbary/so101_smolvla` từ Hugging Face; 50 bước × 6 khớp; ~2,5 s/lần trên GTX 1650 | `evidence-2026-12-14/vla-e2e.json`; `docs/defense/VLA_CURRENT_STATE_AUDIT.md` | PARTIAL: inference VERIFIED_INSTALLED_DESKTOP (bằng chứng 14/12, bản 0.3.13/0.3.12, không chạy lại trên 0.3.15 tối nay) | Điều khiển robot đầu-cuối bằng VLA không có và không được tuyên bố; cần ghi giới hạn này trên slide |

## Giới hạn VLA (phải nói thẳng)
Có: chọn model từ Hugging Face, nhập prompt, suy luận thật, hiển thị hành động, kiểm giới hạn trong mô phỏng. Chưa có: đường chạy hành động VLA xuống robot thật qua Edge, hiệu chuẩn camera, đánh giá chất lượng thao tác. Khoảng cách này là so với kỳ vọng ban đầu "VLA điều khiển robot".
