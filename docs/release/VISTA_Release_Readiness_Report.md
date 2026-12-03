# VISTA — Báo cáo sẵn sàng phát hành (03/12/2026)

**Không có gì được merge, deploy, hay áp dụng migration lên Production.** Báo cáo này phân biệt bốn mức: *Ready for release* (code + test + CI xong) → *Approved for release* (owner duyệt) → *Deployed* → *Production accepted* (E2E trên Production).

## 1. Trạng thái theo hạng mục

| Hạng mục | Ready | Approved | Deployed | Prod accepted | Ghi chú |
|---|---|---|---|---|---|
| M9/M9b: cửa sổ hiệu lực membership (code API) | ✔ (jest 1553, DB thật 282) | ✘ | ✘ | ✘ | **Đổi hành vi Production**: thành viên hết hạn/chưa bắt đầu sẽ mất quyền. Xem §3. |
| Migration R (device provisioning) | staged | ✘ | ✘ | ✘ | Chưa trong manifest; đã chạy ở môi trường test CI. |
| Migration V (python_lab_jobs) | staged | ✘ | ✘ | ✘ | Phụ thuộc R. Chưa có release scope. |
| Python Lab + Edge | ✔ draft PR #316 | ✘ | ✘ | ✘ | Chỉ mô phỏng. |
| Curriculum importer | ✔ công cụ | ✘ | ✘ | ✘ | Import Production chưa chạy; nội dung PENDING duyệt học thuật. |
| Desktop PR #15 / #16 | ✔ code | ✘ | ✘ | ✘ | #16 cần owner nghiệm thu lại trên robot. |

## 2. Thứ tự và phụ thuộc migration
1. (đã trong manifest) K, L, … S, T-U theo `database/release-scopes.json`.
2. **R** `20261120_r_device_provisioning` — cần L và K; thêm `robot_devices`, `device_enrollment_challenges`, quyền `education.devices.manage`; cộng thêm, idempotent; runtime role chỉ SELECT/INSERT/UPDATE.
3. **V** `20261203_v_python_lab_jobs` — cần R (`robot_devices`); thêm 2 bảng, RLS, quyền runtime (events chỉ INSERT/SELECT). `mode` bị ràng buộc `'simulation'`.
Cả hai cộng thêm, không viết lại dòng nào, không đổi bảng có sẵn. Để phát hành cần **tạo scope mới trong `release-scopes.json`** (ví dụ `R-V`) với SHA-256 pin, kiểm danh mục trước/sau, qua workflow "Production Database Release" có reviewer duyệt và backup đã xác minh — **tôi chưa tạo scope này** (cần owner quyết định).
Thứ tự an toàn: áp migration trước, deploy API sau (API mới chịu được bảng mới; API cũ bỏ qua bảng mới). Không deploy API mới (module `python-lab`) trước khi V được áp, vì các route job sẽ lỗi (chỉ ảnh hưởng route mới, không phá route cũ — nhưng cần kiểm).

## 3. Tác động dữ liệu Production hiện có (M9/M9b) — owner chạy SQL chỉ đọc
Trước khi duyệt, kiểm tra ai sẽ mất quyền:
```sql
SELECT o.name, r.code AS role, m.status, count(*) AS memberships,
       count(*) FILTER (WHERE m.ends_at IS NOT NULL AND m.ends_at <= now()) AS expired,
       count(*) FILTER (WHERE m.starts_at > now()) AS not_started
FROM public.memberships m
JOIN public.organizations o ON o.id = m.organization_id
JOIN public.roles r ON r.id = m.role_id
WHERE m.status = 'active'
GROUP BY 1,2,3
HAVING count(*) FILTER (WHERE (m.ends_at IS NOT NULL AND m.ends_at <= now()) OR m.starts_at > now()) > 0
ORDER BY 1,2;
```
Kết quả khác rỗng = có người sẽ bị từ chối ngay sau deploy (đúng ý định bảo mật nhưng cần báo trước). Operator đã xác nhận: instructor, VISTA Academy, `ends_at` NULL → không ảnh hưởng.

## 4. Rollback / phục hồi
- **API**: quay lại image trước (module `python-lab` vắng mặt không ảnh hưởng route cũ). M9b là thay đổi SQL trong code: rollback = deploy image trước.
- **V**: `DROP TABLE public.python_lab_job_events; DROP TABLE public.python_lab_jobs;` (chỉ sau khi không còn API dùng nó).
- **R**: xem header migration R. Cả hai không có dữ liệu cũ để khôi phục (chỉ thêm bảng mới).
- **Importer**: chỉ tạo bản draft; dọn dẹp = lưu trữ (archive) course có tag `vista-import_*` qua API, không xóa DB.

## 5. Điều kiện triển khai
- **API**: `DEVICE_PROVISIONING_ENABLED=true` và `DEVICE_TOKEN_SECRET` ≥ 48 ký tự (validator `production-config.ts`); không cần origin mới (Edge là client không phải trình duyệt; web gọi cùng origin). Không cần quyền service-role cho Edge.
- **Edge host (Ubuntu)**: `bubblewrap`, Python venv `requirements.txt` (cryptography, mujoco), thư mục mô hình SO-101 (mặc định trong repo, hoặc `VISTA_SO101_MODEL_DIR`); chạy dưới systemd với `MemoryMax`/`TasksMax`; thiết bị đăng ký bởi School Admin (mã ghi danh một lần). Chỉ HTTPS outbound.
- **Giám sát/log**: agent ghi JSON event (không có token/khóa); API ghi `python_lab_job_events` (audit); nên cảnh báo khi job `TIMED_OUT`/`FAILED(WORKER_LOST)` tăng.
- **Web**: bundle có Python Lab (chunk CodeMirror tải lười); route `/python-lab`, `/teacher/python-jobs`.

## 6. Chặn phát hành (P0/P1 còn lại)
| Mức | Việc | Ai |
|---|---|---|
| P0 | Duyệt + tạo release scope R-V và áp migration (hoặc quyết định không phát hành Python Lab lên Production) | Owner |
| P0 | Duyệt thay đổi hành vi M9/M9b sau khi xem kết quả SQL §3 | Owner |
| P0 (Desktop) | Nghiệm thu lại teleop với guard trên robot thật | Owner |
| ✔ | CI #316 và #16 xanh ở commit cuối (macOS/Windows/Ubuntu cho #16) | — |
| P1 | Nghiệm thu refresh với Supabase thật + UI Electron | Claude + Owner |
| P1 | Quyết định học thuật trước khi import câu hỏi; duyệt học thuật nội dung | Owner / Claude 02 |
| P2 | Nối Python Lab với Assignment/Submission nếu cần chấm điểm | Claude |

**Kết luận: KHÔNG phải "Release Ready" toàn phần.** Code Education/Edge ở mức Ready (chờ CI cuối); Production cần các phê duyệt ở §6.
