# VISTA — guide for Student, Instructor and Operator

## Student (Web LMS only)
1. Sign in → My Learning → course → lesson → assignment. The assignment decides **Blockly** or **Python**.
2. Program. In Blockly, open the generated-Python view to see the `robot.*` code. In Python, use autocomplete after `robot.`.
3. **Run & Evaluate**: one MuJoCo simulation; the Digital Twin plays by itself; Evaluation says PASS, FAIL or NOT_EVALUATED. This does **not** submit.
4. **Submit** when ready. Editing and submitting again creates a new version.
5. Read the grade and feedback after release. Under *Physical Robot Demonstration* you only watch the instructor's session; you do not start or control the robot.

## Instructor (Web LMS)
1. Classroom → Submissions: every student's latest submission and history.
2. Open a submission: source, generated Python, trajectory, evaluation, rubric → grade → feedback → release.
3. For a robot demonstration: start a **Lab Session** (robot, minutes). In the submission, open *Physical Robot Demonstration*: read the eligibility; **Approve** or **Reject Physical Execution**; **revoke** (stop) while it still waits. An approval stays valid until the Lab Session ends. Grade release never approves anything.

## Operator (Desktop, Ubuntu)
1. Sign in with the staff account that has `robot.control`. The login shows the SO-101 3D model.
2. *Robot Programs* → **Tải lại danh sách**: every approved program of this robot's active Lab Session (all pages). Search by student/code/assignment; filter by classroom.
3. Pick one program: review student, assignment, submission, source and hash; preflight; confirm. For the real robot stand at the robot with a hand on the power switch (checklist section C in `final-teacher-completion/`).
4. Watch the Digital Twin (measured telemetry). **STOP** is always available. Result goes back to the API.
5. Choose the next program yourself; nothing starts automatically. One robot runs one program at a time.
