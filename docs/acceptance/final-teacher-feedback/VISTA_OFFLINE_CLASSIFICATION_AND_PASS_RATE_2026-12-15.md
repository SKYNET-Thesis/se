# Phân loại 13 case Pending, pass rate có bằng chứng, fixture Desktop (offline, 15–16/12/2026)

Nguồn: workbook bổ sung `report5-supplement/`. Không có workbook đã nộp nào bị sửa; không case nào bị bỏ.

## 1. Phân loại 13 case
| Nhóm | Case | Ghi chú |
|---|---|---|
| Đã có bằng chứng, xem là giải quyết được | TC-FR01-01 (4 vai trò ghi trên Production 15/12), ST-EXP-05 (Stop lệnh APPROVED → CANCELLED trên Production) | Owner quyết định chép "Passed" vào bản chính |
| Làm được local, đã có bằng chứng CI | TC-FR06-02, TC-FR06-03, TC-NFR02-01 (phần mô phỏng) | Chỉ một phần; phần vật lý còn lại |
| Cần robot thật | TC-FR06-01, TC-FR06-04, ST-RUN-07, TC-NFR04-01, phần vật lý của TC-FR06-02/03 và TC-NFR02-01 | BLOCKED_BY_HARDWARE |
| Cần Owner quyết định phạm vi | TC-FR08-03 (thiết kế "provider job" không tồn tại; registry chỉ là metadata) | Đề xuất re-scope, không tự bỏ |
| Cần dữ liệu ngoài | TC-NFR03-01 (cần profile tải), TC-NFR05-01 (cần truy vấn DB để thấy actor) | NOT_RUN / PARTIAL |
| Tự động hóa | TC-NFR06-01 | Phụ thuộc pass rate bên dưới |
8 kịch bản staging: DS-01a, DS-02a có bằng chứng Production; DS-03a obsolete và viết lại; còn lại PARTIAL/NOT_RUN (xem sheet `Staging-8`).

## 2. Pass rate có bằng chứng
| Mốc | Passed | Tổng | Tỉ lệ |
|---|---|---|---|
| Workbook đã nộp | 103 | 116 | 88,8% |
| + TC-FR01-01 (Production) | 104 | 116 | 89,7% |
| + ST-EXP-05 (Production) | 105 | 116 | 90,5% |
Chỉ vượt 90% nếu Owner chấp nhận hai bằng chứng Production trên. Không tính PARTIAL, BLOCKED hay NOT_RUN vào Passed. Mình không sửa con số trong workbook.

## 3. Use case 14/20
Không nâng. `UC_Catalog.md` và Report 3 đã nằm trong repo requirements nhưng workbook ghi "xác nhận phân loại theo syllabus". Owner hoặc người viết Report 3 xác nhận 20 ứng viên; sau đó ánh xạ vào bằng chứng 15/12. NOT_RUN.

## 4. Desktop: test fixture, KHÔNG phải nghiệm thu app đã cài
Chạy tuần tự, một worker, RAM trống ~6 GiB: 13 file test của repo Desktop (`node --test --test-concurrency=1`), checkout `6e6b8f3` (commit sau bản 0.3.15 đã cài, chỉ thêm test và fake backend): **173 test, 173 đạt, 0 lỗi**. Log: `report5-supplement/desktop_fixture_2026-12-16.log`. Không có phần cứng, không có motor, không chạm Binding thật hay Simulation Edge.
| Hạng mục | Test fixture chứng minh | Trạng thái |
|---|---|---|
| Student không dùng Operator | Student đăng nhập Operator bị từ chối, vẫn không dùng được kênh; Student role có `robot.control` vẫn không là Operator; deep link không chạm phần cứng | VERIFIED_SIMULATION |
| Mọi kênh Operator kiểm Operator trước | Session Student/Demo/chưa đăng nhập đều bị chặn; token hết hạn, mất quyền, API sập → dừng ngay (fail closed); stop/disarm không cần đăng nhập | VERIFIED_SIMULATION |
| Robot Setup và thẻ trạm | Thẻ hiện tên trường, robot, Binding còn được server chấp nhận hay không; offline là "chưa xác minh" | VERIFIED_SIMULATION |
| Kiểm tra Binding, nhận diện danh tính | Danh tính mới kiểm bằng khóa riêng: sai trường, chưa bind, sai robot đều bị từ chối | VERIFIED_SIMULATION |
| USB khi không có phần cứng | Test onboarding/hardware-gate: không thấy bộ chuyển → báo rõ, không mở cổng | VERIFIED_SIMULATION |
| Từ chối thực thi khi chưa Binding hoặc sai Resource | Approval không còn trong danh sách, Resource khác, plan lỗi hash: không bao giờ Start; khởi động thứ hai bị từ chối | VERIFIED_SIMULATION |
| Suspend/Resume/Revoke | Gỡ liên kết cần xác nhận và quyền School Admin, chỉ suspend Edge của trạm này; resume hoàn tác; thiết bị đã rút không resume được; Desktop không có kênh revoke/xóa | VERIFIED_SIMULATION |
| Đăng ký lại | Dùng lại danh tính: không cấp mới, giữ binding; mã sai, thiếu file Station: từ chối trước khi ghi | VERIFIED_SIMULATION |
| Bàn giao A → B | A unbind, Web rút thiết bị cũ, B nhận robot trong một lần chạy, A không dùng được nữa; nếu A chỉ Suspend thì backend vẫn cho B nhận, nên A phải Revoke trên Web mới là cuối cùng | VERIFIED_SIMULATION |
| Recovery và rollback | Ghi dở thì station tự rollback, báo ở bước Binding, retry chạy được; sửa một nhấp cho station bind sai Resource | VERIFIED_SIMULATION |
| Joint limits, runtime config | Joint không biết hoặc không phải số bị bỏ; hiển thị lệnh cạnh đo thật, không bịa giá trị; test `environment-config`, `build-info` (chạy trong `npm test` đầy đủ ở CI Desktop trước đó) | VERIFIED_SIMULATION |
| Execution History | `execution-view`: lịch sử ghi danh tính bài nộp, hash, thời lượng, kết quả, không có mã nguồn | VERIFIED_SIMULATION |
| VLA không phát motor | `vla-demo` (đã gồm trong 173) | VERIFIED_SIMULATION |
Không mục nào ở trên được ghi VERIFIED_INSTALLED_DESKTOP: chưa thao tác trên app đã cài, trừ Operator Queue từ chối khi chưa Binding (đã chụp 15/12). Thao tác tay ngày mai xem checklist.

## 5. VLA
Dùng lại bằng chứng 3/3 inference thật (`evidence-2026-12-14/vla-e2e.json`); không tải model, không chạy GPU, không motor. Test `vla-demo` đạt trong lượt chạy trên. Giới hạn: không có đường VLA → robot thật; xem slide 7, 12, 21, 40, 42, 43.
