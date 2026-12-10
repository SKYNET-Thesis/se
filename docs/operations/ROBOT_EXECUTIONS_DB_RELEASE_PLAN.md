# Scope AA: WF-03 robot executions (PROPOSED, NOT APPROVED)

**Migration:** `database/migrations/20261206_aa_python_robot_executions.sql`

## What changes
One new table `public.python_robot_executions` with a primary key, a partial unique index (one open execution per robot), two lookup indexes, RLS with one
backend policy, `SELECT/INSERT/UPDATE` for `vista_app_runtime` and nothing for `PUBLIC`/`anon`/`authenticated`. No existing table, row, function or trigger
changes; no backfill. Catalog delta: +1 table, +1 RLS table, +1 policy.

## Compatibility
The current API ignores the table. The WF-03 API answers `ROBOT_EXECUTION_NOT_AVAILABLE` while the table is absent or `ROBOT_EXECUTION_ENABLED` is not
`true`, so application and migration can ship in either order. Once this scope is on `main`, the schema gate blocks further deploys until it is applied.

Foreign keys have no `ON DELETE` action: a referenced submission, classroom, user, robot, Lab Session or device cannot be deleted while executions exist.

## Procedure (workflow `Production Database Release`, scope `AA`)
1. Preconditions: scopes up to `Y` applied; a verified backup.
2. `plan` / preflight (read only). Expect `table_already_present=false`, `referenced_tables_present=true`, `runtime_role_present=true`.
3. `apply` (reviewer approval, environment `production-database-apply`).
4. The postflight verifier `scripts/verify_production_release_aa.py` must pass.

## Recovery
- First choice: leave the table and unset `ROBOT_EXECUTION_ENABLED`. Nothing else depends on it.
- While the table is still empty, `DROP TABLE public.python_robot_executions;` restores the previous catalog (the ledger entry then has to be handled by a
  reviewed follow-up; never edit it by hand).
- Anything else: restore from the backup.

Applying this scope does **not** enable anything. Real-arm execution has further switches and is not accepted.
