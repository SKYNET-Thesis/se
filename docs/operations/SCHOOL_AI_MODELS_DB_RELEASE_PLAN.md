# Release scope AB — School Admin AI Models (database)

Status: **PROPOSED, NOT APPROVED. Nothing has been applied to Production.** Written for the Owner and the release reviewer.

## What AB is
`20261210_ab_school_ai_models` (pinned in `database/release-scopes.json`, scope `AB`, verifier `ab`):
- one new table `school_ai_models` (metadata of a catalogue model a school registered; nothing is executed): RLS on, one backend policy, runtime role `SELECT/INSERT/UPDATE` only, nothing for `PUBLIC`/`anon`/`authenticated`; CHECKs (active ⇒ READY, status set, SHA-256 shape), UNIQUE (school, catalogue key, version);
- two permission rows (`education.ai_model.manage` → school_admin; `education.ai_model.view` → school_admin, instructor) and their role mappings. Students and every other role hold neither.
- Additive and idempotent. No existing table, row, function or trigger changes. Catalog delta: +1 table, +1 RLS table, +1 policy.

Dependencies: `requiresApplied` = every manifest migration through AA (23 versions). Migration **M stays excluded** (hosted-blocked, not part of this release); AB does not depend on M and the M privilege checks accept AB's table (`RELEASED_EXTENSION_FILES`). Staged `20261206`/`20261207` (prerequisite assessment/retirement) are independent and stay staged: the API reads them through `to_jsonb` and works without them.

## API behaviour while AB is not applied
The API never returns 500 for AI Models. `SchoolAiModelService.schemaReady()` checks the table and both permissions; until they exist every AI Models call answers **503 `AI_MODELS_NOT_AVAILABLE`**, `GET /education-admin/ai-models/capability` returns `{available:false}` and the School "AI Models" page shows "not available yet" and calls nothing else. A negative answer is re-checked on every call, so applying AB takes effect without a restart. Fails closed on a database error.

## Order (enforced, not just documented)
1. **Backup** — `production-database-release.yml` (`backup_mode` managed|logical) with fresh evidence; the workflow refuses to apply without it.
2. **Plan** — scope `AB` (read-only; validates manifest provenance, SHA-256 pins, ledger = `requiresApplied`, pinned catalog before = 102 tables, 60 RLS, 59 policies, 37 triggers, 19 functions).
3. **Apply AB** — reviewer approval (`production-database-apply`), one transaction, ledger row written.
4. **Verify** — postflight verifier `ab` runs inside the workflow (69 checks on the rehearsal: ledger, catalog +1/+1/+1, columns, FKs, CHECKs, indexes, RLS, privileges, permission mapping, table empty, no row count changed). Any failure = the release fails.
5. **Deploy API, then Web** — `backend-ci.yml` deploy dispatch: `schema-gate` runs `production_db_release.py compat` (read-only) and **blocks the deployment while any manifest migration is missing from the ledger** (rehearsed: "migrations not applied to the database: 20261210_ab_school_ai_models"). So the API/Web build that contains AB cannot reach EC2 before step 4.
6. Smoke: School Admin opens AI Models, sees the registry; Student/Instructor see no manage action.

## Rollback
- **API/Web:** redeploy the previous image / static build (`vista-deploy-api` restores the environment snapshot). The previous image never names `school_ai_models`, so it runs unchanged on the new schema. This is **not** a database rollback.
- **Database:** none by redeploy. AB is additive; the safe default is to leave it applied. Removing it needs a reviewed down-script (drop `school_ai_models`, delete the two permissions' mappings and rows, remove the ledger row) **and** fresh backup/PITR evidence; do it only while the table is empty (the verifier asserts it starts empty). Data written after the release exists only in the table: restore, not redeploy, is the recovery for corruption.

## Evidence (disposable PostgreSQL 17 only)
- Fresh bootstrap of the whole manifest (24 migrations): pinned fingerprint `e835fdce…`.
- Upgrade rehearsal from the Production-equivalent state (manifest through AA, fingerprint `ddc6d7d0…`): `plan --scope AB` → status `ready`; snapshot; apply; verifier `ab` 69/69; resulting fingerprint equals the fresh bootstrap; 24 ledger rows.
- Database safety suite 428 tests, 0 skipped; staged M tests 8/8 on top of AB; `check_database_workflow_safety.py` passes.
