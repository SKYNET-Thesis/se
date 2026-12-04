# Production DB release plan — scope Y (course versions)

Status: PROPOSED, NOT APPROVED. Nothing here has been applied to Production. Every Production step needs a separate, explicit owner approval.

Scope `Y` in `database/release-scopes.json` applies, in order:
1. `20261205_y_course_versions` (moved byte-identical from `database/staged-migrations/20261203_course_versions.sql`)
2. `20261205_z_course_description_edits` (moved byte-identical from `20261204_course_description_edits.sql`)

Prerequisites: R, V, W, X and everything before them already applied (`requiresApplied`). `20261116_m` stays excluded (hosted-blocked).
Catalog pin: before 101 tables / 59 RLS / 58 policies / 22 triggers / 15 functions; after the same plus 15 triggers and 4 functions.
Postflight verifier: `scripts/verify_production_release_y.py` (66 checks on the rehearsal).

## Local rehearsal evidence (disposable PostgreSQL 17, never Production)
- Fresh bootstrap of the whole manifest, pinned schema fingerprint regenerated; safety suite 411/411 in CI order; staged tests 8/8.
- Upgrade rehearsal: database bootstrapped to the pre-Y manifest, seeded with synthetic courses (published+offering+enrolled, published alone, draft+offering, archived+enrolled), lessons, offerings, a classroom, enrollments, assignments (one classroom-authored), questions and a media asset; snapshot; applied Y with the real migration runner; verifier 66 passed / 0 failed.
  - All 4 courses, 2 enrollments, 2 offerings, 2 assignments, 3 questions, 1 media asset preserved; row digests unchanged ignoring the new columns.
  - Backfill: exactly the 2 expected courses locked (published/archived with an offering or enrollment); exactly 1 assignment flagged classroom-authored; every course stays version 1.
  - Table privileges for PUBLIC/anon/authenticated/vista_app_runtime identical before and after.
  - Function ACL: only `copy_course_curriculum(uuid, uuid)` and `remap_course_content(jsonb, jsonb)` executable by `vista_app_runtime`; SECURITY INVOKER; `search_path` pinned; guard functions executable by no one but the owner.
- Backup/restore: `pg_dump -Fc` of the pre-release database restored into a scratch database with identical row counts.
- Rollback: `docs/operations/sql/course_versions_rollback_rehearsal_only.sql` restored the original constraint and global-question index; re-applying both migrations gave a schema dump identical to the first apply.
- Tenant isolation: the copy function rejects cross-organization and cross-version-series sources and leaves no rows (tests in `tests/database_staged`).

## Production order (each step needs its own approval)
1. Verified backup (provider snapshot + `pg_dump`) and restore check.
2. Read-only preflight/plan (`Production Database Release`, scope `Y`, plan only): preview must show `duplicate_question_codes_per_course = 0` and `new_columns_already_present = 0`; the plan hash binds the preview.
3. Apply scope Y (separate approval), postflight verifier must pass.
4. ONLY THEN deploy the API/web from develop (PR #325 depends on the new schema). Never deploy them first.

## Rollback / recovery
- While no course has `version_number > 1`: rollback script (refuses otherwise).
- After versions exist: restore from the backup; do not drop columns.

## Owner approvals needed (all separate)
(a) merge of the Y release PR (touches CODEOWNERS-protected release tooling and verifiers), (b) Production backup + plan, (c) Production apply of scope Y, (d) merge develop (Offering) into main, (e) deploy.
