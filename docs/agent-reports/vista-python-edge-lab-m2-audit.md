# M2 audit — Student Python Lab / Edge / SO-101 Follower (2026-12-03)

Base: `origin/develop` 47eed87, branch `feat/student-python-edge-lab` (worktree `se-student-python-edge`). Read-only audit of source; nothing here is Production-accepted.

| Component | Implemented | Source evidence | Reusable | Missing |
|---|---|---|---|---|
| Python editor | **No.** Programs are Blockly → `RobotProgram` JSON (`schema: vista.robot-program`, ops arm_select/move_to/move_joint/move_home/gripper/wait/repeat/if/move_both/sync) | `web/robot-edu/src/types/robotProgram.ts`, `pages/Studio.tsx`, `utils/robotProgram/generator.ts`; no Python/Monaco/CodeMirror/Pyodide dependency in `web/robot-edu/package.json` | Studio shell, submit flow, simulation panel | Python editor, starter code, console, diagnostics |
| Code submission | Yes, for `RobotProgram` (`learning_submissions`, attempts, immutable `program_version`) | `learning/programming.service.ts`, `programming.controller.ts`, `robot-program-limits.ts` (1000 steps / 1 MiB) | Attempt/submission/org scoping, bounds | Python source artifact; language field |
| Execution job | Partly: Lab Session + Control Session + Physical Experiment + IoT command intent | `learning/physical-execution.service.ts` (eligibility, prepare, start, status, stop), `lab-session.service.ts`, `iot-command.service.ts`, `iot-publish-recovery.*` | Whole state machine incl. symbolic-PASS gate, entitlement, one-robot-per-classroom, safety confirmation | Job type for "Python → plan"; sandbox stage |
| Edge device | Provisioning/auth for devices exist; Edge agent in repo is a legacy OmniArm Raspberry Pi stub | `modules/devices/*` (device-provisioning, device-auth.guard, device-crypto), `edge/raspberry-pi-agent/src/main.py` | Device identity + provisioning | Ubuntu Edge Agent loop (pull/poll jobs, heartbeat) |
| Job transport | AWS IoT MQTT publisher + SQS feedback; **Production MQTT recorded OFF** | `iot-command.service.ts`, `iot-feedback.*`, `services/robot-runtime/src/iot.py`, `docs/ai/CURRENT_STATUS.md` | Command/feedback contract, signed attestations | Local/outbound-HTTPS transport usable without Production IoT |
| Sandbox | **None** for student code | no `child_process`/exec in learning/; R1 only validates canonical steps | — | Whole sandbox |
| SO-101 driver | Hardware **disabled by default**; fake-follower and MuJoCo sim adapters only; adapter handles ports/detection/calibration | `robot-runtime/README.md`, `runtime.py` (`hardware_not_commissioned`), `robot-hardware-adapter/app.py` | Fake follower, MuJoCo proof, ports/ownership modules | Real follower motion driver (commissioning values) — Desktop LeLab is teleop only |
| Robot safety gate | Yes at API/runtime: symbolic PASS, entitlement, lab session, safety confirm, runtime stop latch; R1 accepts only arm.select/home/gripper.open/close/wait | `physical-execution.service.ts` L679-687, `runtime.py` | All | Joint-limit/velocity layer for SO-101 joints; operator approval bound to job |
| Telemetry | Digital-twin telemetry bridge + physical-owner push boundary | `iot-telemetry.bridge.ts`, `iot-physical-telemetry.bridge.ts`, `services/digital-twin` | Yes | — |
| Stop/Cancel | Yes: `/me/physical-executions/:id/stop`, runtime `/stop` latch, `/runs/{id}/cancel`, edge stop-unconfirmed handling | `physical-execution.service.ts` L459-561, `runtime.py` | Yes | — |

Status vocabulary: everything above is **implemented + unit-tested in repo**; none is Production-accepted (Production MQTT OFF; physical SO-101 "Not accepted" in CURRENT_STATUS).

## Consequence for the MVP
The pipeline Student → submission → symbolic evaluation → physical execution → R1 → feedback already exists. The missing pieces are: (1) Python authoring, (2) sandboxed execution of student code, (3) an Edge agent that can run on the Ubuntu host, (4) a real Follower driver behind R1.

## Proposed MVP (safe by construction)
Student Python is **never** run against the robot. A sandbox (no network, no USB, rlimits, separate process/user, wall-clock kill) executes it against a *recording* `robot` object that only emits validated canonical steps (`home`, `gripper.open/close`, `wait`, `move_joint` with limits). The emitted plan is a normal `RobotProgram` stored as the submission's program version, so symbolic evaluation, MuJoCo simulation, approval and the existing physical-execution gate apply unchanged. Physical execution stays BLOCKED until a Follower driver is commissioned and the owner approves separately.
