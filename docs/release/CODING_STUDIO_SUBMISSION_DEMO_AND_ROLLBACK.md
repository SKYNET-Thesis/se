# Coding Studio Submission — hướng dẫn demo và rollback

Tính năng: Student tự viết chương trình (Blockly hoặc Python) trong Coding Studio **không cần Assignment, Course hay Lab**, mô phỏng MuJoCo, gửi cho Instructor duyệt; Instructor chấm, nhận xét và (quyết định riêng) duyệt cho robot thật; Operator chạy ở Desktop. Nguồn thực thi có hai loại: `ASSIGNMENT` (như cũ) và `CODING_STUDIO`.

## 1. Những gì thay đổi

| Thành phần | Thay đổi |
|---|---|
| Database | Migration **AD** (cộng thêm, tương thích ngược): bảng `coding_studio_requests` (snapshot bất biến + trạng thái duyệt), `coding_studio_request_events` (nhật ký chỉ thêm), cột `python_robot_executions.source_type` (mặc định `ASSIGNMENT`) và `coding_studio_request_id`, `submission_id` cho phép NULL, ràng buộc đúng một nguồn, chỉ mục duy nhất "một approval đang mở cho mỗi request". |
| API | `me/coding-studio/*` (Student), `coding-studio/requests*` (Instructor), `coding-studio/requests/:id/robot-executions*` (duyệt robot). Hàng đợi Desktop mặc định **chỉ ASSIGNMENT**; thêm `?sources=ASSIGNMENT,CODING_STUDIO` mới nhận Coding Studio. Trước khi chạy migration AD, các API Coding Studio trả `503 CODING_STUDIO_NOT_AVAILABLE`; API Assignment không bị ảnh hưởng. |
| Web | Student: nút **Submit for Review** + **My Requests** (`/coding-requests`) trong Python Lab/Blockly Lab, "Edit as new revision". Instructor: **Coding Studio requests** (`/teacher/coding-studio`) tách khỏi **Assignment submissions**; trang chi tiết có Save Assessment / Publish Feedback / Request Changes / Reject / Review & Approve for Real Robot. |
| Edge client | `vista_edge/robot_execution.py` đọc biến `VISTA_QUEUE_SOURCES` (mặc định không gửi gì → chỉ ASSIGNMENT). |
| Desktop 1.2.0 | Queue/History có bộ lọc All / Assignments / Coding Studio, thẻ và chi tiết theo nguồn; cùng preview, Digital Twin, preflight, claim, Start/STOP, telemetry, kết quả. |

Điểm số Coding Studio **không** đi vào tiến độ khoá học, hoàn thành bài tập, Gradebook hay điểm quiz. Điểm cao **không** tự duyệt robot.

## 2. Thứ tự phát hành (bắt buộc)

1. Kiểm tra dung lượng EC2 (`df -h /`), nếu < 5 GB: dọn image cũ theo quy trình đã dùng (không `docker system prune -a --volumes`).
2. Backup database (workflow `Production Database Release`, bước backup) → **plan** → **apply AD** → **verifier `ad`**.
3. Deploy API + Web (một lần, Owner duyệt môi trường `aws-demo`).
4. Cập nhật Edge Agent lên bản chứa `VISTA_QUEUE_SOURCES` **sau** bước 3 (không bắt buộc cho Assignment).
5. Cài Desktop 1.2.0 (`.deb`) trên máy trạm; giữ nguyên `.deb` 1.1.0 để rollback.

Vì sao an toàn nếu lệch thứ tự:

- API/Web trước migration: các route Coding Studio trả 503, Assignment bình thường.
- Desktop cũ + API mới: Desktop cũ không gửi `sources` nên không bao giờ nhận lệnh Coding Studio.
- Desktop mới + API cũ: tham số `sources` bị bỏ qua, chỉ thấy Assignment.
- Desktop mới + Edge cũ: Edge cũ bỏ qua biến môi trường, chỉ liệt kê Assignment.

