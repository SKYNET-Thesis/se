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

## 5. Web → Desktop
Approval created (`50271690`, simulation target). Desktop Operator Queue not yet checked: Desktop 0.3.15 was not running. The Lab Session (and with it the approval) ends at 23:23 on 2026-12-15; tomorrow a new Lab Session and approval are created in under a minute.

## 6. Minor findings (no business impact)
- New-assignment form pre-fills title and description from the previous assignment of the same module; new activities keep the default title ("New Reading", "Knowledge Check") and typing appends to it.
- Quiz delivery limits cannot be exercised on Production without editing a published demo course.

## 7. Evidence
`evidence-2026-12-15/production-acceptance/*.png`.
