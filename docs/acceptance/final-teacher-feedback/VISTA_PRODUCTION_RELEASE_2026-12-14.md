# VISTA — Runbook phát hành Production (preflight lại sáng 15/12/2026)

Chưa merge, chưa migrate, chưa deploy. Mỗi bước thay đổi Production cần Owner đồng ý riêng.

## Phiên bản đã kiểm

| Thành phần | Trước khi phát hành | Ứng viên |
|---|---|---|
| `SKYNET-Thesis/se` `main` = Production | `c0c820b64d54138963bc0cb076298624dedb5ce0` | PR se#362, lấy HEAD bằng `gh pr view 362 --repo SKYNET-Thesis/se --json headRefOid -q .headRefOid` |
| `leduc121/vista_lab` Desktop | 0.3.11 đang cài trên máy trạm | PR #22, version trong `package.json` của HEAD; SHA-256 gói cài ghi trong mô tả PR |

File này nằm trong se#362 nên không ghi được HEAD của chính nó. Trước khi merge, ghi HEAD vào biến và chỉ dùng đúng giá trị đó.

**Thứ tự bắt buộc:** AC trước, Notification Center sau. Workflow AC yêu cầu catalog đúng 103 bảng / 61 RLS / 60 policy (Production đang khớp). Nếu tạo bảng notification trước, catalog thành 105/63/62 và preflight AC sẽ từ chối.

## Preflight chỉ đọc (15/12, sáng)

- API `c0c820b`, `health/ready` đạt cả 4 mục, Web trả 200. Ổ đĩa EC2 còn 6,2 GB. Container API và Digital Twin healthy.
- Catalog 103/61/60. Chưa có bảng notification. Index hàng đợi vẫn là `ux_python_robot_executions_one_open_per_robot`.
- Đúng **một** lệnh còn mở: `a75379c5…`, `APPROVED`, tạo 14/12 21:25, robot SO-101 Dev Rig, chưa thiết bị nào nhận, Lab Session đã hết hạn.
- Không có job Python Lab đang chờ hoặc chạy.
- Simulation Edge `active`, `NRestarts=0`, thiết bị `2dada88f…` không gắn robot.
- se#362 và #22: CI xanh, không xung đột, không tụt sau `main`.

## 0. Ngay trước khi bắt đầu
```bash
curl -s https://api.skynex.best/api/v1/version; echo; curl -s https://api.skynex.best/api/v1/health/ready
```
- Mong đợi: `gitSha` = `c0c820b…`, mọi check `true`.
- Thu hồi lệnh `a75379c5…`: đăng nhập giảng viên đã duyệt → bài nộp đó → Revoke. Chỉ dùng nút trên Web, không sửa bằng SQL.
- Chạy `docs/operations/sql/ac_preflight_readonly.sql` (Supabase SQL editor). Mong đợi: truy vấn 1 rỗng; chỉ có index `…one_open_per_robot`; ghi lại số dòng từng trạng thái để so sau AC.
- **Dừng** nếu còn chương trình APPROVED/CLAIMED/RUNNING. Dặn giảng viên không duyệt chạy robot cho tới hết bước 4.

## 1. Merge Web/API
```bash
HEAD=$(gh pr view 362 --repo SKYNET-Thesis/se --json headRefOid -q .headRefOid); echo $HEAD; gh pr checks 362 --repo SKYNET-Thesis/se
```
```bash
gh pr merge 362 --repo SKYNET-Thesis/se --merge --match-head-commit $HEAD
```
```bash
gh api repos/SKYNET-Thesis/se/branches/main -q .commit.sha
```
- Mong đợi: ghi lại SHA mới (`SHA`). CI trên `main` chạy xong, Auto Deploy khởi động deploy và **schema gate từ chối** (thiếu `20261213_ac_robot_execution_queue`). Production vẫn `c0c820b`.
- **Dừng** nếu CI `main` đỏ, hoặc deploy chạy qua schema gate.
- Khôi phục: chưa có gì thay đổi trên Production; sửa trên `main` rồi chạy lại.

