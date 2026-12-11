# Migration AB (school_ai_models) — audit, 2026-12-10

**Update 2026-12-11: promoted to release scope AB (`database/migrations/`, manifest order 24); still NOT applied to Production, see `docs/operations/SCHOOL_AI_MODELS_DB_RELEASE_PLAN.md`.** Original text: file `database/staged-migrations/20261210_ab_school_ai_models.sql`. Staged, not in `manifest.json`; Production needs the approval-gated release workflow. Tested only on disposable PostgreSQL 17.

| Check | Result | Evidence |
|---|---|---|
| Constraints | status CHECK (5 values), `checksum_sha256 ~ ^[0-9a-f]{64}$`, `active ⇒ status='READY'`, UNIQUE(organization, catalog_key, version) | psql: a row with checksum `x` is rejected by the CHECK; DB spec: `active=true` on REGISTERED rejected |
| Foreign keys | `organization_id → organizations`, `registered_by`/`updated_by → users` | SQL; inserts with random ids fail |
| Tenant isolation | enforced in the service (every query filters `organization_id`; other school → 404); RLS enabled, one `vista_app_runtime` policy; no PUBLIC/anon/authenticated grants; runtime has SELECT/INSERT/UPDATE only (no DELETE) | `information_schema.role_table_grants`, DB spec, browser spec |
| Audit logs | `ai_model.registered/validated/validation_failed/activated/disabled` with actor and org | DB spec order assertion |
| Idempotency | applied three times: no error, no duplicate rows (permissions use ON CONFLICT) | psql exit codes; permission rows counted = 3 |
| Rollback | `DROP TABLE school_ai_models; DELETE role_permissions/permissions WHERE code LIKE 'education.ai_model%'` runs in one transaction; re-applying restores table and grants | psql run |
| Manifest | not listed (verified: `grep school_ai_models manifest.json` = 0); `check_database_workflow_safety.py` passes | script output |
| CI bootstrap | `database-bootstrap.yml` applies AB to the disposable runner database only, before the PostgreSQL integration job; YAML parses; **not run on GitHub** | file diff |
| Open | AB depends on canonical roles `school_admin`/`instructor` (present in the baseline); a dedicated rollback file is not committed to avoid the staged directory being scanned as a migration | decision for Owner |
