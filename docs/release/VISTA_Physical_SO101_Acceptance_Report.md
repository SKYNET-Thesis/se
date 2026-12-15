# Physical SO-101 acceptance report — 2026-12-03

**Verdict: `PREFLIGHT_COMPLETE (read-only)` — `PHYSICAL_ACCEPTANCE: NOT STARTED / BLOCKED on owner gates`.** Detecting the USB devices is **not** physical acceptance. No torque was enabled, no calibration was run, no motor command was sent, and no serial port was opened by this work.

## What the owner authorised
Connect/power the Leader and Follower; **detection and read-only inspection only**. Motor movement needs (1) the owner's physical-safety confirmation and (2) a **separate explicit approval**. Neither has been given.

## Read-only evidence (executed today; no port opened)
| Check | Result |
|---|---|
| `/dev/serial/by-id` | two adapters, QinHeng `1a86:55d3` "USB Single Serial": **`…5B8E116773-if00`** and **`…5B79016810-if00`** |
| Identity (udev `ID_SERIAL_SHORT`, USB path) | `5B8E116773` on hub port `1.4`; `5B79016810` on hub port `1.2.2` (distinct physical ports) |
| Role mapping (from existing calibration file names, **to be confirmed by the owner by looking at the arms**) | Leader = `5B8E116773`; Follower = `5B79016810`. **Never use `ttyACM0/1`**: today `ttyACM0` is the Leader and `ttyACM1` the Follower, but that order is not stable; always address by `/dev/serial/by-id` |
| Port ownership | no process holds `ttyACM0/1` (`fuser` empty; no lelab/lerobot/electron process); user is in `dialout` |
| LeRobot | `lerobot 0.6.2` (pip, Python 3.14); the Desktop service uses its own pinned environment — its exact version is **not** checked here |
| Calibration (existing, nothing rewritten) | Leader `teleoperators/so_leader/vista_so101_leader_5B8E116773.json` sha256 `87039e07…` (modified 2026-12-02 14:15); Follower `robots/so_follower/vista_so101_follower_5B79016810.json` sha256 `ba9ceb3d…` (2026-12-02 14:16). Both define 6 joints with ranges inside 0–4095 |
| Anomaly to review | `robots/so_follower/vista_so101_leader_5B8E116773.json` exists and is **byte-identical to the Follower file** (`ba9ceb3d…`). It is a stale artefact of an earlier id mix-up; it does not affect the by-id Follower file but **must not be used** for the Leader. Recommend the owner approve its removal (not done here) |
| Guard integration | `lelab-guard/vista_action_guard.py` is injected by PYTHONPATH `sitecustomize` and is **mandatory at service start (fail closed)** (Desktop PR leduc121/vista_lab#16, stacked on #15) |

## Guard acceptance with a FAKE bus (no hardware)
`lelab-guard/tests/test_action_guard.py`: **18/18 pass today**, covering NaN/Infinity/bad types, 500° (out of range) never reaching the packet writer, excessive step between writes and excessive velocity refused (not clamped), first command far from the present position refused, gripper range and unknown joint, missing calibration fails closed, unreadable present state fails closed, raw writes checked against the calibrated range, stop/torque paths untouched, installed exactly once, refusals recorded in the status file, a fresh interpreter gets the guard via PYTHONPATH, guard failure is reported not hidden. "Unauthorized" is enforced one layer up by the Operator session (harness 11/11 earlier). Thresholds (max step 25, first step 60, max velocity 900/s, 20 ms floor) are **conservative defaults, not validated on the arm**.

## Acceptance steps that remain (each needs the owner)
| # | Step | Gate |
|---|---|---|
| 1 | Owner confirms by eye which arm is Leader / Follower and that the workspace is clear, E-stop/power switch within reach, one person supervising | **OWNER PHYSICAL-SAFETY CONFIRMATION** |
| 2 | Owner explicitly approves "enable torque / move the Follower through the guard" | **SEPARATE EXPLICIT APPROVAL** |
| 3 | Re-verify calibration hashes above immediately before the session | automatic |
| 4 | Smallest motion: hold present position → ≤ one guard step → return; stop on any refusal | after 1+2 |
| 5 | Leader→Follower teleop with the guard active; record refusals, temperature, any grind | after 4 |
| 6 | Repeat acceptance with the guard disabled is **not** done and not requested | — |

## Status words
Detected: yes. Calibration present: yes (hash recorded). Guard unit-tested on fake bus: yes. Physical motion: **never executed in this sprint**. **Physical Accepted: NO.**


## Update 2026-12-04 — owner reports physical testing completed
**Status: `OWNER-REPORTED, EVIDENCE INCOMPLETE` — Physical Accepted is NOT recorded.** I searched the machine read-only: both calibration files are unchanged since 2026-12-02 (Leader `87039e07…` 14:15, Follower `ba9ceb3d…` 14:16), and there is no guard status file, recording, teleoperation log or acceptance record produced after the preflight. I did not observe the session (no torque, motion or serial access by me).

To record **Physical Accepted** I need, from the owner (no secrets, no tokens):
1. Which arm moved (Leader serial `5B8E116773` / Follower serial `5B79016810`, confirmed by eye) and the date/time and duration of the session.
2. The Desktop **action-guard status** after the session (installed = true, refusals count, last refusal code) — the status file is written by the Desktop service while it runs; copy its contents or a screenshot of the Robot Station guard chip.
3. What was exercised (smallest motion, Leader→Follower teleop, any limit/refusal triggered) and the result, including any grinding, overheating or unexpected motion.
4. Confirmation that the guard was **active** throughout and no threshold was relaxed.
5. Any recording / log files kept (paths), and whether calibration was re-run (hashes will then change — please say so).
Until these are supplied the matrix keeps `Physical Accepted: NO (owner-reported, evidence incomplete)`.

## Update 2026-12-04 — reconciliation, Safety Guard, Desktop state
* **Evidence status unchanged: `OWNER_REPORTED_PASS — EVIDENCE_INCOMPLETE`; Physical Accepted: NO.** No new calibration change, guard status, recording or log has been supplied since the preflight (calibration hashes were identical when last checked, 2026-12-03). The five items listed in the previous update (arm/serial, guard status after the session, what was exercised, guard active throughout, files kept / calibration re-run) are still what I need. No new motor command is proposed or sent; any new session needs your separate approval, the safety confirmation, small supervised movements, and the guard active, capturing evidence this time.
* **Safety Guard:** fake-bus acceptance 18/18 and Desktop suite 80/80 (see earlier sections); Desktop PR #16 CI is green on Ubuntu, Windows and macOS (`ade9ae9`). Thresholds are conservative defaults, **not validated on the arm**.
* **Desktop state:** PRs #14, #15, #16 (`leduc121/vista_lab`) are **open and unmerged**; the only published Desktop build is `v0.1.0` (pre-release), which has **none** of the guard, session refresh or onboarding work. So a new user on a fresh computer **cannot yet obtain** these features. Minimal resolution: you merge the stack (#13 → #14 → #15 → #16, in order), publish a release, then install it on a clean computer and run the onboarding steps in `docs/guides/DESKTOP_FRESH_MACHINE_ONBOARDING.md`.
* **Desktop Session Refresh (real Electron + real Supabase): BLOCKED** until you sign in interactively on the Desktop app (type the password yourself); the local harness result (11/11) is not a substitute.

## Next physical session — checklist (SO-101 is currently NOT connected; nothing was opened, calibrated, torqued or commanded in this closeout)
Prerequisites: Desktop v0.1.1 installed (guard active), your explicit approval for the session, one supervisor at the Follower's power switch, workspace clear.
1. Before: note date/time; plug Leader and Follower; in *Thiết lập SO-101* confirm which serial is which (unplug test), keep the calibration files and record their SHA-256 (`sha256sum`).
2. Station status must show: Operator verified, **Action guard: ĐANG BẬT**, Quyền robot NONE, no other process holding the ports.
3. Smallest motion only: arm once → hold present position → one guard-sized step → return; stop on any refusal; then Leader→Follower teleop at slow speed. Never relax a threshold; never send an invalid command to a real motor.
4. Verify **Stop** (idle/torque off) works and the refusal counter/last refusal are shown.
5. Capture: screenshot of the Robot Station chips (guard installed, refusals, owner), `<userData>/logs/robot-control-station.jsonl`, the guard status file contents, calibration hashes before/after (must be identical unless you recalibrated — say so), any recording; write down what moved, any grinding/heat.
6. Send me the **results**: date/time, which arm moved, guard state, refusals, calibration hashes before/after, stop result, file list. Then and only then can `Physical Accepted` be considered.
