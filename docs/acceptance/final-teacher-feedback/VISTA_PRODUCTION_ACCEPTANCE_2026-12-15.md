# VISTA — Production acceptance with four independent sessions (2026-12-15, evening)

Production `45148df5a79810b0689d649dff09aa2ab3840f21` (API `/api/v1/version`), main = develop. Four separate Chrome profiles on https://skynex.best (System Admin, School Admin, Instructor, Student), logged in by the Owner. Demo accounts and demo data only; every new record is labelled `ACCEPT-20261215`. No motor was commanded, no calibration, joint limit, binding or Simulation Edge change was made.
Statuses: VERIFIED_PRODUCTION · NOT_RUN · BLOCKED_BY_HARDWARE · FAILED. Nothing here is marked PASS from code or CI alone.

## 1. System Admin
| Item | Result |
|---|---|
| Pages (organizations, robots, students, support, AI registry, course catalogue, settings) | VERIFIED_PRODUCTION: open, no error text, no API 4xx |
| School isolation | VERIFIED_PRODUCTION: a School Admin of VISTA Academy reading FPT School's devices/classrooms gets 404; Instructor and Student reading admin APIs get 404 |
| Ownership warning of SO-101 Dev Rig | Cause: the robot was registered before the ownership policy, so `robots.owner_organization_id` was empty while exactly one school held an entitlement (state `unconfirmed`). Evidence for VISTA Academy: the only active entitlement (since 2026-12-04), both classroom allocations belong to it, the older entitlement of an ACC test school ended on 2026-12-05. Recorded through the official System Admin screen (Robot Resources → Manage → Assign to school). Result: "Owned by VISTA Academy"; the School Admin page now offers Disable/Retire. The other three robots were not touched (still "Owner not recorded"). VERIFIED_PRODUCTION |
| Email invitation | NOT_RUN: needs an address the Owner controls |

## 2. School Admin
| Item | Result |
|---|---|
| Pages, sidebar, 390 px and 768 px widths | VERIFIED_PRODUCTION: no horizontal overflow on the checked pages |
| Edge device lifecycle | VERIFIED_PRODUCTION on a dedicated test device `ACCEPT-20261215-test-device` (no robot): enrollment code → enrolled with an isolated identity → Suspend → Resume → Revoke ("cannot be undone" confirmation). The revoked identity no longer reports ok. The Simulation Edge stayed Online |
| Change robot | NOT_RUN on Production (needs a second robot record that cannot be deleted); covered on real PostgreSQL (`device-handover.db.spec.ts`, `device-robot-change.db.spec.ts`) |
| Robot ↔ Edge on Production | Dev Rig shows "Edge: not paired": no physical Edge device exists for this robot yet. Binding is tomorrow's step |

