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

## 3. Compatibility between API and schema (code reading + local PG; NOT tested against a deployed old image)
- New API on OLD schema: approving a second program for a robot returns `ROBOT_BUSY` (the error is still mapped). Safe, queue holds one program.
- OLD API on NEW schema: a second approval is accepted; an old claim colliding with a running program raises an unmapped unique violation (HTTP 500, nothing runs twice). Hence deploy the new API **before** applying AC. The old API's 600 s start window remains in old rows only.
- No rollback guard is required for the API image: the new API runs on both schemas.

## 4. Proposed procedure (every step needs the Owner's separate confirmation)
1. Merge se#362 (Owner). 2. Deploy API/Web through the normal workflow. 3. Verified Production backup. 4. Run workflow *Production database release*, scope `AC`, plan first (reviewer approval gate), then apply. 5. The verifier `ac` must pass (post-flight: new unique index and queue index present, old index absent, AA lookup indexes untouched, execution state counts and table row counts unchanged, ledger gained only AC). 6. Smoke: approve two submissions for a test robot in a Lab Session, Operator sees both, claim one, second claim returns `ROBOT_BUSY`.
Desktop 0.3.10 reads the paged queue; older Desktop versions read only the first page (50) — acceptable, they are not removed from the API.

## 5. Rollback
`docs/operations/sql/ac_robot_execution_queue_rollback_rehearsal_only.sql` (refuses to run while any robot has more than one open execution). Rehearsed on a disposable local PostgreSQL 17 (rollback then re-apply: both succeed, final indexes as expected). Not run on Production. Otherwise restore from the verified backup.