## 2. Database Release — AC
```bash
gh workflow run production-database-release.yml --repo SKYNET-Thesis/se --ref main -f scope=AC -f backup_mode=logical -f expected_main_sha=<SHA bước 1>
```
- Mong đợi: job `preflight` = `ready`, pending chỉ có `20261213_ac_robot_execution_queue`; job `backup` in `restoreTestPassed: True`.
- Sau đó duyệt environment `production-database-apply` trong tab Actions. Verifier `ac` đạt.
- Xác minh: `docs/operations/sql/ac_postcheck_readonly.sql`: có `…one_active_per_robot` và `ix_python_robot_executions_queue`, không còn `…one_open_per_robot`; truy vấn 2, 3 rỗng.
- **Dừng, không duyệt** nếu pending có migration khác, catalog lệch, backup lỗi, hoặc `main` đã đổi.
- Khôi phục: apply là một transaction, lỗi thì không đổi gì. Không rollback về API cũ sau khi đã deploy (rollback-guard chặn); sửa tiếp về phía trước. Công tắc khẩn cấp: `ROBOT_EXECUTION_ENABLED` khác `true` (Owner đổi cấu hình).

## 3. Duyệt deploy AWS
- Job `resume-deployment` tự khởi động Education CI (deploy). Duyệt environment `aws-demo` cho API, rồi Web.
- Mong đợi: API healthy. Nếu container mới không healthy, `deploy-api.sh` tự khôi phục image cũ (image cũ chạy được trên schema AC).
- **Dừng** nếu schema gate vẫn từ chối, hoặc ổ đĩa EC2 còn dưới 3 GB.

## 4. Xác nhận API/Web
```bash
curl -s https://api.skynex.best/api/v1/version; echo; curl -s https://api.skynex.best/api/v1/health/ready; echo; curl -s -o /dev/null -w '%{http_code}\n' https://skynex.best
```
- Mong đợi: `gitSha` = `SHA`; ready; 200. Chạy lại `ac_postcheck_readonly.sql`.
- **Dừng** nếu `gitSha` khác hoặc health lỗi.

## 5. Smoke Student / Instructor / School Admin
| Vai trò | Thao tác | Mong đợi |
|---|---|---|
| Student | Mở bài Python/Blockly, Run & Evaluate, Submit | MuJoCo chạy, Twin phát lại, bài nộp khóa lại |
| Instructor | Mở bài nộp, chấm và công bố; thấy phần duyệt chạy robot riêng với nút Reject | Chấm điểm không tự duyệt robot |
| School Admin | Courses (export), Edge devices, AI models | Trang tải được, không lỗi; Edge devices có ô chọn Robot |

- **Dừng** nếu đăng nhập, nộp bài hoặc chấm bài lỗi. Khôi phục: sửa tiếp trên `main`.

## 6. Notification Center (migration riêng, sau bước 4)
Không nằm trong `manifest.json`, workflow không áp được. Owner chạy trong Supabase SQL editor (project Production): `BEGIN;`, dán nguyên file `database/staged-migrations/20261212_ac_notifications.sql`, `COMMIT;`. Kiểm tra file trước:
```bash
sha256sum database/staged-migrations/20261212_ac_notifications.sql
```
SHA-256 bắt đầu `4d5f5e8d9070ed61`. (Tên đầu file cũng ghi "Migration AC" nhưng **khác** scope AC ở bước 2.)

Post-check (chỉ đọc):
```sql
SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('notifications','notification_membership_state');
SELECT table_name, grantee, string_agg(privilege_type, ',' ORDER BY privilege_type) FROM information_schema.role_table_grants WHERE table_schema='public' AND table_name LIKE 'notification%' GROUP BY 1,2 ORDER BY 1,2;
SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename LIKE 'notification%';
```
- Mong đợi: RLS `true` cả hai; `vista_app_runtime` có INSERT, SELECT, UPDATE; không có `anon`/`authenticated`; 2 policy. Không cần restart API. Chuông hiện trên Web; sự kiện mới (giao bài, công bố điểm) tạo thông báo.
- **Dừng** nếu SQL báo lỗi (transaction tự hủy) hoặc grant khác mong đợi.
- Khôi phục: `BEGIN; DROP TABLE public.notification_membership_state; DROP TABLE public.notifications; COMMIT;` (API trở lại trả 503, Web ẩn chuông).
- Ghi nhớ cho release sau: catalog mới là 105/63/62.

## 7. MuJoCo Run & Evaluate + Simulation Edge
- Chạy một Run & Evaluate trên Production.
```bash
systemctl --user show vista-edge-agent.service -p ActiveState -p NRestarts -p MainPID
```
- Mong đợi: `active`, `NRestarts=0`; job hoàn tất. Không restart service này.

