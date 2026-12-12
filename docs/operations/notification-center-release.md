# Notification Center: Production migration procedure (migration AC)

**Status: NOT applied to Production. Owner authorization is required for every step below.** This branch never connects to Production.

## What it is
- `database/staged-migrations/20261212_ac_notifications.sql` (SHA-256 `5f81850712fe9975f949e9eedef8c253f777d69fe521561b8e3b7acfcbee7383` at the time of writing; re-check with `sha256sum` before release).
- Additive: one new table `public.notifications`, two indexes, RLS enabled, a policy and `SELECT, INSERT, UPDATE` for `vista_app_runtime`. No existing table, row, function or trigger is touched. It is idempotent (`IF NOT EXISTS` for the table, indexes and policy): applying it twice, or onto a database that already has notification rows, changes nothing (verified: 589 rows kept on a second apply).
- Deleting a user cascades to that user's notifications (verified under the runtime role); an organization that still has notifications cannot be hard-deleted without removing them first (no service deletes organizations).

## Behaviour before and after
- **Before the migration** (API deployed, table absent): `/me/notifications*` answer 503 `NOTIFICATIONS_NOT_AVAILABLE`, the web hides the bell, every event emitter and the sweeper stay silent, and no existing domain operation changes (tested: publish, submit and the sweeper with the table renamed away).
- **After**: new events create notifications from that moment on. Nothing is back-filled; history starts empty.
- The API can be deployed before or after the migration; the order only decides when the bell appears.

## Procedure (owner-run)
1. Confirm the current approved Production schema baseline (`docs/operations/supabase-production-schema-baseline.md`) and that `docs/operations/production-migration-ownership.md` is satisfied. Choose the release path: promote AC into `database/migrations/` + manifest (immutable source commit, SHA-256, contiguous order, second reviewer) or apply the reviewed staged file by the Owner's documented manual route. Either way the application deployment workflow must not execute SQL.
2. Pre-check (read-only): `SELECT to_regclass('public.notifications');` must be NULL; `SELECT 1 FROM pg_roles WHERE rolname='vista_app_runtime';` must return a row; `public.users` and `public.organizations` must exist.
3. Take or confirm a restorable backup / Supabase point-in-time marker.
4. Apply the file once with `psql "$PRODUCTION_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f database/staged-migrations/20261212_ac_notifications.sql` (single transaction; a failure leaves nothing behind). Seconds, no table rewrite, no long lock: it only creates a new table.
5. Post-check (read-only): table exists; `relrowsecurity` is true; `information_schema.role_table_grants` shows exactly SELECT, INSERT, UPDATE for `vista_app_runtime` (and nothing for `anon`/`authenticated`); `SELECT count(*) FROM public.notifications` is 0.
6. Smoke test as a real user after the API with this branch is deployed: `GET /api/v1/me/notifications` returns 200 with `items: []`; the bell appears; register a test Edge device as a School Admin of a test school and confirm one "New Edge device registered" notification appears and is marked read after opening it.
7. Record the result in `docs/operations/DATABASE_MIGRATION_STATUS.md`.

## Rollback
- Application rollback: deploy the previous API/web. The table can stay; it is unused.
- Schema rollback (only if the Owner decides, nothing depends on it): `BEGIN; DROP TABLE public.notifications; COMMIT;` The feature degrades to the "before" state above. Never run it automatically.

## Operational notes
- The sweeper runs every `NOTIFICATIONS_SWEEP_SECONDS` (default 120; 0 disables it) in each API instance. Duplicates across instances are impossible: every event has a per-recipient `dedup_key` under a UNIQUE constraint.
- Notifications are in-app only; no e-mail or push, and nothing here can start, stop or gate a robot.
