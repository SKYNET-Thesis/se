# VISTA — Báo cáo hoàn thiện (03/12/2026)

Phạm vi: phần mềm không cần robot. Mọi kiểm thử chạy trên PostgreSQL local dùng một lần, API local, IdP giả lập local, process Edge Agent thật, MuJoCo thật. **Không có robot, serial, Production.**

## Kết luận theo mức (không đánh đồng)
| Mức | Trạng thái |
|---|---|
| **Software Complete** (mô phỏng, không robot) | ✔ Student Python → Edge → sandbox → MuJoCo → LMS → **nộp vào Assignment hiện có** → chấm rubric → release |
| **Local E2E Accepted** | ✔ xem bằng chứng bên dưới |
| **Release Scope Prepared** | ✔ scope `R-V` (chưa duyệt, chưa áp dụng) |
| **Production Deployment** | ⏳ PENDING (cần owner duyệt) |
| **Academic Approval** | ⏳ PENDING (gói giáo trình tự khai báo academic/safety PENDING) |
| **Physical Acceptance** | ⛔ NOT_RUN (không robot; guard Desktop chưa kiểm vật lý) |
| **Release Ready** | ✘ chưa (xem Blockers) |

## Bằng chứng
| Hạng mục | Kiểm chứng |
|---|---|
| Local E2E Edge/API/DB | `edge/ubuntu-agent/e2e/run_local_e2e.py`: mock 38 PASS; **mujoco 39 PASS**; 0 FAIL; 1 BLOCKED (ownership: không có đường vật lý), 1 NOT_RUN (trạng thái phê duyệt) |
| **Tích hợp Assignment** | `e2e/run_assignment_e2e.py`: **19 PASS, 0 FAIL** (giảng viên tạo bài Python qua API tạo bài hiện có, học sinh nộp run COMPLETED, bài nộp nằm trong `learning_submissions`/attempt hiện có, **không có điểm tự động**, nộp hai lần idempotent, run FAILED/bài Blockly/người khác bị từ chối, chấm rubric 5/6+4/4, release, học sinh chỉ thấy điểm sau release, membership hết hạn bị từ chối) |
| Trình duyệt thật | Playwright `python-lab.spec.ts` 3/3 (có luồng nộp bài và xem nguồn Python); `lms-assignment-grading.spec.ts` (Blockly) vẫn đạt; walkthrough demo 6/6 với **form đăng nhập thật** |
| API / DB / Web | jest 1554; DB thật 282; vitest 922; `tsc` sạch; Python importer 11; Edge 34 (MuJoCo 9) |
| Release R-V | verifier `rv`: diễn tập **76/76**; 9 test Postgres; manifest validator và các test scope đạt; **CI #316 xanh ở commit `84883b2` gồm `database-safety`, `fresh-bootstrap`, `validate-inventory`** (CI đã bắt 4 lỗi ghép nối mà bộ test cục bộ rút gọn không thấy: thứ tự phiên bản, danh sách sequence của K-L, catalog của verifier S/T-U, các test giả định R-V chưa tồn tại; đã sửa, không nới lỏng kiểm tra) |
| Membership | M9/M9b: auth guard + 41 truy vấn; spec DB thật; E2E (hết hạn/chưa bắt đầu/thu hồi); SQL tác động chỉ đọc |
| Importer | 2 course, 11 module, 49 lesson, 49 objective (draft); 812/812 câu hỏi xem trước hợp lệ; `module_quiz` B1 commit local 20 câu **draft**, 0 publish; chạy lại → `exists` (sửa lỗi phân trang gây trùng course) |
| Session refresh | harness thật 11/11 (API thật + IdP giả lập); **chưa** Supabase thật, **chưa** UI Electron |
| Desktop guard | 18 test lớp bus LeRobot thật + fake packet writer; Desktop 71/71; CI #16 xanh 3 nền tảng |

## Việc đã làm mới trong lượt này
1. **Scope R-V**: R+V vào manifest, verifier `rv` (76 kiểm tra), scope + workflow + test + tài liệu; K-M verifier, bootstrap và test cũ cập nhật theo (không nới lỏng).
2. **SQL tác động membership** chỉ đọc (`docs/operations/membership_window_impact.readonly.sql`).
3. **Python Lab ↔ Assignment**: bài tập có `constraints.language='python'` (trường `language` mới, tùy chọn, ở API tạo bài sẵn có); `POST /me/python-jobs/:id/submit` dựng attempt/program/version/submission bằng chính các service hiện có (chương trình và plan lấy từ job lưu trên server, không từ client); kind `so101_plan` có validator riêng trong bộ kiểm tra robot-program (không thể vào đường vật lý); trang giảng viên hiển thị nguồn Python; **không tự chấm, không tự công bố**.
4. **Importer**: báo cáo mapping (assignment, rubric 196 tiêu chí, lab, PDF, bank), mọi mục chỉ-đề-xuất hoặc chưa xác định ghi `PENDING_ACADEMIC_DECISION`; quiz và Learning Outcome chỉ khi có cờ quyết định rõ ràng; sửa lỗi phân trang.
5. **Demo**: `scripts/demo/start_local_demo.sh` (một lệnh), tài khoản đăng nhập thật qua IdP giả lập, bài tập Python demo, thiết bị Edge, walkthrough trình duyệt 6/6 + ảnh chụp; sửa lỗi tràn bố cục Python Lab phát hiện từ ảnh chụp.

## Blockers còn lại
| Việc | Ai | Vì sao chặn |
|---|---|---|
| Duyệt scope R-V + backup xác minh + reviewer | Owner | Python Lab/Edge cần 4 bảng trên Production |
| Xem kết quả SQL tác động membership và xử lý nhóm B/C trước khi deploy API | Owner | đổi hành vi Production (người hết hạn mất quyền, kể cả Operator) |
| Nghiệm thu lại teleoperation với guard trên robot thật | Owner | guard chưa kiểm vật lý; ngưỡng là phỏng đoán thận trọng |
| Nghiệm thu refresh với Supabase thật + UI Electron | Claude + Owner | mới kiểm bằng IdP giả lập |
| Quyết định học thuật: Learning Outcome cho câu hỏi, bank practice/reserve, quiz settings, assignment/rubric/lab, PDF | Owner / Claude 02 | importer không tự sáng tác quy tắc học thuật |
| Chấm điểm theo rubric đã duyệt cho bài Python | Giảng viên | rubric demo chỉ để diễn tập; không tự công bố |

## Pull request (không merge, không deploy)
SKYNET-Thesis/se#316 (draft, base develop) · leduc121/vista_lab#15 · leduc121/vista_lab#16 (draft, xếp chồng #15).
