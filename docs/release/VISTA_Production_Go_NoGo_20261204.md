# Production release Go/No-Go — 2026-12-04

## DECISION: **NO-GO**

Do not merge #316 to `develop`/`main` as it stands. Reason (technical, verified from source and the real manifest):

**P0 — scopes R-V and W cannot both be released from one `main` manifest.** `scripts/production_db_release.py::build_plan` (lines ~236–247) requires the *whole* manifest to equal `requiresApplied + versions` of the chosen scope, and the pending ledger versions to equal that scope's versions exactly. With the manifest ending `…R, V, W` (19 entries):
* `scope=R-V` expects 18 entries → refused: "Manifest versions differ from the approved scope R-V" (W is the extra entry).
* `scope=W` expects 19 entries (passes that check) but `pending` would be `[R, V, W]` ≠ `[W]` because R and V are not yet applied → refused: "The pending migrations are not exactly the approved release versions".
So neither scope can be planned: a deadlock introduced when W was added to the manifest. (I derived this from the code and `database/release-scopes.json`; the existing test `test_a_future_migration_needs_its_own_reviewed_scope_and_leaves_d_i_untouched` encodes the same rule. I could not run the tool end-to-end locally — its local preflight returned `psql exit 2` — so this is source-level evidence, not an observed refusal. It would be observed, harmlessly, as a failed read-only `preflight` job on Production.) W was therefore **not** independently releasable, contrary to my earlier note in `PRODUCTION_DB_RELEASE_W.md` — that statement is wrong and is corrected below.

### Fix options (owner chooses; none implemented yet)
* **A. One combined scope (recommended):** define scope `R-W` = `[R, V, W]` with `requiresApplied` = D…U, one workflow run, one approval, one backup; a thin combined verifier runs the `rv` and `w` checks. The release tool's safety logic is unchanged. Cost: W can't be rolled out separately from R-V; needs re-rehearsal (~1 session).
* **B. Two sequential merges:** PR1 keeps W's SQL in `database/staged-migrations/` (manifest ends at V) → release R-V → PR2 promotes W → release W. Two merges and two deploys; the first deploy ships the `support` API/screens without their tables (new routes would error until W).
* **C. Teach the release tool to allow later pending scopes:** most flexible, but changes safety-critical release code; not recommended this close to release.