## 3. Student (Blockly "Reach Target A", Python "ACCEPT-20261215 Python Lab")
| Item | Result |
|---|---|
| Blockly workspace, Validate, Save version (immutable ProgramVersion) | VERIFIED_PRODUCTION |
| Honest failure then correction | First run with (300,200,120): "Simulation Needs Changes" (order Home→Move→Wait, target (240,220,120) missed); after the fix: "Simulation Passed" |
| Submit, final attempt, read-only | VERIFIED_PRODUCTION |
| New attempt has its own empty workspace | VERIFIED_PRODUCTION (attempt 2: 0 blocks) |
| Python Lab: invalid `robot.fly(3)` | VERIFIED_PRODUCTION: rejected "not supported by the VISTA robot API" |
| Python Lab: Run & Evaluate on MuJoCo + Digital Twin replay | VERIFIED_PRODUCTION: PASS, 15.4 s, 7700 steps, max tracking error 1.043°, no self-collision, "SIMULATION REPLAY · not live robot data" |
| Attempt limit | VERIFIED_PRODUCTION: "0 of 2" → "1 of 2" → "Maximum attempts reached" |
| 3D preview auto-play, zoom, pan (#371) | Preview shows "Step 1/2" after building the program; mouse-wheel and right-drag change the rendering. Bounded-zoom limits and reduced-motion were not measured here: PARTIAL |
| Draft course hidden | VERIFIED_PRODUCTION: the draft ACCEPT course is not in the student catalogue |
| Notification Center | VERIFIED_PRODUCTION: submission received, simulation completed, grade published, feedback available |
| Student does not see the grade before release | VERIFIED_PRODUCTION (state "awaiting review" until release) |
| Retake of a delivered Quiz with max attempts | NOT_RUN: the only deliverable quiz is already delivered unlimited; a new one needs editing a published demo course |

## 4. Instructor
| Item | Result |
|---|---|
| Create + publish a Python Lab assignment with criteria (Home, Wait, ends at Home), 2 attempts | VERIFIED_PRODUCTION |
| Submissions queue, review panel with code, robot plan, MuJoCo evidence, Digital Twin | VERIFIED_PRODUCTION |
| Grade (rubric 9/10, comment, overall feedback), Save, Release | VERIFIED_PRODUCTION; Blockly submission without rubric: feedback only, released |
| Lab Session (Start) and approval | VERIFIED_PRODUCTION: Lab Session on SO-101 Dev Rig (120 min); approval to the **Fake Follower / Simulation Run** target only (never "Real SO-101"); student sees "Approved — waiting for the operator" |
| Course Authoring: course, module, lesson, reading, quiz; Question Bank CSV import | VERIFIED_PRODUCTION: 3 valid questions imported and added to the open quiz, 1 invalid row rejected ("correct is required") |
| F11 | VERIFIED_PRODUCTION: after publishing the lesson the page says "2 activities are still draft and hidden from students" with a "Publish these activities" action; questions imported into the open quiz |
| Notification Center | VERIFIED_PRODUCTION: approval and new-submission notices |

## 5. Web → Desktop (Desktop 0.3.15 installed, Operator login by the Owner)
| Item | Result |
|---|---|
| Approval created on the Web | VERIFIED_PRODUCTION: execution `50271690`, simulation target (Fake Follower), state APPROVED |
| Operator Queue with an unbound station | VERIFIED_INSTALLED_DESKTOP: Robot Programs shows "Thiết bị Edge chưa gắn robot … Simulation Edge không bị ảnh hưởng", code `edge_identity_not_bound_to_resource`, with Retry. The server refuses to hand programs to an Edge device that is not bound to a robot, so the approved program is correctly **not** delivered. Screenshot `desktop-operator-queue-unbound.png` |
| Navigation (Robot Programs, AI Models / VLA, Devices & Station, Execution History) and Operator role chip ("robot.control") | VERIFIED_INSTALLED_DESKTOP (visible after login) |
| Robot Setup, "Kiểm tra lại", USB detection screen, Execution History content | NOT_RUN: the Owner has to open them and no input tool was available to the agent; tonight's read-only state of the station files is in `VISTA_HARDWARE_TEST_READINESS_2026-12-15.md` |
| Delivery of the approved program to the Operator after Binding | NOT_RUN: needs the Physical Edge Binding of tomorrow (BLOCKED_BY_HARDWARE) |

## 5b. Installed Desktop provenance finding
The installed `.deb` has no `build-info.json`, so the window title reads `VISTA Lab Station 0.3.15 (dev)` and the app cannot report its commit. Provenance remains the workflow run `49554182283` (source `6501415`) and the file SHA-256 in the readiness document. No behaviour is affected; not fixed (Desktop frozen). Worth fixing in the next Desktop release by running `scripts/write-build-info.cjs` in the release workflow.

## 5c. Clean-up (end of the evening)
- The Lab Session on SO-101 Dev Rig was ended from the Instructor UI; the robot has no open Lab Session.
- The test approval `50271690` was cancelled with "Stop" (state CANCELLED); no APPROVED, CLAIMED or RUNNING execution remains for the robot.
- Devices of VISTA Academy: Simulation Edge `active`, `ACCEPT-20261215-test-device` and the old probe `revoked`. `vista-edge-agent.service` active, 0 restarts. Nothing is bound to the robot, so tomorrow's Physical Edge Binding is not obstructed.
- Tomorrow: start a new Lab Session and approve again (under a minute) only after the Binding.

## 6. Minor findings (no business impact)
- New-assignment form pre-fills title and description from the previous assignment of the same module; new activities keep the default title ("New Reading", "Knowledge Check") and typing appends to it.
- Quiz delivery limits cannot be exercised on Production without editing a published demo course.

## 7. Feedback of the supervisor, last pass
Source of the wording: the team's own matrices (`FEEDBACK_COMPLETION_2026-12-10/VISTA_SUPERVISOR_FEEDBACK_FINAL_V2.md`, `FINAL_FEEDBACK_2026-12-11`, `final-teacher-completion`); the supervisor's original text is not in the repository and is not paraphrased here.
| Feedback | Where | Evidence tonight | Needs the real robot |
|---|---|---|---|
| F1 slides, F2 demo data | team deliverables | unchanged, DEFERRED BY OWNER; the demo data used tonight exists on Production | no |
| F3 demo workflow | Web (Student → Instructor) → Desktop Operator | Web part VERIFIED_PRODUCTION (§3, §4); Desktop receives it only after Binding (§5) | yes, from Binding on |
| F4 architecture | docs | unchanged, COMPLETE; Student never uses Desktop, Instructor approves on the Web, Desktop is for the Operator | no |
| F5 editor / UI / course | Blockly, Python Lab, Digital Twin, course builder | VERIFIED_PRODUCTION in a real browser (§3, §4); zoom limits PARTIAL | no |
| F6 testing | CI, DB specs | CI green on #372; DB handover specs 4/4 and 6/6 on PostgreSQL; browser evidence above | no |
| F7 VLA | Desktop AI Models / VLA | page present; inference does not control the robot; arm action decoding stays BLOCKED as documented | yes |
| F11 publish lesson / add questions | Course builder | VERIFIED_PRODUCTION (§4) | no |

## 8. Verdict
- SOFTWARE READY: yes for everything that does not need the robot (Web/API on Production `45148df`; Desktop 0.3.15 installed, login and Operator Queue behaviour seen; Robot Setup screens not opened tonight).
- CODE FREEZE: yes, nothing in Web, API, Edge or Desktop code was changed tonight; #374 holds documentation and a test only; #373 (UI only) is not integrated.
- HARDWARE TEST READY: software side yes; the USB adapters, the Physical Edge Binding and the safety/calibration checks are tomorrow's work.
- DEFENSE READY: not claimed.
- Only items left for the real robot: USB serial, Physical Edge Binding, safety and calibration check, Physical Execution, STOP and telemetry, Digital Twin with the real arm, Leader–Follower teleoperation, A → B station hand-over with two stations, plus delivery of an approved program to the Operator after Binding.

## 9. Evidence
`evidence-2026-12-15/production-acceptance/*.png`.
