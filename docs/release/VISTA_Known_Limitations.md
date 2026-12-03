# VISTA — Giới hạn đã biết (03/12/2026)

| # | Giới hạn | Tác động | Cách xử lý |
|---|---|---|---|
| 1 | **Chưa có thực thi vật lý bằng Python.** Không có driver Follower được commissioning; `mode=physical` bị chặn ở API và ràng buộc DB. | Demo Python chỉ là mô phỏng. | Cần owner duyệt riêng + driver + nghiệm thu phần cứng. |
| 2 | **MuJoCo chỉ kiểm va chạm tự thân**, không có bàn/vật thể, không mô phỏng kẹp vật, không có động lực học servo STS3215. Cặp link chạm nhau từ đầu (`world`/`shoulder`) được loại khỏi kiểm tra. | "Mô phỏng đạt" không bảo đảm an toàn trên robot thật. | Chỉ dùng như xác nhận logic chương trình. |
| 3 | **Giới hạn khớp của plan (±90°…) chưa kiểm trên robot thật.** Chúng nằm trong dải hiệu chuẩn và trong dải mô hình, nhưng chưa được owner xác minh. | Chặn thực thi vật lý. | Owner xác minh khi commissioning. |
| 4 | **Guard Desktop chưa kiểm trên robot thật.** Ngưỡng mặc định (bước 25, bước đầu 60, vận tốc 900/s) là phỏng đoán thận trọng. Lệnh đầu tiên cách vị trí hiện tại > 60 đơn vị sẽ bị từ chối (hai arm phải đặt gần nhau). | Teleoperation có thể bị từ chối nhầm khi đặt arm lệch. | Owner nghiệm thu lại teleop với guard (không tự chạy). |
| 5 | Sandbox **không có giới hạn cgroup** RAM/PID (chỉ rlimit, namespace, kill theo thời gian). Một fork bomb bị chặn bởi wall-clock và dọn namespace, không bởi cgroup. | Rủi ro còn lại trên Edge. | Chạy agent dưới systemd với `MemoryMax`/`TasksMax` khi triển khai. |
| 6 | Sandbox cần `bubblewrap`; trên Ubuntu 24.04 đã chạy được dù `apparmor_restrict_unprivileged_userns=1` (profile bwrap của distro). Máy khác phải kiểm lại; nếu không tạo được sandbox, job **không chạy** (không có fallback). | Edge không xử lý job. | Cài `bubblewrap`, kiểm tra bằng test sandbox. |
| 7 | Python Lab đã nối vào Assignment/Submission/Rubric/Release hiện có và giảng viên **tạo bài Python bằng công tắc trong editor** (đã kiểm bằng trình duyệt). Còn thiếu: không có kiểm thử tự động cho bài Python (chấm hoàn toàn bằng tay, đúng yêu cầu); trang chấm hiển thị nguồn Python nhưng chưa hiển thị báo cáo mô phỏng chi tiết (xem ở "Python Lab runs"); không đổi ngôn ngữ sau khi tạo. | Chấm điểm thủ công. | — |
| 8 | Migration **V phụ thuộc R**; cả hai đang *staged*, chưa trong manifest, chưa được duyệt cho Production. | Python Lab/Edge chưa chạy được trên Production. | Xem Release Readiness. |
| 9 | Refresh phiên Operator chưa kiểm với **Supabase thật** và chưa kiểm qua **UI Electron**; harness dùng IdP giả lập local + API thật. Phiên **không** giữ qua khởi động lại (có chủ đích). | Demo cần đăng nhập Operator lại sau khi mở app. | Nghiệm thu thật trước release. |
| 10 | Importer: mapping đầy đủ được báo cáo, nhưng **chỉ Course/Module/Lesson/Reading/Objective được tạo (draft)**; quiz và câu hỏi chỉ khi có cờ quyết định rõ (`--quiz-settings accept-proposed`, `--questions commit --objective-decision module-bank`); assignment (49), rubric (196 tiêu chí), lab (11), bank practice/reserve và PDF (49) là `PENDING_ACADEMIC_DECISION` hoặc `REFERENCED_NOT_UPLOADED`. | Nội dung chưa đầy đủ trong LMS. | Quyết định học thuật (Claude 02/owner). |
| 11 | Các truy vấn quản trị (đếm thành viên, nhập lớp, quản lý tổ chức) **không** áp dụng cửa sổ hiệu lực; chỉ các truy vấn cấp quyền học tập/metadata được sửa (M9b). | Số liệu thống kê có thể tính cả thành viên hết hạn. | Rà soát riêng nếu cần. |
| 12 | Gói `.deb` Ubuntu chưa cài/chạy (cần `chmod 4755 chrome-sandbox` hoặc AppArmor profile do owner làm); LeLab backend không đóng gói; biến môi trường cho bản đóng gói chưa quyết định. macOS CI từng NOT_RUN. | Chưa có bản cài đặt nghiệm thu. | Việc của owner / release. |
| 13 | Simulation engine mặc định của Edge là `mujoco`; `mock` chỉ khi chọn rõ `--engine mock`. Không tự động fallback. | Máy thiếu mujoco/model sẽ không nhận job mô phỏng (báo lỗi rõ). | Cài `requirements.txt`. |
| 14 | Trang School Admin hiển thị trạng thái Online/Offline từ heartbeat; **không hiển thị phiên bản Agent hay năng lực chi tiết** (engine, mô hình) — xem bằng `vista-edge status` trên máy Edge. | Quản trị viên không thấy engine từ web. | Mở rộng heartbeat nếu cần. |
| 15 | Playwright (trình duyệt) không chạy trong CI của repo; chạy thủ công trên stack local. Spec `lms-robot-lab-access` phụ thuộc thứ tự khi chạy cùng bộ (gán robot trùng). | Cần chạy riêng hoặc stack mới. | — |