## 8. Merge Desktop
```bash
HEAD=$(gh pr view 22 --repo leduc121/vista_lab --json headRefOid -q .headRefOid); echo $HEAD; gh pr checks 22 --repo leduc121/vista_lab
```
```bash
gh pr merge 22 --repo leduc121/vista_lab --merge --match-head-commit $HEAD
```
Merge không tự phát hành gì (release workflow chạy tay).

## 9. Cài Desktop (đóng app đang cài)
Tên gói và SHA-256 lấy từ mô tả PR #22. Gói nằm trong `vistadesktop/vista-lab-station-queue/dist/phase6-candidate/`.
```bash
sha256sum "/home/quangduc/Code/vistadesktop/vista-lab-station-queue/dist/phase6-candidate/VISTA Lab Station-0.3.13-amd64.deb"
```
```bash
sudo apt install "/home/quangduc/Code/vistadesktop/vista-lab-station-queue/dist/phase6-candidate/VISTA Lab Station-0.3.13-amd64.deb"
```
- Mong đợi: SHA-256 khớp mô tả PR, `dpkg -s vista-lab-station` báo 0.3.13.
- Khôi phục: `sudo apt install --allow-downgrades "/home/quangduc/Code/vistadesktop/vista-lab-station-claude02/dist/phase6-candidate/VISTA Lab Station-0.3.9-amd64.deb"`.
- Nâng runtime robot vật lý: mục 4 của `VISTA_OWNER_RELEASE_REVIEW.md` (không đụng service, identity, calibration).

## 10. Operator Login
Đăng nhập bằng tài khoản giảng viên có quyền `robot.control` của VISTA Academy (station đang ghim trường này). Mong đợi: 3D SO-101 ở màn đăng nhập, vào được app. **Dừng** nếu đăng nhập lỗi.

## 11. Approved Programs Queue: gắn thiết bị của trạm với robot (Owner làm)
Trạm đang dùng chung identity với Simulation Edge (`2dada88f…`). Thiết bị này không gắn robot nên báo `edge_identity_not_bound_to_resource`: từ 09/12 máy chủ chỉ giao chương trình cho thiết bị đã gắn robot (SEC-1). Cần Web mới (bước 3) và Desktop 0.3.13 (bước 9). Bản 0.3.12 **không đủ**: nó từ chối cấu hình khi robot đang có lệnh duyệt chờ chạy.

1. **School Admin** VISTA Academy: Web → School → Edge devices. Tên ví dụ `VISTA SO-101 Station`, ô **Robot** chọn `SO-101 Dev Rig` → Generate enrollment code → Copy code.
2. **Giảng viên** trên máy trạm: Desktop → Thiết lập robot → Cấu hình thủ công → đăng nhập, chọn trường và `SO-101 Dev Rig`, dán mã, tạo identity → chạy preflight → nhập serial Follower và tên người duyệt → Áp dụng.
- Mong đợi: preflight đạt hết, dòng "Cùng Resource: chỉ thay Edge identity chưa gắn Resource"; **không** yêu cầu Suspend thiết bị cũ. Robot Programs không còn lỗi.
- Sau khi đổi binding, chạy thật ở trạng thái **TẮT**; bật lại bằng "Bật chạy thật" khi Owner muốn.
- Lab Session tối 14/12 đã hết hạn: mở Lab Session mới và duyệt lại trước khi kiểm tra hàng đợi. Chưa có robot thật thì không bấm chạy.
- **Dừng** nếu preflight có mục FAIL. Khôi phục: Thiết lập robot → Khôi phục bản sao lưu (cần Suspend thiết bị mới trước); Simulation Edge không bị đụng tới.

## 12. VLA
Desktop cài được trên máy mới (đã kiểm 15/12 với gói 0.3.12 từ thư mục và cache trống: LeRobot 0.6.1, 3 lần suy luận thật trên GTX 1650). Cần Python 3.12 và khoảng 7 GB trống.
```bash
bash "/opt/VISTA Lab Station/resources/app.asar.unpacked/vla/setup-vla.sh"
```
Máy này đã có sẵn môi trường. Trong app: AI Models / VLA → Import model → nhập prompt → Run Inference. Mong đợi: hoàn tất, 50 × 6 giá trị, ghi rõ observation mẫu và "không thực thi". Lỗi VLA không ảnh hưởng phần khác.

## 13. Kiểm tra cuối
Lặp lại lệnh ở bước 4 và 7. Simulation Edge `active`, `NRestarts=0`.
