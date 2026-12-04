# Production DB release plan — course versions (staged migrations)

Status: PLAN ONLY. Nothing here has been applied to Production. Every step below that touches Production needs a separate, explicit owner approval.

Migrations (apply in this order, both are in `database/staged-migrations/`, outside the release manifest):
1. `20261203_course_versions.sql`
2. `20261204_course_description_edits.sql`

## Local rehearsal evidence (disposable Postgres, CI order)
- Fresh bootstrap → safety suite 411/411 → staged migrations → staged tests 8/8 → DB integration 345 passed / 0 failed.
- Security contract: only `copy_course_curriculum(uuid, uuid)` and `remap_course_content(jsonb, jsonb)` are executable by `vista_app_runtime`; both SECURITY INVOKER, `search_path` pinned, no PUBLIC/anon/authenticated/service_role EXECUTE; guard trigger functions revoked. Verifier enforces this exactly.
- Tenant isolation: copy function rejects cross-organization and cross-version-series sources and leaves no rows.
- Rollback rehearsal: `docs/operations/sql/course_versions_rollback_rehearsal_only.sql` restores the original unique constraint/index; re-applying both migrations afterwards gives a schema dump identical to the first apply.

## Order of operations (expand/contract)
1. Take backup (provider snapshot + `pg_dump`); verify restore into a scratch database.
2. Read-only preflight on Production: tables/columns exist, no `version_*`/`curriculum_locked` columns yet, no duplicate `(course_id, code)` in `learning_questions`.
3. Apply migration 1, then 2, in a single approved release run, with plan hash recorded.
4. Postflight: verifier (function ACL/owner/SECURITY INVOKER/search_path), no PUBLIC/anon/authenticated grants, RLS enabled, one backend policy per table, row counts of courses/enrollments/offerings/lessons/assignments/questions unchanged.
5. ONLY THEN deploy the API/web that depend on the new schema. Never deploy them first.

## Rollback / recovery
- While no course has `version_number > 1`: run the rollback script (it refuses otherwise).
- After versions exist: restore from the backup; do not drop columns.

## Still missing before a Production run
- Move the migrations into `database/migrations` + `manifest.json` + `release-scopes.json` and update the postflight/baseline (needs CODEOWNERS review).
- Owner approvals, each separate: (a) merge #326, (b) merge #325, (c) Production migration, (d) deploy.