## Added 2026-12-04
* Warranty policy is a **DRAFT**; every commercial term is `PENDING_OWNER_POLICY_APPROVAL`; warranty status is UNKNOWN until an operator records a verified row.
* "Ask instructor" has no e-mail/push notification (an in-page counter only), no attachments, no real-time chat.
* Desktop SO-101 onboarding: discovery is Linux `/dev/serial/by-id` only; LeLab (Python venv) is an external install, not bundled; calibration ownership cannot be proven from the file (the operator confirms, then SHA-256 is pinned); not tested on a second clean computer.
* `DEVICE_TOKEN_SECRET` was not rotated by owner decision (`OWNER_ACCEPTED_RISK`).
* R, V, W are released as one scope `R-W`; W cannot be rolled forward separately.

## Added 2026-12-04
* Production is deployed (`84aa30f3`) but **not accepted**: the Production E2E needs owner-approved test accounts/data and the Edge enrollment.
* The Ubuntu Edge machine is still enrolled to the local stack until the owner enrolls it to Production.
* Desktop PRs #14–#16 are unmerged and absent from the only published Desktop build (`v0.1.0`).
* Physical SO-101 acceptance is `OWNER_REPORTED_PASS — EVIDENCE_INCOMPLETE`; Desktop Session Refresh needs the owner's interactive login.
* Two releases were refused/failed on the way (R-W postflight on privileges; the first X attempt by the state-drift guard); both root causes are fixed and recorded in `docs/operations/INCIDENT_RW_POSTFLIGHT_20261203.md`.

## Added 2026-12-04 (acceptance execution)
* The Production acceptance harness was rehearsed locally only; Production E2E still needs six approved TEST accounts of one test school (+ another school), the Edge enrollment, and your sign-in for the manual rows (E2c, E7b, E8).
* The Desktop release workflow (`desktop-release-draft.yml`) is hard-coded to 0.1.0 while the code is 0.1.1; Desktop PRs #13–#16 are unmerged; LeLab is an external install; no packaged Desktop build has been launched or tested on a clean computer.
* Academic content (assignments, rubrics, labs, question banks) remains `PENDING_ACADEMIC_DECISION`; the warranty policy is a DRAFT.
