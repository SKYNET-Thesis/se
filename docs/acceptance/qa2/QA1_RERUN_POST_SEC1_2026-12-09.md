# QA-1 Rerun after PR-SEC-1 (2026-12-09)

Baselines: backend/web `57efcdc` (`fix/sec1-device-robot-binding`, worktree `se-qa2`, branch `qa/qa1-rerun`); Desktop `8a22c63` + version commit `301d62e` (0.3.5), packaged `linux-unpacked` in `vista-lab-station-sec1/dist/sec1-0.3.5` (window title `VISTA Lab Station 0.3.5 (301d62e)`, `dirty:false`). The Owner's main worktrees were not touched.
REAL: Web (Vite), Education API, PostgreSQL 17, MuJoCo 3.17.0 student runs, packaged Desktop, Edge `robot_execution`. SUBSTITUTED: follower (fake, `physical=false`), auth server (local JWKS stub). Not touched: Owner Supabase, Edge Agent, Desktop 0.3.3, Station config/identity, serial ports, SO-101.
Raw output of every row below is in `evidence/`; harness in `harness/`.

| Area | Result |
|---|---|
| Student Blockly (real drag-and-drop) / Python -> MuJoCo -> PASS -> Submit; two separate submissions; Instructor Approval UI; P2-1 | 4/4 PASS (`pw-closure.log`); submissions' `sourceSha256` = sha256(source); engine mujoco, verdict PASS |
| F-A on packaged app (10 cases) | 10/10 as expected: A/A/A ALLOW (COMPLETED); Device A + Operator B + Station B, A/A/B, A/B/A, missing identity, revoked, unbound, other robot, other school, unpinned: DENY (`desk_fa.out`) |
| F-B real API/DB | A sees/claims own robot; B / unbound / other-school see nothing and get 404 on claim and heartbeat; suspended/revoked -> 401; second device 404; heartbeat of a claimant re-bound to another robot -> `stop:true` (fixture) |
| F-D packaged app | 10 stop channels allowed with no session, Operator-only, and after revocation; 10 start/arm channels denied each time (`desk_stop.out`) |
| Desktop run: Blockly and Python | COMPLETED (5 and 4 steps), right student, device, robot, classroom, plan; Student Web shows "practice run (no real robot)", no secrets (`pw-student-result.log`) |
| STOP | Desktop STOP -> STOPPED; Web STOP -> STOPPED; Operator revoked mid-run: run continues to COMPLETED, STOP available |
| Lifecycle | session ended before claim -> claim 409; session ended while claimed -> heartbeat `stop:true`; device FAILED result stays FAILED; wrong-device result 404; physical=true on a fake approval 403; expired approval TIMED_OUT; tampered hash not startable; DEVICE_LOST after 180 s -> FAILED, late COMPLETED does not change it |
| API outage | guarded calls fail closed in <10 ms, program:stop works; Desktop STOPPED result is not delivered while the API is down |
| Regression | backend 45 suites / 436 tests PASS; Desktop 27/27 + 198/198; Edge `test_robot_execution` 7/7 |

NOT done: expired Operator token and Student/Demo sessions on the packaged app (covered by the 7-scenario IPC handler tests only); no Physical E2E (not claimed).

Findings: see the report to the Owner (P2: heartbeat of a non-claimant is 404 not `stop:true`; approved execution stays APPROVED after its Lab Session ends; one unexplained transient `edge_identity_unverifiable`; `reconcile` reads the pin from `so101-pair.json` only, a first-run station with only `so101-devices.json` can log an Operator in but program:* is denied).
