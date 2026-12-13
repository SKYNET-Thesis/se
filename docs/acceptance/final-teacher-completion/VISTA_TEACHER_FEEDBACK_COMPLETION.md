# VISTA — Teacher Feedback Completion Matrix (2026-12-13)

Base: `origin/main` `c0c820b` (includes PR #361). Work branch: `feat/final-teacher-completion`. Nothing merged, deployed, migrated or written to Production. No robot motor was commanded.
Statuses: **DONE** implemented and verified · **PARTIAL** implemented, acceptance incomplete · **NOT DONE** missing · **BLOCKED** needs an external action or Owner authorization.

## Authoritative sources and conflicts
| Source | Used for | Note |
|---|---|---|
| `FINAL_FEEDBACK_2026-12-11/VISTA_FINAL_SUPERVISOR_FEEDBACK_COMPLETION.md` and `FEEDBACK_COMPLETION_2026-12-10/VISTA_SUPERVISOR_FEEDBACK_FINAL_V2.md` | F1–F7 supervisor feedback and their last status | F1 slides and F2 demo data are DEFERRED BY OWNER (unchanged) |
| `VISTA_POST_REVIEW_MASTER_PLAN_2026-12-07.md` | Frozen architecture decisions AD-1…AD-10 | Student Web-only, one simulation pipeline, Grading ≠ Physical Approval |
| `FINAL_RELEASE_2026-12-11/VISTA_DESKTOP_0.3.9_HANDOFF.md` | Desktop 0.3.9 E2E and the physical procedure | Physical run never executed |
| BM04 Draft 1.0 | Review 2 Commitment | Still contains fields marked TO CONFIRM: **not** represented as approved |
| Conflict found | The handoff of 12-11 says Desktop on the station is 0.3.3; today `dpkg` reports **0.3.9** installed | 0.3.9 is therefore the build to accept; its physical behaviour is NOT VERIFIED |
| Conflict found | `origin/main` Edge had **no** telemetry module although Desktop 0.3.x consumes `vista.so101.telemetry.v1`; the station runs `release-5415cb2`, which has it (commit existed only on local branch `feat/edge-simulation-telemetry`) | Fixed in this branch (row R6) |

## Matrix
| ID | Requirement | Source | Current implementation | Missing work | Test | Evidence | Status |
|---|---|---|---|---|---|---|---|
| R1 | Student uses Web only; Desktop never used by a Student | Task §3, AD-1 | API refuses Student physical start/approval (`physical-execution.student-lock.spec.ts`, `physical-execution.http.spec.ts`); Web has no `vista-lab://` launcher; Desktop 0.3.9 opens only `operatorLoginView()` (`renderer/app.js:2285`) and routes Student session events to the Operator login | Dead Student view code and 3 legacy listeners remain in the Desktop renderer (unreachable without a Student session). Cleanup is a Desktop change, not made here | Jest student-lock; Desktop `operator-auth` and `ipc-authorization` tests (12-12 handoff: 27 + 209 pass) | handoff §3; commit `926a99b` | DONE (residual dead code noted) |
| R2 | Python assignment opens Python editor, Blockly assignment opens Blockly, normal lessons open neither | Task §3 | Workspace chosen from assignment `constraints.language` | — | `web-closure` #1/#2, `ide-ux-browser` 4/4, `blockly-simulation`, `python-editor-qa` | Local run 2026-12-13: web-closure 4/4, ide-ux-browser 4/4 | DONE |
| R3 | MuJoCo run, Digital Twin shows the actual simulation output, honest PASS/FAIL | Task §3, AD-9 | `python_lab_jobs` → Edge MuJoCo 3.17.0 → trajectory; verdict NOT_EVALUATED for non-MuJoCo engines | — | `web-closure`, `python-evaluation` specs | Local 2026-12-13, MuJoCo 3.17.0 Edge | DONE |
| R3b | A failed task does not advance learning progression | Task §6 WF03 | Server-side evaluation; progression rule tested | — | Existing Jest progression specs (CI) | CI `api` job on #361 head | DONE (not re-run individually today) |
| R4 | Instructor reviews, grades by rubric, approves eligible physical execution, releases results, sees reflection | Task §3, AD-5 | `AssessmentService`, `RobotExecutionService.approve` (immutable plan + SHA-256) | — | `web-closure` #3 (approve UI, no double approval, Student has no Approve), LMS grading specs | Local 2026-12-13; CI `e2e-lms` green on #361 head | DONE |
| R5 | Operator Desktop loads exact approved ProgramVersion, readiness checks, authorizes, Edge executes, result recorded | Task §3, §4 | Desktop 0.3.9 `ProgramExecution` + `vista_edge.robot_execution`; fake follower end to end | Real robot run | `fake-follower-chain` 1/1 (today); Desktop 0.3.9 packaged E2E (12-12 handoff: COMPLETED, STOPPED, FAILED, refusals, identity matrix 10/10) | `desktop-0.3.9-e2e-evidence/`, today's run | PARTIAL: software DONE, physical BLOCKED |
| R6 | Physical Digital Twin from **measured** telemetry, never fabricated, simulated vs measured distinguished, frozen after STOP/FAILED | Task §4 TC-PHY-03 | Desktop: `telemetrySample`, `dataSource`, measured and commanded columns, frozen state, replay labelled by source. **Edge on main lacked the emitter** | Ported `telemetry.py` + hooks from `5415cb2` (commit `5c424c1`); physical run | `edge/ubuntu-agent/tests` 143 OK (10 skipped: hardware); `test_telemetry.py` | This branch | PARTIAL: implemented and unit-tested; physical NOT VERIFIED |
| R7 | Physical STOP works, STOPPED recorded, recoverable, STOP reachable when telemetry fails | Task §4 TC-PHY-02 | STOP from Desktop and from Web works on the fake follower; telemetry hook is wrapped in try/except and never takes the control lock | Real robot STOP | Desktop 0.3.9 E2E STOPPED (Desktop and Web) | handoff §3 | PARTIAL: physical BLOCKED |
| R8 | Instructor-led Physical Robot Demonstration lesson (reading, objectives, explanation, expected behaviour, video, observations, reflection); students watch, never run | Task §5 | New reading lesson "Physical Robot Demonstration (instructor-led)" in module "Practical Robotics" of the SO-101 demo course (existing course → module → lesson → activity model, no new type); video is an ordinary `video` activity the instructor attaches | Recording of the real run (needs R5 physical) and attaching it | `so101-practical-demo.data.spec.ts` 18/18 incl. new lesson test; seeded on the defense stack and found published | defense stack query 2026-12-13 | PARTIAL: content DONE, video BLOCKED on physical run |
| R9 | WF01 School administration, robot ownership, cross-school limits | Task §6 | Unchanged | — | `lms-security-matrix`, DB specs | CI `e2e-lms`, `api` | DONE (CI) |
| R10 | WF02 Learning and assignment, prerequisites, immutable ProgramVersion, authorised submission | Task §6 | Unchanged | — | `lms-prerequisite-enforcement`, `web-closure`, DB specs | CI + today | DONE |
| R11 | WF03 experiment and evaluation, execution evidence | Task §6 | Unchanged | Physical | see R3–R5 | | PARTIAL (physical BLOCKED) |
| R12 | WF04 assessment, feedback, release, reflection linked to evidence, server-side grade authority | Task §6 | Unchanged; reflection stored with the submission | — | `lms-assignment-grading`, `qa1-student-result` | CI | DONE |
| R13 | Safety: fail-closed preflight, identity, single owner, STOP, disconnect, timeout; no unrestricted student Python; no automatic physical run after approval | Task §7 | Unchanged (no safety file edited except the observational telemetry hook) | — | Edge tests 143, Desktop identity matrix | | DONE (software); physical NOT VERIFIED |
| R14 | Notification Center must not obstruct work (found while re-running Blockly E2E) | own regression | Toasts covered the mobile lab tab bar | Fixed: toasts sit at the bottom below 1024 px, top-right at ≥1024 px | `ide-ux-browser` 4/4 after fix; Vitest layout 30/30 | this branch | DONE |
| TC-PHY-01 | Real physical execution with COMPLETED, return to calibrated rest pose, logs | Task §4 | Code path unchanged from the 12-05 baseline (Desktop 0.2.1) | Hardware run | — | none | **BLOCKED** (SO-101 not connected today; Owner authorization required) |
| TC-PHY-02 | Physical STOP | Task §4 | as R7 | Hardware run | — | none | **BLOCKED** |
| TC-PHY-03 | Physical Digital Twin from measured telemetry, video | Task §4 | as R6 | Hardware run | — | none | **BLOCKED** (do not mark VERIFIED without video) |
| F1, F2, F7-inference | Slides, Production demo data, VLA inference | earlier feedback | — | — | — | — | DEFERRED BY OWNER (unchanged, not in this task) |

## Changed files (this branch)
- `edge/ubuntu-agent/vista_edge/{telemetry.py,executor.py,guard.py,mujoco_engine.py,robot_execution.py}`, `edge/ubuntu-agent/tests/{test_telemetry.py,test_mujoco_engine.py}` — telemetry port (observational, opt-in).
- `services/education-api/src/scripts/so101-practical-demo.data.ts` and `.spec.ts` — instructor-led demonstration lesson.
- `web/robot-edu/src/components/layout/NotificationToasts.tsx` — toast position.
- `docs/operations/DEMO_PRACTICAL_COURSE.md`, `docs/defense/DEFENSE_DEMO_DATA_MANIFEST.md` — lesson count 19 → 20.
- `docs/acceptance/final-teacher-completion/*` — these reports.
