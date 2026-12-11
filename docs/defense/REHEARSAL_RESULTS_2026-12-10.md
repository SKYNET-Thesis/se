# Demo rehearsal results — 2026-12-10

Stack: disposable PostgreSQL 17, Education API (:3101), local auth stub, real Vite web, real Google Chrome (headless, Playwright), real Edge Agent process with **MuJoCo 3.x** and bubblewrap sandbox, demo dataset (`defense_demo_local.sh`). No Production, no hardware, no serial, no Owner service touched.

| Step | Actor | Result | How |
|---|---|---|---|
| Student Blockly (real drag and drop) → generated Python → Run & Evaluate | Student | PASS from MuJoCo | `web-closure.spec.ts` #1 |
| Submit (immutable) | Student | submitted; direct UPDATE rejected "a finalized submission is immutable" | same |
| Python Lab → MuJoCo → Submit | Student | PASS, submitted | #2 |
| Open review, frozen source, MuJoCo evidence, UI5 dialog at 1440/1366/768/390, Approve once for Fake Follower, no double approval, ineligible student refused, Student never sees Approve | Instructor | PASS | #3 |
| Malformed submission id → 400 not 500 | — | PASS | #4 |
| Grade with rubric (4 criteria), hidden before release, release, Student sees it | Instructor/Student | PASS | HTTP script |
| Operator: list approved program (device bound to the robot), run | Operator | COMPLETED, 5 steps, engine `fake-follower`, `physical:false`, MuJoCo preflight ok | `vista_edge.robot_execution --list/--run` |
| Student sees result | Student | `/me/robot-executions` COMPLETED, 5 steps | HTTP |

## Not done / honest limits
- The **Desktop Electron app (0.3.7) was not launched**. The Operator step ran the same Edge module the Desktop spawns, so the Desktop's login and approval UI are not covered here (earlier Desktop acceptance covers them).
- Grading was done through the API, not the grading screens.
- A first run failed on `engineVersion` because an unpinned `mujoco` resolved to 4.1.0; the spec expects 3.x. `edge/ubuntu-agent/requirements.txt` says `mujoco>=3.2` with no upper bound — **Owner should pin `<4` or update the check**. The run passed with `mujoco<4`.
- The Edge device had to be bound to the robot (SEC-1: an unbound device sees nothing). The demo provisioning script does not create or bind an Edge device yet.
- Fake follower is not evidence of physical execution. Physical robot: NOT VERIFIED.
- Screenshots: `rehearsal/` (Blockly before/after drag, PASS, UI5 modals, approved), `browser/` (AI Models, Python editor).
