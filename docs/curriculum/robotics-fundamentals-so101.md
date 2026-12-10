# Robotics Fundamentals — SO-101 Programming

Course package built on the existing course → module → section → activity model. No new tables and no migration.
**Status: prepared and verified on a disposable local stack. It has not been created in Production.**

## Where things live

| Item | File |
| --- | --- |
| Course, lessons, quizzes, practical, hints, proposed rubric | `services/education-api/src/scripts/robotics-fundamentals.data.ts` |
| Idempotent import (local disposable database only) | `services/education-api/src/scripts/seed-robotics-fundamentals.ts` |
| Robot API reference (single source) | `web/robot-edu/src/data/robotApiReference.json` |
| Test that keeps the reference equal to the sandbox and validator | `edge/ubuntu-agent/tests/test_robot_api_reference.py` |
| Browser acceptance | `web/robot-edu/tests/e2e/robotics-course.spec.ts` |

The practical's reference solution is intentionally not stored in the repository or the database.

## Modules

| # | Module | Lessons | Quiz |
| --- | --- | --- | --- |
| 1 | Programming Fundamentals | Introduction to Python; Variables and data types; Conditions and loops; Functions and parameters | 5 questions, pass 70 % |
| 2 | Introduction to Robotics | Introduction to the SO-101; Anatomy and joint names; Joint movement and angles; Gripper operation | 5 questions, pass 70 % |
| 3 | VISTA Robot API | Introduction (live reference); Home and joint movement; Gripper control; Timing and sequences; Practice | — |
| 4 | Robot Simulation | What MuJoCo does; First simulation; Results; Digital Twin; Debugging | — |
| 5 | Practical Application | Planning; Joint control exercise; Gripper exercise; Simulation and submission; SO-101 Practical Assessment | — |

Modules have no prerequisite locks; add them in the Course Builder if wanted.

## Practical: SO-101 Basic Joint and Gripper Control

Python practical, graded by the instructor. Three progressive hints (idea, commands, small example on a joint the task does not use).

Proposed rubric — **the course owner must confirm the points before real grading**: API usage 2, joint sequence 3, gripper sequence 2, simulation validation 2, program clarity 1 (total 10).

## Hints

Stored in the assignment's `constraints.hints` / `constraints.hintsEnabled`. The instructor edits them or switches them off on the assignment's edit page.
When off, learner API responses do not contain them. When on, the server sends all three and the page reveals them one at a time on request:
this paces the student, it is not a secrecy boundary, so a hint must never contain the solution.

## Robot API facts the content relies on

Joints `shoulder_pan`, `shoulder_lift`, `elbow_flex`, `wrist_flex` ±90°, `wrist_roll` ±150°; moves 0.5–10 s at no more than 60°/s; wait above 0 up to 30 s;
at most 200 commands and 120 s. These are program limits; they have not been verified as physical limits of a particular robot.

## Import (local or disposable staging copy)

```bash
scripts/local_integration_stack.sh up
cd services/education-api
VISTA_E2E_ADMIN_DATABASE_URL='<disposable loopback database URL>' VISTA_SEED_ADMIN_USER_ID=<system admin user id> node dist/scripts/seed-robotics-fundamentals.js
```

A second run changes nothing. If a run fails half way, recreate the disposable database (published Question Bank rows are immutable).
The script refuses every other database.

## Using it in a school

1. School Admin: create a course offering for the course, a classroom, and add the instructor and students.
2. Instructor: **New assignment** → classroom → module *Practical Application*. Keep **Use course practical template** ticked for its hints and rubric; rename freely. Save, set dates and attempts, publish.
3. Students: open the practical from Assignments; run, submit.
4. Instructor: review the code and simulation evidence, grade with the rubric, release.

The template is chosen by ID, not by name (**Use course practical template**, ticked when the module's practical is the course one), so the assignment may be renamed before or after saving without losing hints, rubric or the Python setup. The copy records `constraints.templateId`; later deliveries of that module offer the same template.

## Production

Not authorized and not done. Creating the course in Production needs, in this order: owner approval; Web and API release containing this change
(the lesson blocks `code` and `robot_api` are rejected by the current Production API); then a reviewed one-off import, because the script deliberately only runs against a disposable database.
A passing simulation never authorizes physical execution.
