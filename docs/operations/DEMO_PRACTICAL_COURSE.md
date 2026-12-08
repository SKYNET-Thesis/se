# SO-101 demo course (PR-W4)

Course "Introduction to Robotics Programming — SO-101 Demo": 4 modules (Robot Fundamentals, Blockly Level 1, Python Level 2, Practical Robotics),
19 reading lessons, a 6-question theory quiz and four practicals (2 Blockly, 2 Python). Content: `services/education-api/src/scripts/so101-practical-demo.data.ts`.

## Run (isolated local database only)

    VISTA_E2E_ADMIN_DATABASE_URL=<loopback vista_test_* url> VISTA_SEED_ADMIN_USER_ID=<system admin user id> \
      [VISTA_SEED_DELIVER_CLASSROOM_ID=<existing classroom id>] node dist/scripts/seed-practical-demo.js

- Refuses any database that is not the disposable loopback one (Production and VISTA Academy included).
- Creates a new course only; creates no users, classrooms, enrollments, lab sessions or robots.
- Idempotent: the course is found by title + creator; a re-run changes nothing. Delivery is idempotent per (classroom, title).
- With a classroom id it adds the four practicals as DRAFT classroom assignments (3 attempts, pass score 60, manual grading). The instructor publishes them.
  The course must still be offered to that classroom for students to see them.
- All four practicals (Blockly and Python) are also stored as course templates of their module (PR-W4B), so the Assignment Editor lists them and copies
  instructions, objectives, hints, rubric, starter and simulation criteria when the instructor picks one.
- Rubric points are proposals (titles say so); the course owner confirms them before real grading.

## Scope notes

- Only home / move_joint / open_gripper / close_gripper / wait exist in the Robot API; there is no move_joints() or gripper(percent). "Pick and place" is a scripted joint sequence: there is no camera or object model.
- Not verified: running the seed on a real database. Unit tests cover content, validators, solvability against the evaluation parser and delivery idempotency with an in-memory stand-in.
