# VISTA — Physical Acceptance Report (2026-12-13)

**No physical test was run. TC-PHY-01, TC-PHY-02 and TC-PHY-03 are all BLOCKED.** No motor was commanded, no serial port was opened, the running Simulation Edge and the `vista-edge-agent` service were not touched.
Software tests, the fake follower, MuJoCo and recorded telemetry are **not** physical acceptance.

## Environment facts read today (read-only)
| Item | Value | Source |
|---|---|---|
| SO-101 Leader serial | `5B8E116773` | `so101-pair.json`, `pairId vista-so101-5B8E116773-5B79016810` |
| SO-101 Follower serial | `5B79016810` | same |
| Devices connected now | **None**: `lsusb` shows only a keyboard, mouse, Bluetooth and webcam; no `/dev/serial/by-id`, no `/dev/ttyACM*` | `so101_identify_readonly.sh` log `so101_logs/20261213T104312_teacher-completion.log` (opens no port, sends no byte) |
| Serial group, interfering services | user in `dialout`, `plugdev`; ModemManager and brltty inactive | same log |
| Desktop installed | VISTA Lab Station **0.3.9** (`dpkg`); built from `5249e97`, clean tree, Edge source `5b6348b` | `build-info.json`, handoff |
| Edge client on the station | `release-5415cb2` (emits telemetry); a Simulation Edge (`vista_edge.agent run`, Owner's) is running | process list |
| Edge on `main` | now emits the same telemetry (this branch, `5c424c1`) | commit |
| Production API | `fc6a05d` per the 12-12 handoff; **not queried today** | handoff §4 |
| Historical baseline | Physical COMPLETED on 2026-12-05 with Desktop 0.2.1 and release `5415cb2`. Preserved. Newer Desktop builds are not assumed to be physically verified | master plan, memory notes |

## Test cases
| ID | What must be shown | Software status | Physical status | Required evidence (none yet) |
|---|---|---|---|---|
| TC-PHY-01 | Approved immutable ProgramVersion → correct Follower → readiness → execute → physical movement → correct execution ID → Desktop COMPLETED → return to calibrated rest pose → logs persisted | Fake follower COMPLETED through Desktop 0.3.9 and API (12-12 handoff, and `fake-follower-chain` 1/1 today) | **BLOCKED** | Continuous video of the SO-101; video of the Operator workflow; Desktop COMPLETED screenshot; execution ID; Edge log; recorded final status (Web and DB) |
| TC-PHY-02 | STOP while moving: robot stops, Desktop STOPPED, event recorded, no silent continuation, recoverable | STOPPED from Desktop and from Web on the fake follower; STOP kept available when API is lost (handoff §3) | **BLOCKED** | Video of the arm stopping; Desktop STOPPED screenshot; log |
| TC-PHY-03 | Desktop Digital Twin moves from measured physical telemetry; simulated and measured are distinct; frozen after STOP/FAILED | Desktop renders `measured` vs `commanded` with a source label and a frozen state; Edge emitter now on `main`; 143 Edge tests pass | **BLOCKED**, do not mark VERIFIED | Continuous video showing the real arm and the Desktop twin together; telemetry log lines |

## What was verified in software today
- Edge unit tests on `main` + telemetry: 143 run, 0 failed, 10 skipped (need hardware).
- Chain on a disposable stack with a MuJoCo 3.17.0 Edge: Student Blockly drag-and-drop → Run & Evaluate → submit; Student Python run → submit; Instructor approval; Operator-side Edge command on the fake follower; result visible to the Student (`web-closure` 4/4, `fake-follower-chain` 1/1).
- Telemetry port keeps the safety path untouched: the hook is opt-in (`VISTA_EXECUTION_TELEMETRY=1`, set by Desktop), reads the values the guard already holds (`follower.measured/expected`), opens no second serial port and swallows its own errors.

## Remaining limitations
- Station files and Production were not read beyond file names; `robot.control` on Production and the binding of Edge device `2dada88f…` to robot `a3ae8946…` remain NOT VERIFIED (handoff §7). The one-time identity step (`provision-physical-identity.cjs`) has not been run.
- The outbox retry for a RUNNING execution after the API recovers is unconfirmed (handoff §7).

## Authorization gate
Everything that moves the robot is on the Owner's side. The executable procedure is in `VISTA_DEMONSTRATION_CHECKLIST.md`; do not start section C until the Owner is at the robot with the power switch in reach.
