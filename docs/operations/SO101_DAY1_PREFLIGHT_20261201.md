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

6. **Facts verified read-only on the Edge workstation (30/11):** user is in `dialout` and `plugdev`; no serial device attached yet (`/dev/serial/by-id` absent, expected); LeRobot calibration files from earlier sessions exist under `~/.cache/huggingface/lerobot/calibration/{robots/so_follower,teleoperators/so_leader}` (names such as `arm_right`, `Teleop`, `so_follower`) — they belong to unknown earlier hardware: **recalibrate the pair tomorrow, do not trust them**; device certificate files present in `~/vista-edge-certs/` (cert ACTIVE in AWS IoT, Thing has exactly one principal); API secret has `VISTA_IOT_ENABLED=true`, 4 SQS queues empty.
7. **Desktop artifacts:** canonical v0.1.1 candidate (source `23e4870`) = AppImage `9a83dca0…`, DEB `7d1b9105…` (Desktop `main` pins these; web manifest now matches, was stale). Not published as a GitHub Release (only 0.1.0 pre-release exists), so Download shows "Coming soon" and the Deep Link handler is not registered (`APP_PROTOCOL_ENABLED=0`). Tomorrow run the AppImage/DEB from `dist/v0.1.1-main-23e4870-canonical/` directly.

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

## F. Which runtime is "real"? (do not mix them up)
| Chain | What it is | May be reported as |
|---|---|---|
| Web → API → **R1** (`adapterMode=fake_follower`) → CHECKIK fake adapter | platform path test; provenance `MOCK_RUNTIME` | **never** as real simulation or physical |
| **Desktop** local MuJoCo workspace (Edge, SO-101 model, measured frames over IPC) → Twin viewer | real MuJoCo physics, local to the Desktop | real simulation (only with the Desktop run + screenshots + evidence id) |
| Desktop Edge + SO-101 follower on serial, torque enabled | physical | physical acceptance (only after steps 1–12 above on 01/12) |

## G. Local WF-03 harness (platform path, MOCK_RUNTIME) — exact commands
Prerequisite: ≥3 GiB available RAM, nothing else heavy running. The WF-03 fixture is **single use**: always start from a fresh stack.
```
cd <worktree>
scripts/local_integration_stack.sh down; scripts/local_integration_stack.sh up
scripts/wf03_runtime_harness.sh up        # CHECKIK adapter :8016 + R1 :8015 + API restarted with VISTA_ROBOT_RUNTIME_MAP
```
Readiness (all must hold before the spec): `curl :8015/health`, `curl -H "Authorization: Bearer <runtime token>" :8015/status` → `checkik.reachable=true`, `snapshot.mode=fake_follower`; API `GET /me/.../readiness` → `runtimeOnline=true`. Then, from `web/robot-edu`, export the variables listed in `scripts/wf03_runtime_harness.sh` header comments plus `PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE` (for `wf03-safety-long-run`), `DIGITAL_TWIN_SCOPE_SECRET`, `LEARNING_MEDIA_S3_ENDPOINT/BUCKET/ACCESS_KEY/SECRET_KEY`, and run `npx playwright test tests/e2e/wf03-runtime-evidence.spec.ts --workers=1`. Each spec that consumes the fixture needs its own fresh stack. Verified 2026-11-30 on develop with this harness (each on a fresh stack): `wf03-runtime-evidence` 1/1 and `wf03-safety-long-run` 4/4 (Stop, End-session, expiry, runtime disconnect → quarantine → recovery releases). The safety spec additionally needs `VISTA_E2E_ADMIN_DATABASE_URL=postgresql://vista_test:intpw@127.0.0.1:55497/vista_test_int?sslmode=disable`, `VISTA_RUNTIME_TOKEN=wf03-local-runtime-token-not-a-secret` and `VISTA_CHECKIK_ADAPTER_TOKEN=wf03-local-adapter-token-not-a-secret`; the harness writes `/tmp/r1-local.json` for its recovery step. These runs are MOCK_RUNTIME, not real simulation. Clean-up: `scripts/wf03_runtime_harness.sh down; scripts/local_integration_stack.sh down`.
Root cause of the earlier `runtimeOnline=false`: the stack script starts neither R1 nor CHECKIK and sets no `VISTA_ROBOT_RUNTIME_MAP`/`VISTA_RUNTIME_TOKEN`, so the API could not reach a runtime.

## H. Real-simulation and physical sequence for 01/12 (Desktop, in this order)
1. Start Desktop v0.1.1 from `dist/v0.1.1-main-23e4870-canonical/` (AppImage), sign in as the test student/instructor; Settings → choose the SO-101 MuJoCo scene (`mujoco-menagerie-reference/robotstudio_so101/scene.xml`); confirm the workspace loads under EGL.
2. Local simulation run → joint frames visible; Twin viewer shows the measured frames with provenance and freshness.
3. Only then connect the leader/follower (section C steps 2–9), new calibration for both arms, record/replay a short trajectory.
4. Evidence: upload/attach, then instructor review → rubric → release → student result → Gradebook (web, section C step 12).
5. Safe shutdown (section C step 11) and write the evidence sheet. Physical acceptance stays NOT RUN until step 3 passes on the real pair.