## 3. Kịch bản demo (≈ 8 phút)

1. **Student** đăng nhập → Coding Studio → Python Lab (không mở bài tập nào). Viết `robot.home()`, `robot.move_joint("shoulder_pan", 30, 2)`, … → **Run & Evaluate** (MuJoCo, Digital Twin chạy).
2. **Submit for Review**: nhập tiêu đề, chọn lớp/Instructor, xem bằng chứng mô phỏng → **Send for review**. (Sửa code sau khi mô phỏng → nút bị chặn, phải Run lại.)
3. Lặp lại với **Blockly** (cùng quy trình, workspace được gửi kèm).
4. Student mở **My Requests**: thấy trạng thái *Submitted*, chưa có điểm.
5. **Instructor** → *Coding Studio requests* → mở request: xem mã chỉ-đọc/Blockly chỉ-đọc, SHA-256, bằng chứng mô phỏng + Digital Twin replay. **Save Assessment** → **Publish Feedback** (Student chỉ thấy điểm sau Publish).
6. Instructor bật **Lab Session** của lớp (như WF03), bấm **Review & Approve for Real Robot**, chọn robot đã cấp cho lớp, chọn *Simulation run* (follower giả) hoặc *Real SO-101* (cần xác nhận).
7. **Desktop 1.2.0** (Operator đăng nhập): Approved Programs → lọc *Coding Studio*, thẻ hiển thị học sinh, lớp, tên chương trình, ngôn ngữ, nhận xét/điểm của Instructor, mô phỏng, robot, SHA-256. Preview → Preflight (robot thật) → Start. STOP luôn có.
8. Kết quả quay về **My Requests** (Execution: Queued → Running → Completed) và trang chi tiết của Instructor.
9. Đối chứng: một Assignment submission cũ vẫn chạy bình thường ở cùng hàng đợi, nhãn *Assignment*.

Trạng thái thực thi hiển thị cho Student: Not Requested, Approved, Queued (đã được Desktop nhận), Running, Completed, Failed, Expired, Cancelled.

## 4. Rollback

| Mức | Cách làm | Ghi chú |
|---|---|---|
| Desktop | Gỡ 1.2.0, cài lại `VISTA Lab Station-1.1.0-amd64.deb` (đường dẫn trong báo cáo). | Desktop 1.1.0 không bao giờ nhận lệnh Coding Studio; lệnh đang chờ vẫn nằm ở server, không mất. |
| Web/API | Chạy lại workflow deploy với image/commit trước đó (rollback image `6209bad`). | Route Coding Studio biến mất; dữ liệu giữ nguyên trong DB. Assignment không đổi. |
| Edge | Khôi phục thư mục backup của agent (`agent.backup-*`) và restart service. | Chỉ cần nếu muốn bỏ `VISTA_QUEUE_SOURCES`. |
| Database AD | **Không cần rollback** để quay về bản cũ: AD chỉ cộng thêm; mã cũ bỏ qua bảng/cột mới (`source_type` mặc định `ASSIGNMENT`). Chỉ khi buộc phải gỡ: khôi phục từ backup trước AD theo quy trình `Production Database Release`. | Có dữ liệu `coding_studio_requests` thì cần Owner duyệt trước khi gỡ. |

Trước khi rollback API/Web khi đang có lệnh Coding Studio ở trạng thái `APPROVED`: để chúng hết hạn theo Lab Session hoặc để Instructor thu hồi (`Stop`) trên trang chi tiết; Desktop cũ không nhìn thấy chúng.

## 5. Desktop 1.2.0 artifact