## Evidence checklist (read-only audit)
| # | Item | Result |
|---|---|---|
| 1 | PR #316 HEAD / CI | HEAD `51de0a2` (= local). Required checks on `main`: api, web, docker, database-safety, validate-inventory. For `51de0a2`: api, web, database-safety, validate-inventory, runtime, syntax = pass; `docker` and `fresh-bootstrap` were still running when read (the previous head `5155b5a` had all green). `develop` has no branch protection. |
| 2 | Draft/merged | **Draft, OPEN**, mergeable, `mergeStateStatus=UNSTABLE` (checks pending); not merged. |
| 3 | develop → main | `develop` (`47eed87`) is an ancestor of `main` (`65da562`; main-only commits are merge commits). #316 is 35 commits ahead of develop. Flow: ready + merge #316 → `develop`; then PR `develop` → `main`; `main` requires the 5 checks, no required reviewers. |
| 4 | Order | D…U (applied) → **R → V** (V needs R's `robot_devices`) → **W** (needs R; ledger enforces R and V applied first). **Currently blocked by the P0 above.** |
| 5 | Workflow | `Production Database Release` (`production-database-release.yml`): `workflow_dispatch`, runs only on `main`; inputs `scope` (choice: D-I, J, K-L, N, O-Q, S, T-U, R-V, W), `backup_mode` (choice: managed, logical; default managed), `expected_main_sha` (required, full 40-char SHA = current head of `main`, from a merged PR). Jobs: preflight (env `production-database-preflight`, no reviewers) → backup (logical only) → apply (env `production-database-apply`, reviewer **leduc121**) → resume-deployment (dispatches `Education CI` action=deploy on main, which still needs schema-gate and the `aws-demo` reviewer **leduc121**). |
| 6 | Backup/recovery | **No fresh evidence exists** (it is produced by the run). The previous release (T-U, 2026-11-28, run success) used **`logical`**: the dump, restore test on a disposable PostgreSQL 17 and encrypted upload all ran and passed, and `apply` re-verified them. Use `logical` again unless the owner has confirmed a paid plan with managed backup/PITR. |
| 7 | Membership impact | Last result on file (approval table): 59 valid, 0 expired, 0 not-started — **stale** (not re-run for this release). Must be re-run right before apply and right before deploy (`docs/operations/membership_window_impact.single_query.sql`, owner pastes JSON). |
| 8 | Schema gate | `schema-gate` (env `production-database-preflight`, read-only) blocks API/Web deploy while the Production ledger lacks any manifest migration (design: migration first, API after). `AWS_DEPLOY_ENABLED=true`, so pushing to `main` triggers Auto Deploy → deploy dispatch → blocked by the gate until the DB scope(s) are applied (intended). |
| 9 | W separate from R-V? | **No, not with the current tooling** (P0). Needs option A or B. |
| 10 | Security / P0 | **P0 above.** `DEVICE_TOKEN_SECRET`: owner decided **not to rotate** → recorded as an **owner-accepted risk**; I make no claim the secret is safe or rotated. No workflow or script gate requires rotation (the secret is not referenced by any workflow), so this does not by itself force NO-GO. The API still needs `DEVICE_PROVISIONING_ENABLED=true` and a `DEVICE_TOKEN_SECRET` of ≥ 32 characters in AWS Secrets Manager (I cannot read it; without it device routes return 503). Pre-existing failing checks `website-public-smoke`, `platform-system-admin` remain unclassified by the owner (locally `platform-system-admin` failed on a fixture helper; not investigated). Physical SO-101 acceptance is **not** a release gate for the web/DB release, and is not recorded (see physical report). |

## Missing prerequisites (all must be true for GO)
1. Owner picks fix A or B; the fix is implemented, rehearsed on a disposable database, and CI is green on the new head. **(blocking)**
2. CI green on the final #316 head (`docker`, `fresh-bootstrap` were pending at `51de0a2`).
3. Owner marks #316 ready and merges to `develop`, then `develop` → `main` (owner action).
4. Membership impact SQL re-run immediately before apply (owner).
5. Owner confirms `DEVICE_PROVISIONING_ENABLED=true` and a ≥ 32-char `DEVICE_TOKEN_SECRET` exist in the Production secret (owner; accepted-risk noted).
6. Owner states `backup_mode` (`logical` recommended, as last time).
7. Owner classifies the two pre-existing failing checks as accepted or fixes them.

## Exact GitHub steps — to use ONLY after the P0 is fixed and I confirm GO
(Input names/values are taken verbatim from the workflow YAML.)
1. **Merge:** PR #316 → base `develop` (mark *Ready for review*, all checks green, **Merge**). Then open PR `develop` → `main`, checks `api, web, docker, database-safety, validate-inventory` green, **Merge**. Copy the full 40-character SHA of the new `main` head. *Expect:* `Education CI` push run on main succeeds; `Auto Deploy` may dispatch a deploy that **stops at `schema-gate`** (this is correct; do not approve `aws-demo`).
2. **DB release (one run per scope that the fix defines; with option A there is one run):** Actions → **Production Database Release** → *Run workflow* → **Use workflow from: Branch `main`** → `scope` = (`R-W` under option A / `R-V` then `W` under option B) · `backup_mode` = `logical` · `expected_main_sha` = the SHA from step 1 → *Run*.
3. *Expect:* `preflight` green (plan status `ready`, summary lists exactly the pending versions); `backup` green (logical dump, restore test, encrypted upload, hashes-only summary); `apply` waits for **your** approval in environment `production-database-apply` — approve only after reading the plan hash and pending versions; after apply the verifier prints all checks PASS and `resume-deployment` dispatches the deploy.
4. **Deploy:** the dispatched `Education CI` (action=deploy) must pass `schema-gate` and then wait for your approval in `aws-demo` for `deploy-api` and `deploy-web`. Approve; verify health and that the deployed SHA equals `main`.
5. **If a gate fails:** stop. `preflight` failure (identity/ledger/manifest/sha) = nothing was changed; paste the error to me. `backup` failure = nothing changed; do not switch to a weaker mode silently. `apply` failure = the transaction rolls back (single transaction); do not re-run until I confirm the cause. Never approve `aws-demo` while `schema-gate` is red. Rollback guidance is in `PRODUCTION_DB_RELEASE_RV.md` / `…_W.md`.

## Correction to earlier documents
`docs/operations/PRODUCTION_DB_RELEASE_W.md` says W is independent of R-V and can be released on its own. With W in the same manifest that is **false** (see P0); treat that sentence as superseded by this note until the fix lands.
