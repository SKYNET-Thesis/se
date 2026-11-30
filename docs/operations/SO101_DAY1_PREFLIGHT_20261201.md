# One SO-101 leader/follower pair — day-1 preflight (2026-12-01)

Scope: ONE pair, owner present, a second person at the E-stop. No dual-arm, no VLA. Full procedure stays in `PHYSICAL_COMMISSIONING_RUNBOOK_20261127.md`; this page is the ordered go/no-go list and the open facts. Nothing here was executed against hardware, AWS or MQTT by the assistant. **Legend:** [OWNER] = owner action/approval, [CODEX] = Desktop repo, [CHECK] = read-only verification.

## A. Evidence that is already green (software, no hardware)
| Item | Result (develop after #299/#298, 2026-11-30) |
|---|---|
| Twin + real MuJoCo SO-101 model (menagerie `robotstudio_so101`), fake-follower bridge | pytest 73/73 with `--extra simulation` and `VISTA_TWIN_TEST_MODEL` |
| Run lifecycle, recording, allocation, attempts, instructor review/rubric (real PostgreSQL) | Jest DB 65/65 |
| Web | tsc clean (after #300), Vitest green |
| Not proven | Desktop runtime against the live contract, any physical motion, Production IoT behaviour |

## B. Open facts to settle before power-on (they contradict each other in the docs)
1. **Entitlement** [OWNER]: `VISTA-WF01-DEMO-ROBOT-01` entitlement for VISTA Academy ended 27/11 (observed 30/11). System Admin → `/admin/robots` → grant a new entitlement to the test organisation; School Admin → allocate the robot to the test classroom. Until then no student/instructor sees a valid robot.
2. **Device certificate** [CHECK]: `IOT_READINESS_20261128.md` (27/11) records cert `17bac724…` ACTIVE and attached to Thing `vista-demo-f1c066c4-…`; files only on the Edge machine under `~/vista-edge-certs/` (dir 0700, key 0600). `DESKTOP_TWIN_AI_HANDOFF_20261124.md` (24/11) says none existed. Verify on the Edge machine that the three files exist and that the Thing/robot id matches the robot you will use.
3. **MQTT** [CHECK]/[OWNER]: IoT readiness says Production `VISTA_IOT_ENABLED=true`; the 30/11 handoff says `false`. Read the live value; changing it is a separate owner approval.
4. **Desktop build** [CODEX]: published 0.1.0 vs candidate 0.1.1 (AppImage/DEB RC, no public URL). Decide which build runs tomorrow; Deep Link stays OFF.
5. **Identity handover** [OWNER]: only ONE client may use the Thing id. Stop R1/CHECKIK first; confirm the Shadow goes stale (>15 s) before starting the Desktop runtime (IOT_READINESS §4).

## C. Ordered checklist (stop at the first failure)
| # | Step | Pass criterion |
|---|---|---|
| 1 | Power OFF; inspect cables, leader and follower mounted and clamped, E-stop within reach, second person present [OWNER] | visual |
| 2 | USB/serial discovery (`ls /dev/serial/by-id`, `lerobot-find-port` or equivalent), two distinct ports, user in `dialout` | two stable ids; leader≠follower recorded on the evidence sheet |
| 3 | Software env: LeRobot + MuJoCo import OK; `uv run --extra simulation` Twin tests 73/73 on the Edge machine | green |
| 4 | Start with `hardwareEnabled=false` (adapter fake/disabled); Shadow fresh, `MOCK_RUNTIME` | Shadow age <15 s |
| 5 | Calibration of follower, then leader (torque OFF, hand-moved through range); save files; do not reuse another unit's file | calibration files per arm, joint ranges plausible |
| 6 | Enable torque on the follower ONLY at low speed/limits, one joint at a time, E-stop tested first | each joint moves and stops on command |
| 7 | Leader→follower teleoperation, slow, no workspace contact | smooth tracking, no oscillation |
| 8 | Twin synchronisation: Twin pose follows the follower; stale/disconnect shows as unavailable | pose delta visible and bounded |
| 9 | Record a short trajectory, replay at reduced speed with the arm clear | replay matches within tolerance |
| 10 | Web path: Student → Assigned Lab → Desktop (manual launch) → run → telemetry on the correct experiment/runtime id → evidence stored | run history has start→ack→finish; evidence object present |
| 11 | Safe shutdown: Stop Execution, then E-stop test, then disconnect network (runtime must stop/hold safe), power-off sequence | no motion after stop |
| 12 | Instructor review of that evidence (rubric draft → release → student result → Gradebook) | released grade visible to the student |

## D. Stop conditions
Unexpected motion, any joint limit hit, thermal/current fault, lost Shadow while torque is on, mismatch of robot/runtime ids, or the E-stop person calls stop → torque off, power off, record in the evidence sheet; do not retry the same step before the cause is written down.

## E. Not part of tomorrow
Dual-arm, VLA, enabling Deep Link, publishing installers, any Terraform/IAM change.
