# QA-1 — Web → Desktop Operator → Fake Follower (2026-12-09)

Baseline: Web `7279db3` (branch `qa/web-acceptance-closure`, contains W1–W8, ACC1, COURSE-T1, Web Closure); Desktop `d848559` 0.3.4 (contains D4 `ccc8cd5`), packaged build `dist/dsk1-0.3.4/linux-unpacked` (the artifact, not the source tree).
Isolated stack (all loopback, disposable): PostgreSQL 17 (docker `qa1-pg`, :55631), RustFS (:59631), Education API (:3101), local JWKS auth stub (:54323), Vite web (:4273), Edge simulation agent (MuJoCo 3.17.0, bubblewrap sandbox), Desktop in temporary `--user-data-dir` + `HOME`.

REAL: Web, Education API (real guard), PostgreSQL, MuJoCo (student runs), Desktop 0.3.4 packaged app, Edge `robot_execution`. SUBSTITUTED: the physical follower (fake follower, `physical=false`), the auth server (local JWKS stub with password grant, NOT GoTrue — ACC1 on real GoTrue is covered by the Web Closure run).
NOT touched: Owner's Supabase (:54321/:54322), Edge Agent PID 2730, installed Desktop 0.3.3, Station config, serial ports, SO-101.

## Evidence (all re-runnable from `harness/`)
| Area | Result |
|---|---|
| Student Blockly (real mouse drag) → Run & Evaluate on MuJoCo → Submit | PASS (web-closure spec test 1) |
| Student Python Lab → MuJoCo → Submit | PASS (test 2) |
| Instructor Approval in the UI, eligibility, no double approval, Student has no Approve | PASS (test 3, after enabling `ROBOT_EXECUTION_ENABLED`, physical flag unset); P2-1 PASS |
| Submission immutable (source sha256 = stored sha) | PASS |
| Desktop 0.3.4 build identity (title `VISTA Lab Station 0.3.4 (d848559)`, `dirty:false`) | PASS |
| No Operator session → 27 hardware/config channels denied (`operator_required`) | PASS |
| Operator login: Student, Instructor without `robot.control`, wrong school, bad password denied; School Admin with `robot.control` allowed | PASS |
| Approved Programs from the real backend; UI (Start Execution → native confirm "Chạy trên FOLLOWER GIẢ?" → COMPLETED, badge FOLLOWER GIẢ) | PASS |
| Server states during run: APPROVED → RUNNING (device set) → COMPLETED, `physical=false`, `engine=fake-follower` | PASS |
| Student result (API + UI): COMPLETED, "practice run (no real robot)", no serial / plan / device id | PASS (`qa1-student-result.spec.ts`) |
| STOP from Desktop; STOP from Web instructor; duplicate start refused; second device cannot take a RUNNING execution | PASS |
| Tampered plan hash → listed `valid:false`, start refused | PASS |
| Expired approval → not listed, server `TIMED_OUT/NOT_STARTED_IN_TIME` | PASS |
| Robot busy → 409 `ROBOT_BUSY`; Student approve 404; other-class Instructor 404; other-school admin 404; `physical:true` with flag off 403; device queue with Student/Instructor/garbage/no token 401 | PASS |
| Device revoked → list fails closed (`program_list_failed`), start refused | PASS |
| Binding: none (permissive), correct (runs), wrong robot (`otherResource`, `resource_not_bound`), pin changed to another school (original Operator denied) | PASS |
| Operator revoked mid-run: guarded calls denied at once; run continues; Stop still works | OBSERVED (see F-C) |
| API down mid-run: guarded call fails closed immediately (`verification_unavailable`); local Stop works | OBSERVED (see F-E) |
| Desktop regression `NODE_ENV=test npm test` | 27/27 + 187/187 PASS |
| Backend `robot-execution*` specs incl. PostgreSQL (`RUN_POSTGRES_INTEGRATION=1`) | 6 suites, 38/38 PASS |
| Edge `test_robot_execution.py` | 7/7 PASS |

## Findings
- **F-A (P1, security/config)** Desktop does not check that the Edge identity's school equals the pinned `operatorOrganizationId`. With identity of school A and pin B, an Operator of B listed and started school A's approved program (started, then stopped at once). Not a Student bypass; needs a mis-paired station. Not fixed.
- **F-B (P1)** The backend scopes `pending`/`claim` by school only. A second device of the school (the simulation agent) claimed and completed an approval for a robot it is not bound to. PR-B3 precondition is still open. With `physical=true` the plan would still need that device's commissioning, but the server does not prevent it.
- **F-C (P1, owner decision)** Operator revocation does not stop an approved program that is already running (only Stop, which is ungated, or Web STOP, ends it).
- **F-D (P1, correction to PR-DSK-1 report item 11)** `teleop:*` stop/disable/disconnect, `edge:disconnect` and `calibration-stop` need a *local session* (Student/mock), not Operator. With only an Operator signed in they return "Sign in before using the local Edge Runtime". Open stops that work for an Operator: `safetyEmergencyStop`, `lelab:stop/disarm`, `program:stop`, `physicalCommissioningDisarm`. Hiding Student mode (DSK-2) would remove access to the first group.
- **F-E (P2)** API down mid-run: the server row stays RUNNING and the result is not re-sent after recovery (process already exited); the DEVICE_LOST sweep (180 s) closes it (exercised by back-dating a RUNNING row).
- **F-F (P2)** Lab Session ended before claim: list still shows the program valid; claim is 409 and the Edge process exits with a Python traceback shown as `PROCESS_EXIT_1`.
- **F-G (P2)** No telemetry in the Desktop run view with this Edge source (runtime `5415cb2` not tested). Physical preflight, commissioning, torque, real motion: NOT RUN by design.
- **F-H (P2)** Real Student login and a Demo session in the packaged app were not exercised (no Student code in the fixture; the app has no Demo mode without `VISTA_MOCK`). Student/Demo denial is proven at IPC level by `ipc-authorization.test.cjs` (DSK-1) plus the no-session matrix above. Instructor Grade/Release was not re-run here (Final Web QA stage 1).
- Environment: the Owner's venv has MuJoCo 4.1.0 while `web-closure.spec.ts` pins `^3.`; a private venv with MuJoCo 3.17.0 was used. The assertion was not changed. Jest DB specs leave their own fixture rows (one `physical=true` row with engine `so101-follower` comes from a spec fixture, not from the Desktop) in the disposable database.
