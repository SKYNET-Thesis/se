# Incident — R-W applied, postflight failed (2026-12-03, GitHub run 47142073932)

**Status: Production DB is migrated (R, V, W recorded) but NOT yet privilege-correct. API/Web: NOT deployed — NO-GO until scope X is applied and verified.** Nothing below was applied to Production by me; I had no Production access and made no Production change.

## 1. Root cause (reproduced)
Verifier verdict **correct**; this is a **migration defect** (missing REVOKE), not a verifier assumption and not a manifest discrepancy.
* R (`robot_devices`, `device_enrollment_challenges`) and S end with `REVOKE ALL ON TABLE … FROM PUBLIC / anon / authenticated` (the exposure model of migration L). **V and W do not** — I lost the block when V's grants were split into per-privilege loops for the verifier parser, and W copied it.
* Hosted Supabase gives new `public` tables default privileges for `anon`/`authenticated` (and `service_role`). R's tables were revoked and passed; the seven V/W tables kept the defaults and failed: `python_lab_jobs`, `python_lab_job_events`, `device_support_requests`, `device_support_events`, `device_warranty_records`, `learning_help_messages`, `learning_help_questions` — exactly the run's list.
* My local/CI databases have no `anon`/`authenticated` roles, so every test passed; the role-guarded probe in the old test never ran.
* Reproduction with the **real release tool from `main`** on a T-U-state database with Supabase-like default grants: `apply` → *"APPLIED, BUT POSTFLIGHT VERIFICATION FAILED"* on the same seven tables, R's two passing.

## 2. Backup evidence (from the run log — real, not a stand-in)
Dump created 15:46:36Z (before apply started 15:47:54Z): `logical-pg_dump`, sha256 `7f337991…3c1d`, 584,293 bytes, **restore test passed** on a disposable PostgreSQL 17.12 with **92 tables compared** (the pre-R-W schema), SSE-KMS encrypted in `vista-prod-db-backups-…` (object versionId `oqddgXv33Gv5ugTt9mObYfSRy08qtzV9`), retention 90 days; the `apply` job re-verified the evidence (bound to project, scope `R-W`, plan hash `9f2cea35…`, release commit `e538770`) before applying.

## 3. Ledger and schema
`apply` reported `applied: [R, V, W]` with approval `gh-run-47142073932-1`. The postflight **98 checks that passed** include the ledger rows for R, V, W (pinned checksum, provenance executed, sourceCommit), the pinned catalog counts (101 tables / 59 RLS / 58 policies), RLS enabled and tables empty, exact runtime grants, one backend policy per table, the constraints and the permission grant, and unchanged pre-existing rows. Schema compatibility with the build was not run against Production (the `schema-gate` only runs inside a deploy), but because the ledger holds R, V, W it **would now pass** — which is exactly why nobody may approve `aws-demo` before X is applied. The earlier deploy (15:40Z) was correctly blocked by `schema-gate`; `resume-deployment` was skipped; no deploy is waiting.

## 4. Privilege / RLS assessment
* **Not a current data leak**: all seven tables have RLS enabled with exactly one policy, for `vista_app_runtime`; `anon`/`authenticated` have no policy → row access and writes are denied (measured on the reproduction: `anon` sees 0 rows, `authenticated` INSERT → RLS violation). The tables are **empty** and no API/Web is deployed.
* **Real residual exposure**: `anon`/`authenticated` hold all table privileges (98 privilege rows across the seven tables), including **TRUNCATE, REFERENCES, TRIGGER, which RLS does not govern**. PostgREST does not expose TRUNCATE, so exploitation needs SQL-level execution as those roles, but it violates the documented model ("nothing for PostgREST roles") and any future permissive policy would open the tables. **P0 deploy blocker (hygiene), not an active breach.** I could not read Production's actual grants; `docs/operations/sql/production_rw_privilege_readonly_check.sql` lets you confirm them (read-only).

