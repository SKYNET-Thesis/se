# Migration AC — review and deploy runbook (PROPOSED, NOT APPROVED, NOT APPLIED to Production)

Owner decisions recorded 2026-12-13: (1) a Physical Execution Approval lives until its Lab Session ends (no 600 s window); (2) one robot may have several approved programs waiting, but runs one at a time.

## 1. What AC changes
`database/migrations/20261213_ac_robot_execution_queue.sql` — indexes only, no row touched, idempotent:
- creates `ux_python_robot_executions_one_active_per_robot` (one `CLAIMED`/`RUNNING` row per robot — the physical exclusivity),
- creates `ix_python_robot_executions_queue` (queue paging, `APPROVED` rows),
- drops `ux_python_robot_executions_one_open_per_robot` (it allowed only one `APPROVED` row per robot). The new unique index exists before the old one is dropped.
Catalog counts are unchanged (tables/functions/etc.); the schema fingerprint changes (dev expectation regenerated). Registered as scope `AC` in `release-scopes.json` with verifier `scripts/verify_production_release_ac.py`.

## 2. Safety review (what the software guarantees, all tested on PostgreSQL)
| Rule | Where | Test |
|---|---|---|
| One program per robot at a time | unique index (`CLAIMED`,`RUNNING`) + claim maps the violation to `ROBOT_BUSY`; program stays queued | `robot-execution.queue.db.spec`, `robot-execution-classroom.db.spec` |
| No lost / duplicated program when paging, claiming, retrying | keyset cursor `(created_at,id)`; claim retry by the same device is idempotent; second device refused | `queue.db.spec` |
| Approval is bound to one submission and its plan hash | submission program is immutable (trigger); `plan_sha256` stored at approval is re-checked at claim → `SUBMISSION_CHANGED` (row cancelled) | `queue.db.spec` (tampered hash) |
| Revoked / ended session / removed student cannot run | `NOT_CLAIMABLE`, `LAB_SESSION_REQUIRED`, `STUDENT_NOT_ACTIVE` | `queue.db.spec` |
| Stop / Completed / Failed reach the Web LMS once | heartbeat `stop:true`; first final state stands, late duplicates ignored; student sees it via `forSubmission`/`mine` | `queue.db.spec`, `robot-execution.db.spec` |
| Duplicate approval of the same submission | `ALREADY_APPROVED` | `robot-execution.db.spec` |

Not stored (so not claimable as audit evidence): a separate copy of `source_sha256`/`program_version_id` on the execution row — they are read from the immutable submission at display time. Adding columns would make AC more than an index change; not done.

## 3. Compatibility between API and schema (rehearsed 2026-12-13 on a disposable PostgreSQL 17)
Schema built from `origin/main` (c0c820b, the commit Production runs: its schema gate passed on that deploy), then this branch's release tool:

| Check | Result |
|---|---|
| `production_db_release.py compat` with this build, before AC | REFUSED: `migrations not applied to the database: 20261213_ac_robot_execution_queue` |
| `plan --scope AC` | exactly one pending migration, the AC one |
| `apply --scope AC` | applied; post-flight 50 passed, 0 failed |
| `compat` after AC | `compatible` |
| Indexes after | `..._one_active_per_robot`, `..._queue` present; `..._one_open_per_robot` gone |
| OLD API (`origin/main` robot-execution DB specs) on the NEW schema | 38/40 pass. The 2 failures are the intended change: the old code relied on the dropped index to refuse a second approval for one robot, so it now accepts it. Nothing can run twice (new unique index on CLAIMED/RUNNING). |
| Rollback SQL with several open rows | refuses (as designed) |

**Correction to the earlier version of this runbook:** the API/Web cannot be deployed before AC. The Production deploy job has a read-only **schema gate** that refuses a build whose manifest has unapplied migrations, and leaves the running API untouched. The order is therefore AC first, then deploy. Between the two, the OLD API serves the NEW schema: keep that window short and do not approve or claim robot programs in it (an old claim colliding with a running program returns HTTP 500; nothing runs twice). The old 600 s start window applies to rows the old API writes.

## 4. Release order (every step needs the Owner's confirmation)
1. Check no robot program is APPROVED/CLAIMED/RUNNING in Production (or accept that old rows keep their 600 s window); tell Instructors not to approve until step 6.
2. **Merge se#362** into `main` (Owner). Note the merge commit SHA.
3. CI on `main` runs; auto-deploy dispatches and the **schema gate fails on purpose** (`migrations not applied: 20261213_ac_...`). The running API/Web are untouched.
4. GitHub → Actions → **Production Database Release** → Run workflow: scope `AC`, `backup_mode` `logical` (dump, restore test, encrypted upload; use `managed` only if the project has managed backups), `expected_main_sha` = the SHA of step 2.
   - Pre-check (preflight job): plan lists only the AC migration. If it lists anything else, STOP.
   - Backup job must pass (restore test included) before the apply job asks for approval.
5. Approve `production-database-apply`. Post-check: the `ac` verifier passes (new indexes present, old absent, row and state counts unchanged, ledger gained only AC).
6. The workflow's `resume-deployment` job dispatches **Education CI (deploy)**; approve the `aws-demo` environment. Schema gate now passes; API then Web deploy.
7. Smoke (no robot motion): health endpoint; sign in as Instructor, open a submitted Python program, approve two for one robot in a Lab Session; the Desktop Operator list shows both; revoke both.

## 5. Rollback
`docs/operations/sql/ac_robot_execution_queue_rollback_rehearsal_only.sql` (refuses to run while any robot has more than one open execution). Rehearsed on a disposable local PostgreSQL 17 (rollback then re-apply: both succeed, final indexes as expected). Not run on Production. Otherwise restore from the verified backup.
