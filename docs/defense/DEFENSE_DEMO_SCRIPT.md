# Defense demo script — Flow 2 (Student on Web → Instructor on Web → Desktop at the station)

Supervisor feedback 3. The Student uses the Web only. Approval is **not** "start robot": the Operator at the Desktop starts it.
Total target time: 12–14 minutes. Use the local dataset (`DEFENSE_DEMO_DATA_MANIFEST.md`) or the prepared Production demo school once the Owner approves it.

Roles in the room: **Presenter** (speaks), **Driver 1** (Web), **Operator** (Desktop at the station). Status of the physical part for this release: **NOT VERIFIED** — see `DEFENSE_DEMO_FALLBACK.md`.

## Part A — Student, Blockly Level 1 (≈3 min) — actor: Student L1, Web
| # | Screen | Action | Expected | Say |
|---|---|---|---|---|
| A1 | Login | Sign in as Student Level 1 | My Learning shows the practical course | "A student only needs a browser." |
| A2 | My Learning → course | Open "Blockly 1 — Wave the Arm and Return Home" | Lab with toolbox, workspace, **Generated Python (read-only)**, Digital Twin | "Level 1: blocks. The blocks generate real Python." |
| A3 | Blockly Lab | Drag *move joint* under the starter blocks; set joint, degrees, seconds | The Python panel updates line by line | "Same `robot.*` calls the Python level uses." |
| A4 | Blockly Lab | Click **Run & Evaluate** once | Twin opens, status Queued → Simulating → Completed; arm moves by itself; Evaluation card shows PASS (MuJoCo) | "One click: the real MuJoCo physics runs; PASS/FAIL is the simulation's verdict. Nothing touches a robot." |
| A5 | Blockly Lab | Click **Submit to assignment** | "Submitted" note | "Submitting freezes this exact program." |

## Part B — Student, Python Level 2 (≈3 min) — actor: Student L2, Web
| # | Screen | Action | Expected | Say |
|---|---|---|---|---|
| B1 | My Learning | Open "Python 1 — Two-Joint Pose" | Description (left), editor over Twin, console | "Level 2: the same ideas as code." |
| B2 | Editor | Show highlighting; type `robot.` | Autocomplete lists `home, move_joint, open_gripper, close_gripper, wait` | "Syntax highlighting and suggestions for the robot API." |
| B3 | Editor | Edit starter: change an angle or add `robot.move_joint("wrist_flex", -20, 2)` | | Only these five calls exist; do not invent others |
| B4 | Editor | **Run & Evaluate** | Twin plays automatically; Evaluation PASS | "Run is not Submit." |
| B5 | Editor | **Submit to assignment** | Submitted | |

## Part C — Instructor on Web (≈3 min) — actor: Instructor
| # | Screen | Action | Expected | Say |
|---|---|---|---|---|
| C1 | Login → Teaching → My Classes | Open Level 2 classroom → Submissions → the Python submission | Frozen source, MuJoCo evidence with replay | "The instructor sees exactly what the student ran." |
| C2 | Grading panel | Score the rubric, write feedback, **Release grade** | Grade released | "Grading is independent of the robot." |
| C3 | Lab Session | Start a Lab Session for the classroom and the demo robot (if not yet open) | Session active | "Reserves the robot for this class." |
| C4 | Physical Robot Demonstration card | **Review & Approve** → dialog | Summary (student, assignment, language, MuJoCo verdict, hash), robot list, "Fake Follower / Simulation Run" selected by default | "The dialog only asks the server for a request." |
| C5 | Dialog | Choose the robot; **Approve for Simulation Run** (or, only if the Owner enabled it and the room agrees, Real SO-101 with the explicit confirmation) | Status "Approved — waiting for the Operator at the Edge device"; card shows `View Details` | "Approval stores an immutable snapshot. It does not start anything. It expires in 10 minutes." |

## Part D — Operator on Desktop (≈4 min) — actor: Operator, station PC
Do C5 immediately before D1 (the approval lasts 600 s).
| # | Screen | Action | Expected | Say |
|---|---|---|---|---|
| D1 | Desktop → Operator login | Sign in with the Operator account | Operator mode; Student accounts are refused | "Only an authorised operator works here." |
| D2 | Approved Programs | Open the list | The approved program appears with student, assignment, robot | "The Edge runtime fetched it from the same server." |
| D3 | Program detail | Check robot and submission; **Preflight** | Preflight passes (hash verified, plan valid, Edge ready) | "Plan hash is re-checked here." |
| D4 | Confirm | Operator confirms; **Start** | Status Running; STOP visible | "A human confirms. STOP is always one click." |
| D5 | Result | Wait for completion | Completed; steps done; `fake-follower` label for local runs | "Result goes back to the server." |
| D6 | Web (Student L2 → My Learning → the assignment) | Reload | "Physical demonstration" shows the result (practice run or real robot as labelled) | "The student follows the outcome on the Web." |

## Evidence to show on request
`FINAL_RELEASE_2026-12-09/ui5-shots/*`, `docs/acceptance/QA1_WEB_DESKTOP_FAKE_FOLLOWER_2026-12-09.md`, the Release V2 report.

## What not to say
- Do not say "the robot ran" for a fake-follower run. Do not call approval "start". Do not say VLA is part of this flow (see `VLA_DEMO_GUIDE.md`).