- Đường dẫn: `/home/quangduc/Code/vistadesktop/backups/coding-studio-1.2.0-b20f206/VISTA Lab Station-1.2.0-amd64.deb`
- SHA-256: `506c4e6c7b1eb7b5db05e98fd9e727ba5afb23103883e444ddf087442e17af7a`
- Commit nguồn: `b20f206` (branch Desktop `feat/desktop-coding-studio-queue`, PR leduc121/vista_lab#29, draft). Nền: cây làm việc của bản 1.1.0 đang chạy (ACT/Vision/camera), được snapshot nguyên trạng.
- Bản rollback: `/home/quangduc/Code/vistadesktop/backups/final-demo-f4bf6b6c/VISTA Lab Station-1.1.0-amd64.deb` (SHA-256 `f4bf6b6cfdc64001fcee336c91a6fad2a425df9e0df4bc16a7a121d4804609b4`).

## 6. Kiểm thử và giới hạn

| Kiểm thử | Kết quả | Ghi chú |
|---|---|---|
| API jest đầy đủ + Postgres 17 (DB spec 6 kịch bản Coding Studio) | PASS | 3 test `learning` chỉ fail khi thiếu staged migration; có staged như CI thì 10/10 pass |
| Web vitest đầy đủ, `tsc`, `vite build` | PASS | |
| Playwright `coding-studio-review.spec.ts` (Blockly + Python không Assignment, MuJoCo thật, Instructor chấm/duyệt, Edge cũ không thấy, Edge mới chạy trên follower giả, kết quả quay về đúng request) | PASS | local và CI `e2e-robot-sim` |
| Playwright `web-closure` + `fake-follower-chain` (luồng Assignment cũ) | PASS | không đổi |
| Desktop 1.2.0 đóng gói (giải nén từ .deb, không cài): hàng đợi hai loại, bộ lọc nguồn, chi tiết, Start trên follower giả, Đã chạy, Execution History | PASS | `desktop-coding-studio.spec.ts`, ảnh chụp trong báo cáo |
| Robot SO-101 vật lý, Desktop 1.2.0 trên trạm có robot thật | NOT_TESTED | chỉ Operator giám sát; không có bằng chứng vật lý thì không ghi PASS |

Mọi kết quả "robot" trong kiểm thử tự động là follower giả/simulation, không phải robot thật.

## 7. Production DB Release: scope AD và Notification Center

Production đã có Notification Center (staged, Owner áp dụng 2026-12-14, không có dòng ledger): +2 bảng, +2 RLS, +2 policy so với catalog 103/61/60 mà scope AD ghim ban đầu. Preflight đã dừng đúng. Scope AD nay chấp nhận **đúng hai trạng thái**: 103/61/60 (chưa có Notification Center) hoặc 105/63/62 (đã có đủ cả hai bảng, có RLS). Thiếu một bảng, thiếu RLS hoặc lệch số khác thì vẫn bị từ chối. Verifier `ad` sau release áp dụng cùng quy tắc (kỳ vọng 105/63/62/38/20 hoặc 107/65/64/38/20).

## 8. Notifications and the Instructor badge (follow-up PR)

Coding Studio uses the existing Notification Center (`notifications` table, per-recipient `dedup_key`, stored while the recipient is offline). Events and recipients:

| Event | Recipient | `event_type` | Opens |
|---|---|---|---|
| Student sends (or resubmits) a request | the requested Instructor, else every reviewer of the class | `coding.submitted` | `/teacher/coding-studio/:id` |
| Feedback published / changes requested / rejected | the Student | `coding.reviewed` / `coding.changes_requested` / `coding.rejected` | `/coding-requests/:id` |
| Robot demonstration approved / declined | the Student | `execution.approved` / `execution.declined` | `/coding-requests/:id` |
| Execution completed / failed / stopped / expired | the Student and the Instructors (and Operators) | `execution.*` | Student `/coding-requests/:id`, Instructor `/teacher/coding-studio/:id` |

Saving a draft assessment notifies nobody. The menu badge on "Coding Studio requests" is `GET /coding-studio/pending-review-count` (newest revisions in `SUBMITTED` or `UNDER_REVIEW`, only for classes the caller may review); it refreshes every 30 s, on focus, and immediately after a review action. No migration is needed (the API only writes to `notifications`).
