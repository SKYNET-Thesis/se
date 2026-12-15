# VISTA — Final Demonstration Checklist (executable)

Flow: Student Web → MuJoCo → Submission → Instructor Review → Approval → Operator Desktop → Real SO-101 → Digital Twin → Execution Result → Instructor Assessment → Student Result.
Tick each box and write the observed value. A step that cannot be shown is **not** ticked and is reported as such.

## A. Before the audience (no motors)
- [ ] Follower `5B79016810` and Leader `5B8E116773` plugged in, power on, workspace clear, someone at the power switch.
- [ ] Read-only identification (opens no port):
```bash
~/Code/vista/so101_identify_readonly.sh demo
```
Expect two ttyACM entries with those serials. If either is missing or swapped: stop.
- [ ] Desktop 0.3.9 installed (`dpkg -l vista-lab-station`). Close the Desktop, then check the identity (read-only):
```bash
cd ~/Code/vistadesktop/vista-lab-station-claude02 && node scripts/provision-physical-identity.cjs --check
```
Expect robot `a3ae8946…`, school `a6a03387…`. Run `node scripts/provision-physical-identity.cjs` (asks School Admin credentials; one time) only if the Owner agrees to separate the Physical Edge identity from the Simulation Edge.
- [ ] Production reachable and API version noted: ______ . Operator account has `robot.control` in the school (reason shown on login failure: `missing_robot_control`, `role_not_operator`, `wrong_organization_or_inactive`).
- [ ] Instructor-led lesson "Physical Robot Demonstration (instructor-led)" visible to Students in the classroom (module Practical Robotics). If the course was seeded earlier, add the lesson from the authoring page (the seed does not modify an existing course).

## B. Software part (Web)
1. [ ] Instructor published the Python practical for the class.
2. [ ] Student opens the assignment → **Python editor** opens (a Blockly assignment opens Blockly; a normal lesson opens neither).
3. [ ] Student writes a short program (`robot.home()`, one small `robot.move_joint(...)`, `robot.home()`), **Run & Evaluate** → MuJoCo; Digital Twin replay plays; verdict PASS (a failing program shows FAIL and does not advance progression).
4. [ ] Student **Submit** (separate step). Immutable ProgramVersion; Student has no way to start the robot.
5. [ ] Instructor opens the submission: code, replay, evaluation, reflection. Opens a Lab Session for the robot, **Approve for the real robot** (separate from grading). Approval window is 10 minutes: note the time ______ .

## C. Physical part (only with explicit Owner authorization to move the robot)
6. [ ] Operator logs in to Desktop (Operator mode). Robot Programs lists the approved program; source and simulation result match the Web.
7. [ ] **Pose check (torque off)** passes; hold the arm; type the shown confirmation; **Start on REAL ROBOT**.
8. [ ] **TC-PHY-01:** arm moves, returns to its rest pose; Desktop **COMPLETED**; execution ID ______ ; record start/end time ______ .
9. [ ] **TC-PHY-03 (same run):** the Desktop twin moves with the measured joints; source label says measured, not simulation; after the run the twin stays frozen at the last reading. Record the video with the real arm and the Desktop in one shot.
10. [ ] **TC-PHY-02 (second run):** start again, press **STOP** while the arm moves; arm stops; Desktop **STOPPED**; the run does not continue; the next run can be started afterwards.
11. [ ] A student account cannot start, arm or stop anything (Web has no such control; Desktop refuses a Student login).

## D. After the run (Web)
12. [ ] Instructor sees the execution (ID, final state) on the submission; Student sees the same state in the Physical demonstration section of the assignment.
13. [ ] Instructor grades with the rubric, writes feedback, **releases** the result; Student sees the released grade and feedback.
14. [ ] Instructor attaches the recorded video of the run to the demonstration lesson as a **video activity**; Students open the lesson and the video plays.

## E. Evidence to store in `docs/acceptance/final-teacher-completion/evidence/`
`tc-phy-01.mp4`, `tc-phy-01-operator.mp4`, `tc-phy-01-completed.png`, `tc-phy-02.mp4`, `tc-phy-02-stopped.png`, `tc-phy-03.mp4`, `execution-ids.txt`, the Edge log of each run, Web screenshots of steps 12–13. Never commit tokens, identity files or passwords.

## F. Stop conditions
Any wrong serial, unexpected motion, a failed readiness check, telemetry missing, or Operator login failure: press STOP, power off, write what happened, do not retry blindly.