## 5. Fix
**Scope X / migration `20261204_x_revoke_exposed_privileges`** (PR #318, draft): `REVOKE ALL … FROM PUBLIC/anon/authenticated` on exactly those seven tables; restrictive only (no GRANT, no object created or dropped, no row written), idempotent. R, V, W are **not edited** (their checksums are in the Production ledger) and **not re-applied**; the runtime role's grants and policies are untouched; no privilege is widened. R-W is marked `RELEASED … DO NOT RE-RUN` (a re-run would be refused by the planner anyway). Verifier `x` re-checks everything R-W checked plus "no privilege for PUBLIC/anon/authenticated on any of the nine tables", with unchanged rows/ledger/digests — it is also the post-correction proof for R-W, without re-applying it.

**Evidence (disposable DB, real tool):** on the reproduced Production state — `plan --scope X` → `ready`, pending exactly `[X]`; preview 98 exposed privilege rows → apply → **postflight 106 passed / 0 failed**, exposed 98 → **0**; the append-only tables still hold only INSERT+SELECT for the runtime role; `anon`/`authenticated` now get "permission denied" (TRUNCATE included); second plan `nothing_to_do`; `compat` compatible. Tests: `test_x_verifier_postgres.py` 7/7 (including a regression that grants ALL to anon/authenticated on the seven tables, asserts the verifier fails on exactly them, applies X twice, asserts it passes and the runtime grants are byte-identical); whole `tests/database` 409 tests, 0 failures (one bootstrap test needs its label env and passes with it); manifest + workflow safety pass. Evidence file: `docs/operations/evidence/x_rehearsal_20261204_evidence.json` (the backup file in that rehearsal is a test stand-in).

## 6. Exact safe recovery steps (one at a time; I wait for each result)
0. **Do not** re-run R-W. **Do not** approve `aws-demo` for any deploy.
1. *(recommended, read-only)* Run `docs/operations/sql/production_rw_privilege_readonly_check.sql` in the Supabase SQL editor and send me the result sets — confirms the real Production grants/RLS/ledger/row counts.
2. Wait for CI green on PR #318, mark it *Ready for review*, **Merge** into `develop`. Then open PR `develop` → `main`, required checks `api, web, docker, database-safety, validate-inventory` green, **Merge**; copy the new `main` head's full 40-char SHA. *Expect:* `Auto Deploy` may dispatch a deploy that **stops at `schema-gate`** (X pending) — correct; do not approve.
3. Re-run the membership SQL (`docs/operations/sql/membership_window_impact.single_query.sql`) and send me the JSON.
4. Actions → **Production Database Release** → *Run workflow* → **Use workflow from: Branch `main`** → `scope` = **`X`** · `backup_mode` = **`logical`** · `expected_main_sha` = the SHA from step 2. *Expect:* `preflight` `ready` with pending exactly `20261204_x_revoke_exposed_privileges`; `backup` green (a fresh dump + restore test); `apply` waits for your approval in `production-database-apply` — read the plan, approve; *Expect:* postflight **all checks PASS (106 on the rehearsal)** and `resume-deployment` dispatching the deploy. If anything fails: stop and send me the error (apply is one transaction; X only revokes).
5. Re-run the read-only SQL (step 1) and send the result: no row for PUBLIC/anon/authenticated.
6. The dispatched deploy passes `schema-gate`; only then approve `aws-demo` for `deploy-api` and `deploy-web`. Then health + SHA check, Edge enrollment, Production E2E (unchanged plan).

**Owner action needed:** yes — GitHub only (merge #318 → develop → main; run the workflow with `scope=X`; approve `production-database-apply` then `aws-demo`); Supabase SQL editor only for the optional read-only check. No manual change to the Production database, no re-run of R-W.

## 7. GO / NO-GO
* **API/Web deployment: NO-GO** until scope X is applied and its verifier passes.
* **Merging #318 → develop → main: GO** (no Production effect by itself; the schema gate protects the deploy path).
* **Applying X: GO after** steps 1–3 evidence and your approval at `production-database-apply`.

---
## Addendum 2026-12-04 — first X release (run 47155915839) refused by the state-drift guard; recovery

**Status: scope X is still PENDING on Production (nothing applied). R, V, W remain applied. API/Web: NOT deployed — NO-GO until X is applied and verified.**

### What happened
* Run 47155915839 (scope `X`, `backup_mode=logical`, main `34784a87…`, approval `gh-run-47155915839-1`): `preflight` ✔ (plan `ready`, pending exactly `20261204_x_revoke_exposed_privileges`, planHash `eee7e739…`, ledgerDigest `031a25cf…`), `backup` ✔ (dump 16:55:55Z, sha256 `115963cf…`, restore test passed on PostgreSQL 17.12 with **101 tables compared** — i.e. the current post-R-W schema — encrypted, 90-day retention), `apply` ✘: *"State changed since the approved plan (manifest, ledger, catalog or commit drift); refusing to apply"*, `resume-deployment` skipped.
* **No real drift.** Same main SHA (`34784a87…` = `expected_main_sha`), same manifest, same ledger, same catalog; no other workflow touched the database (Auto Deploy failed earlier at "every required check succeeded" because `Database Bootstrap` was red on that commit — a protective stop; it never touches the database).
* **The differing field was `dataPreview`**, which is bound into the plan hash. My X preview counted exposed grants through `information_schema.table_privileges`, a view that lists only grants visible to the *querying role*: the read-only preflight role computed `exposed_grants_on_the_seven_tables: "0"` (it is printed in the preflight plan), the privileged apply role computes 98 → different hashes. The guard did its job; the defect was my verifier. Reproduced exactly: the same preview gives 0 for a limited role and 98 for the privileged role on identical data, while `pg_class.relacl` gives the same count for both.
* **X was not applied**: the guard raises before the apply transaction (no "APPLIED" line, no ledger write).
* **Production grants right now:** I cannot read them; since X is unapplied they must still be the post-R-W state (anon/authenticated holding the default privileges on the seven tables). Confirm read-only with the updated `docs/operations/sql/production_rw_privilege_readonly_check.sql` (now reads `pg_class.relacl`).

### Fixes (PR #320, required CI green on `3ebab8c`; not merged)
* **Release:** the X preview counts through `pg_class.relacl` (identical for every role); regression test asserts the preview is identical under a limited role and the privileged role and still sees the exposure (it fails against the old query). Rehearsal with the real tool on a Production-like database: plan hash **identical** for the read-only and the privileged role, `apply` with the read-only role's plan succeeded, postflight **106 passed / 0 failed**, exposed privilege rows 112 → 0.
* **CI flake (separate cause, unrelated to X):** `iot-feedback.repository.int.spec.ts` slept a fixed 30 ms for its row-lock transaction; on a slow runner the lock was taken late, the repository finished at once, the worker cleared its 1 s visibility timer without ticking, the wait timed out at 20 s and the lock transaction exceeded its 15 s timeout. Reproduced deterministically by delaying the lock; the test now waits until the lock is actually held. No timeout raised, nothing skipped, worker logic unchanged. 10/10 passes plain, 8/8 under CPU load; CI-equivalent integration suite: 335 tests, 0 failed (the runtime-role suite needs the CI-seeded fixture ids and passes 8/8 with them).

### Exact recovery steps (one at a time; I wait for each result). The plan hash is bound to the commit, so the new run needs the NEW `main` SHA.
0. Do **not** re-run R-W; do **not** approve `aws-demo` for any deploy.
1. *(recommended, read-only)* Run the updated `production_rw_privilege_readonly_check.sql` in the Supabase SQL editor and send me the result sets.
2. PR #320: *Ready for review* → **Merge** into `develop`; then PR `develop` → `main` (required checks `api, web, docker, database-safety, validate-inventory` green) → **Merge**; copy the full 40-char SHA of the new `main` head. *Expect:* a dispatched deploy stops at `schema-gate` (X pending) — correct; do not approve.
3. Re-run `docs/operations/sql/membership_window_impact.single_query.sql` and send me the JSON.
4. Actions → **Production Database Release** → *Run workflow* → **Use workflow from: Branch `main`** → `scope` = **`X`** · `backup_mode` = **`logical`** · `expected_main_sha` = the SHA from step 2. *Expect:* `preflight` `ready` with pending exactly `20261204_x_revoke_exposed_privileges` and `exposed_grants_on_the_seven_tables` **non-zero (98 or 112)** in the plan's `dataPreview` — if it is `0` again, STOP and send me the plan; `backup` green (a **fresh** dump + restore test; the earlier backup is bound to the old plan and is not reused); `apply` waits in `production-database-apply` — read the plan hash and pending version, approve; *Expect:* postflight all PASS (**106** on the rehearsal) and `resume-deployment` dispatching the deploy. If `apply` is refused with "State changed" again: stop, send me the run id — do not retry.
5. Re-run the read-only SQL: no row for PUBLIC/anon/authenticated on the nine tables.
6. Only when the dispatched deploy passes `schema-gate`: approve `aws-demo` for `deploy-api` and `deploy-web`; then health + SHA check, Edge enrollment, Production E2E.

### GO / NO-GO
* **Merge #320 → develop → main: GO** (required CI green; no Production effect by itself; the schema gate protects the deploy path).
* **Apply X: GO after** steps 1–3 and your approval at `production-database-apply`.
* **API/Web deployment: NO-GO** until X is applied and its verifier passes.
