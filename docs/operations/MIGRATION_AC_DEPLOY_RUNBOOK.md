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

## 3. Compatibility between API and schema (rehearsed 2026-12-13, disposable PostgreSQL 17)
Schema built from `c0c820b` (the commit Production runs: its schema gate passed on that deploy), AC applied with this branch's release tool. Robot-execution specs of each tree:

| Case | Deploy gate (`compat`) | Specs | Meaning |
|---|---|---|---|
| A. Production API, old schema | compatible | 40/40 | today |
| B. Production API, AC schema | **REFUSED** (`unmanifested current-stream versions: 20261213_ac…`) | 38/40 | the running container keeps working; it can no longer be *deployed again* |
| C. This branch, AC schema | compatible | 42/42 | target |
| Gate before AC, this branch | REFUSED (`migrations not applied`) | — | so AC comes before the deploy |

**The two failures in case B** (`robot-execution.db.spec` "submit → approval → claim", `robot-execution-classroom.db.spec` "five students, one robot") both assert that a *second approval* for a busy robot is refused `ROBOT_BUSY`. That refusal came from the dropped index. Probed with the Production service code on the AC schema (`docs/acceptance/final-teacher-feedback/evidence-compat/old-api-on-ac.probe.ts.txt`, 2/2 pass):
- a second claim while one program runs fails with a unique violation (HTTP 500); the row stays `APPROVED`, unassigned, unchanged; it is claimable once the first one ends;
- two devices claiming two approvals of one robot at the same moment, 10 rounds: exactly one wins, never more than one `CLAIMED`/`RUNNING` row;
- **also:** the old API has no `ALREADY_APPROVED` check, so it can approve the *same submission twice*. Each copy still needs its own Operator START. Post-check query 3 finds them; revoke the surplus.

No data or execution state is damaged. Window rule: do not approve or start robot programs between step 5 and the finished deploy.
## 4. Release order (every step needs the Owner's confirmation)
1. **Preflight:** run `docs/operations/sql/ac_preflight_readonly.sql` (read-only). No open robot program; `…_one_open_per_robot` present. Note the per-state row counts. Tell Instructors not to approve robot runs until step 7.
2. **Merge se#362** into `main`. Note the merge commit SHA.
3. CI on `main` runs; the automatic deploy stops at the **schema gate** (`migrations not applied: 20261213_ac_…`). The running API/Web are untouched.
4. Actions → **Production Database Release**: scope `AC`, `backup_mode=logical`, `expected_main_sha` = SHA of step 2. The preflight plan must list only AC, else stop.
   - **Backup verification** (job `backup`, before any approval): `pg_dump` of `public`, restore test on a disposable PostgreSQL 17, SSE-KMS upload with checksum read-back. Check the job prints `restoreTestPassed: True`.
5. Approve `production-database-apply` (single transaction: a failed apply changes nothing). The `ac` verifier must pass; then run `ac_postcheck_readonly.sql`.
6. `resume-deployment` dispatches **Education CI (deploy)**; approve `aws-demo`. API, then Web.
7. Run `ac_postcheck_readonly.sql` again (queries 2 and 3 return no rows).
8. **Smoke (no robot motion):** health endpoint; Instructor opens a submitted Python program, approves two programs for one robot in a Lab Session (both accepted); Desktop lists both; revoke both; Simulation Edge still online and a Run & Evaluate completes.

## 5. Rollback and recovery (reverting code alone is NOT enough)
- **The deploy workflow's `rollback` action is refused** in Production: `rollback-guard` blocks any older image once migration S is applied. Recovery is forward.
- **Feature switch (fastest containment):** `ROBOT_EXECUTION_ENABLED` not `true` on the API makes every robot-execution endpoint answer 503; the rest of the LMS is unaffected. Owner-only configuration change.
- **Forward fix (preferred):** fix on `main`, normal CI and deploy. The schema stays.
- **Reverting the application code:** keep the database files: `git revert -m 1 <merge>` then `git checkout <merge> -- database scripts`. Rehearsed: that tree passes the gate. It behaves like case B, so CI's robot specs fail until the assertions in those two specs that expect `ROBOT_BUSY` on a second approval are updated. A plain `git revert` is refused by the gate. CI of such a revert has not been run.
- **Old indexes back:** `ac_robot_execution_queue_rollback_rehearsal_only.sql` (refuses while a robot has several open rows). It does **not** remove AC from the migration ledger, and the gate does not look at indexes: the new build would still be accepted and the old one still refused. Emergency only.
- **Restore from the backup:** last resort; loses everything written after the dump. There is no scripted or rehearsed restore into Production: it is a manual, separately approved break-glass operation (`production-db-logical-backup.md`).
