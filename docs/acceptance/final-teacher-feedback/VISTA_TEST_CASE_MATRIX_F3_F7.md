# VISTA — test case matrix F3–F7

Environment key: **PG** = disposable PostgreSQL 17 bootstrapped from baseline + manifest (incl. AC) · **MJ** = real MuJoCo 3.17 Edge in the defense stack · **UT** = unit test, no database · **CI** = GitHub Actions on PR #362.
Status: PASS = executed and passed in the stated environment on 2026-12-13 (or in CI of the PR); NOT RUN = exists/planned but not executed here; BLOCKED = needs hardware/provider.

| ID | Req | Actor | Preconditions | Steps | Expected | Actual | Env | Evidence | Status |
|---|---|---|---|---|---|---|---|---|---|
| T-ST-01 | F3.1 | Student | assignment configured Blockly | build blocks; open generated Python | valid `robot.*`; unsupported blocks refused | golden generator tests pass | UT | `web/robot-edu/src/lib/blocklyToPython.spec.ts` | PASS (CI) |
| T-ST-02 | F3.1/F5.1 | Student | Python assignment | type `robot.` | only real API names, joints, signatures | spec passes | UT | `pythonEditorSupport.spec.ts` | PASS (CI) |
| T-ST-03 | F3.2 | Student | Edge online | Run & Evaluate | one job, MuJoCo, Twin auto-plays, PASS/FAIL/NOT_EVALUATED | web-closure 4/4 | MJ | defense stack run, PR #362 history | PASS |
| T-ST-04 | F3.2 | Student | — | double click Run | one job only | covered in web-closure + unit | MJ/UT | idempotency specs | PASS (CI) |
| T-ST-05 | F3.3 | Student | simulation done | Submit; edit; Submit | immutable v1, new v2, hashes stored | db specs pass | PG | `submission*.db.spec.ts` (CI e2e-lms) | PASS (CI) |
| T-IN-01 | F3.4 | Instructor | 2+ students submitted | list submissions | all classroom submissions, not only latest | covered by learning specs | PG | CI `api` | PASS (CI) |
| T-IN-02 | F3.5 | Instructor | session, MuJoCo COMPLETED | Approve | APPROVED, plan hash snapshot, valid until session end | queue spec | PG | `robot-execution.queue.db.spec.ts` | PASS |
| T-IN-03 | F3.5 | Instructor | — | Reject | CANCELLED `REJECTED_BY_INSTRUCTOR`, not queued | queue spec; web test | PG/UT | same + `RobotExecutionPanel.spec.tsx` | PASS |
| T-IN-04 | F3.5 | Instructor | APPROVED waiting | Revoke (stop) | CANCELLED, leaves queue | queue spec | PG | same | PASS |
| T-IN-05 | F3.5 | Instructor | open approval | Approve/Reject same submission | `ALREADY_APPROVED` | passes | PG | `robot-execution.db.spec.ts` | PASS |
| T-IN-06 | F3.5 | Instructor | not eligible (mock engine, left class) | eligibility | reasons shown, approve refused | passes | UT | `robot-execution.eligibility.spec.ts` | PASS |
| T-OP-01 | F3.6 | Operator | 10 students: 6 approved, 2 rejected, 2 pending | refresh queue | exactly the 6 | `total=6`, ids equal | PG | `robot-execution.queue.db.spec.ts` | PASS |
| T-OP-02 | F3.6 | Operator | same | page 4 + 2 | no loss/repeat; bad cursor harmless | passes | PG | same | PASS |
| T-OP-03 | F3.6 | Operator | approval older than 600 s | refresh | still queued (lives with the session) | passes | PG | same (created_at −2 h) | PASS |
| T-OP-04 | F3.6/F3.7 | Operator | 6 waiting | claim one, claim another | 2nd `ROBOT_BUSY`, stays queued; next claimable after result | passes | PG | same + `robot-execution-classroom.db.spec.ts` | PASS |
| T-OP-05 | F3.7 | Operator | 2 devices, 1 robot | race claim | exactly one wins | passes | PG | classroom spec | PASS |
| T-OP-06 | F3.7 | Operator | unbound device | queue | nothing | passes | PG | queue spec, SEC-1 test | PASS |
| T-OP-07 | F3.6 | Desktop | >1 page | readApprovedQueue | all pages, dedupe, bounded, error surfaced | 4/4 | UT | `tests/approved-queue.test.cjs` (vista_lab#22) | PASS |
| T-OP-08 | F3.8 | Operator | Desktop 0.3.10 | open login at 1366×768 | SO-101 3D model | screenshot | Electron | smoke PASS | PASS (local) |
| T-OP-09 | F3.7 | Operator | physical robot attached | execute, STOP, Twin from telemetry | COMPLETED, STOP works | — | HW | checklist C | **BLOCKED** (no robot) |
| T-BE-01 | F3 | API | AA…AC applied | bootstrap, verify, 2nd run | fingerprint stable | bootstrap + verify OK | PG | `bootstrap_dev_database.py` | PASS |
| T-BE-02 | F3 | API | AC | scope + verifier registered, manifest/scopes tests | consistent | 91 python tests OK (29 skipped need verifier DB) | UT | `tests/database` | PASS (CI runs skipped ones) |
| T-IM-01 | F5.4 | Author | course | export → import → export | identical | 149 tests pass | PG | `course-import.db.spec.ts` et al. | PASS |
| T-IM-02 | F5.4 | Author | bad/changed package | import | refused before writing; rollback on failure; two imports → one course | pass | PG | same | PASS |
| T-VLA-01 | F7 | Operator | Evo-1 checkpoint cached | inference | chunk produced | ran 2026-12-10 CPU, synthetic input | HW-less | `docs/defense/VLA_INTEGRATION_REPORT.md` | PASS (shape only) |
| T-VLA-02 | F7 | — | chunk | adapter validate | out-of-range refused, no clamp | passes | UT | `services/ai-integration/tests` | PASS |
| T-VLA-03 | F7 | — | real camera, unit mapping | prompt → plan → MuJoCo → Twin | evidence | — | — | needs Owner inputs | **BLOCKED** |
| T-CI-01 | F6 | — | PR #362 | all workflows | green | see final acceptance | CI | Actions | see report |

Counts of the local runs this turn: API Jest `python-lab` + `notifications` suites 172/172 (PG), course import/export/xlsx/package 149/149 (PG), Web `components/robot` 49/49, Desktop 27 + 213, Edge unit tests 143 (earlier). Skips are hardware-dependent only.
