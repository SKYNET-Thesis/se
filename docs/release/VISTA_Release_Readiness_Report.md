# VISTA — Báo cáo sẵn sàng phát hành (03/12/2026)

**Không có gì được merge, deploy hay áp dụng lên Production.** Bốn mức: *Ready for release* (code + test + CI) → *Approved for release* (owner duyệt) → *Deployed* → *Production accepted*.

## 1. Release scope R-V (đã chuẩn bị, chưa duyệt)
| Mục | Kết quả |
|---|---|
| Scope | `R-V` trong `database/release-scopes.json`; có trong lựa chọn workflow "Production Database Release"; verifier `rv` đã đăng ký |
| Migration | `20261203_r_device_provisioning` → `20261203_v_python_lab_jobs`, đã chuyển từ staged sang `database/migrations/` và ghim SHA-256 trong manifest (`sourceCommit` theo quy trình hai commit); R đổi tên từ `20261120_r_…` để đúng thứ tự phiên bản tăng dần và bỏ `BEGIN/COMMIT` (runner giữ giao dịch) |
| Phụ thuộc | D-L, N, O-Q, S, T-U đã áp dụng (`requiresApplied`); V cần R |
| Thứ tự | Migration **trước**, API **sau** (API cũ bỏ qua bảng mới; API mới cần bảng cho route job/thiết bị) |
| Tương thích ngược | Chỉ thêm 4 bảng, không đổi bảng/cột/policy/trigger/function cũ, không ghi lại dòng nào; catalog 92/50/49/22/15 → 96/54/53/22/15 (đo thật) |
| Kiểm thử | `tests/database/test_rv_verifier_postgres.py` 9 test; **diễn tập develop → snapshot → áp R,V → verify: 76/76**; manifest validator, `check_database_workflow_safety`, `test_migration_manifest`, `test_production_db_release`, `test_bootstrap_dev_database`, `test_km_migration_contract` đạt; `dev-schema-expectation.json` tái tạo |
| Backup/rollback | `docs/operations/PRODUCTION_DB_RELEASE_RV.md` (backup xác minh trước; DROP 4 bảng nếu chưa có dữ liệu; sau đó dùng backup hoặc `DEVICE_PROVISIONING_ENABLED=false`) |
| Release gates còn lại | **reviewer production-database-apply duyệt**, backup xác minh, owner đã xem tác động membership (§2); CI của PR #316 đã chạy toàn bộ `database-safety`/`fresh-bootstrap`/`validate-inventory` và xanh; workflow release chỉ chạy khi chọn scope |

## 2. Tác động dữ liệu Production (membership M9/M9b) — owner chạy SQL chỉ đọc
`docs/operations/sql/membership_window_impact.readonly.sql` (chỉ `BEGIN READ ONLY`, chỉ đếm, không PII; đã kiểm cú pháp và kết quả trên DB local) trả: A. active hợp lệ · B. active nhưng **hết hạn** · C. active nhưng **chưa bắt đầu** · D. không active (đã bị từ chối) · E. org không active · theo vai trò và số tổ chức · **staff/operator bị ảnh hưởng (có `robot.control`)** · học sinh còn lớp đang hoạt động bị ảnh hưởng · lệch tổ chức (classroom_members ↔ memberships) · sắp hết hạn trong 7 ngày. `verify_production_release_rv.py --preview` in cùng số liệu (nhóm B/C/theo vai trò) vào kế hoạch release.
Quy tắc xử lý trước deploy API: nhóm B/C ≠ 0 → báo trước và gia hạn/sửa `ends_at` **qua quy trình quản trị** (không sửa trực tiếp bằng SQL ghi); lệch tổ chức ≠ 0 → xử lý riêng; staff có `robot.control` bị ảnh hưởng → xử lý trước vì họ mất quyền Operator ngay.

## 3. Trạng thái các hạng mục
| Hạng mục | Ready | Approved | Deployed | Prod accepted |
|---|---|---|---|---|
| Python Lab + Edge + MuJoCo + tích hợp Assignment (PR #316) | ✔ CI xanh ở commit `84883b2` | ✘ | ✘ | ✘ |
| M9/M9b (cửa sổ hiệu lực membership) | ✔ | ✘ | ✘ | ✘ |
| Scope R-V | ✔ chuẩn bị | ✘ | ✘ | ✘ |
| Importer Curriculum | ✔ công cụ (draft, mapping PENDING) | ✘ | ✘ | ✘ |
| Desktop #15/#16 | ✔ code; #16 chờ owner nghiệm thu robot | ✘ | ✘ | ✘ |

## 4. Điều kiện triển khai (API / Edge / Web)
- API: `DEVICE_PROVISIONING_ENABLED=true`, `DEVICE_TOKEN_SECRET` ≥ 48 ký tự; Edge không dùng service-role; không cần origin mới.
- Edge: `bubblewrap`, venv `requirements.txt` (cryptography, mujoco), mô hình SO-101; systemd `MemoryMax`/`TasksMax`; chỉ HTTPS outbound; thiết bị ghi danh bởi School Admin.
- Web: route `/python-lab`, `/teacher/python-jobs`; trang chấm bài hiển thị nguồn Python.
- Giám sát: log agent JSON, `python_lab_job_events`; cảnh báo `TIMED_OUT`/`WORKER_LOST` tăng.

## 5. Kết luận
**KHÔNG phải "Release Ready" toàn phần.** Còn: duyệt scope R-V + backup + reviewer; xem tác động membership; nghiệm thu robot cho guard Desktop; nghiệm thu refresh với Supabase thật/UI Electron; duyệt học thuật nội dung; quyết định học thuật cho importer (Learning Outcome, quiz, assignment, lab, rubric).
