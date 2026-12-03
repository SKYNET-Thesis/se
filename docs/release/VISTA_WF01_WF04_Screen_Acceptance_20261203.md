# WF01–WF04 screen-by-screen acceptance — 2026-12-03 (LOCAL; Production NOT RUN)

Each row: test ID (Playwright spec in `web/robot-edu/tests/e2e/`), actor, route, steps, expected, actual (today), evidence, result. **Local PASS is not Production Accepted.** Production result for every row: **BLOCKED** (Production has not received R-V/W or the new API/web).

| ID | Actor | Route | Steps (summary) | Expected | Actual today | Result (local) |
|---|---|---|---|---|---|---|
| WF01-1 `lms-robot-lab-access` | School Admin → Student / other-school user | `/school/classrooms/:id` (allocation), `/lab` | allocate an entitled robot to a classroom; student opens Lab; other-school user tries | allocated student sees Lab; other school and unauthorised scope refused | spec passed | PASS |
| WF01-2 `lms-robot-lab-assignment` | Instructor → Student | assignment editor, `/my-learning/:id` | configure Robot Lab assignment; student starts/resumes | persisted; visible to the enrolled student only | spec passed | PASS |
| WF02-1 `lms-assignment-grading` | Instructor, Student | `/teacher/assignments`, `/my-learning`, submission review | build assignment with rubric+schedule; student submits; grade, release, audited correction | weighted result; released feedback visible to the student | spec passed | PASS |
| WF02-2 `lms-module-quiz` | Student | module quiz | weights shown before submit; scoring, threshold, retake | as stated | spec passed | PASS |
| WF02-3 `rubric-levels-flow` | Instructor, Student | review/Gradebook | descriptors, partial draft, release gate | as stated | spec passed | PASS |
| WF02-4 `lms-security-matrix` | other-school admin, wrong role, classmate, anonymous | API + routes | cross-tenant calls | refused | spec passed | PASS |
| WF03 `wf03-runtime-evidence` / `wf03-mujoco-evidence` | Student | activity → Physical Experiment | confirm checklist; run local simulation; evidence | SIMULATION labels; evidence JSON | **not re-run today** (needs digital-twin service); last green in `docs/acceptance/WF03_ACCEPTANCE_REPORT.md` | NOT RE-RUN |
| WF04 `lms-assignment-grading` (review part) | Instructor | submission review | open submission, score, release | student sees released grade | spec passed | PASS |
| SUP-1 `support.spec` (Ask instructor) | Student, Instructor, other students/schools | `/ask-instructor`, `/teacher/questions` | ask → reply → follow-up → resolve; cross-student/school/instructor-role reads | owner-only visibility; `<b>` shown as text; 404 for outsiders; 400 for bad input | passed (2/2 with SUP-2) | PASS |
| SUP-2 `support.spec` (Device support) | School Admin, System Admin, other school/student | `/school/support`, `/admin/support` | report → assign → reply → verified warranty → resolve → close; self-declared warranty refused | UNKNOWN until verified; lifecycle audit of 5 status events; 403/404 as specified | passed | PASS |
| DEV-1 `edge-devices.spec` | School Admin | `/school/devices` | add → one-time code → enroll → online → revoke; single use; other school isolated | as stated | passed (1/1) | PASS |
| SYS-1 `platform-system-admin` | System Admin | `/admin/organizations` | create org, assign admin | as stated | **FAILED** (fixture helper 404 from the local JWKS stand-in); known pre-existing; not investigated | FAIL (pre-existing) |

Evidence screenshots (local): `docs/release/evidence_20261203/20…23-*.png`.
