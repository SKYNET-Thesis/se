# Defense demo script — Web LMS → Desktop Lab Station → API/DB → Blockly → MuJoCo → Python → Submit → Grade → Approve → Operator → robot → Student result

Supervisor feedback 3. The Student uses the Web only. Approval is **not** "start robot": the Operator at the Desktop starts it.
Total target time: 15–17 minutes (orientation 2, main flow 12–14, separate VLA introduction 3). Use the local dataset (`DEFENSE_DEMO_DATA_MANIFEST.md`) or the prepared Production demo school once the Owner approves it.

Main demo order (fixed): **Web LMS → Desktop Lab Station → API/DB connection → Blockly → MuJoCo → Python L2 → Submit → Grading → Approval → Desktop Operator → robot demonstration → Student result.**

Roles in the room: **Presenter** (speaks), **Driver 1** (Web), **Operator** (Desktop at the station). Status of the physical part for this release: **NOT VERIFIED** — see `DEFENSE_DEMO_FALLBACK.md`.

## Part 0 — Orientation (≈2 min) — actor: Presenter
| # | Screen | Action | Say |
|---|---|---|---|
| 0.1 | Web LMS | Show the course list and "My Learning" | "Application 1: everything a student does is in the browser." |
| 0.2 | Desktop Lab Station | Show the Operator login screen (do not log in yet) | "Application 2: only an authorised operator at the robot PC. Students cannot sign in here." |
| 0.3 | Architecture slide (team-made) | Point to Education API + PostgreSQL in the middle | "Both applications talk to the same API and database. No files are copied between them." (`DEFENSE_ARCHITECTURE_EXPLANATION.md`) |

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

## Part E — VLA introduction (separate, ≈3 min) — actor: Presenter. **Not part of the flow above and not accepted as complete**
Use `VLA_DEMO_GUIDE.md` and `EVO1_VLA_INTEGRATION_REPORT.md`. Say, in this order:
1. **External model:** Evo-1 (upstream MIT code) is an external research VLA. VISTA did not train it.
2. **Imported checkpoint:** a school administrator registers it under *School Admin → AI Models* (metadata + SHA-256 attestation; the checkpoint stays in the runtime's store). Show the registry screen: Registered → Validated → Ready/Active.
3. **Inference architecture:** prompt (+ camera images) → external inference runtime → action chunk → adapter → Edge plan validator → Instructor approval → Desktop Operator. The Web and the API never send a model's output to a robot.
4. **Integration level:** registry and prompt screen exist; the prompt screen answers `UNAVAILABLE / BLOCKED` on purpose.
5. **Verified:** checkpoint checksum equals the pin; model loads; real inference ran once on CPU with synthetic input (≈31 s per chunk).
6. **Limits (say them yourself):** action units/absolute-vs-relative unresolved, no calibration, no camera pipeline, checkpoint licence not stated, nothing decoded, no simulation, no Desktop/Edge integration, **no physical run**. Questions to the authors: `EVO1_UPSTREAM_MAINTAINER_QUESTIONS.md`.
Never present Prompt-to-Program scripts or the scripted baseline as VLA.

## Evidence to show on request
`DESKTOP_ELECTRON_E2E_2026-12-10.md` (packaged Desktop 0.3.7, fake follower, 2/2), `FEEDBACK_COMPLETION_2026-12-10/rehearsal/d1…d5`, `FINAL_RELEASE_2026-12-09/ui5-shots/*`, `docs/acceptance/QA1_WEB_DESKTOP_FAKE_FOLLOWER_2026-12-09.md`, the Release V2 report.

## What not to say
- Do not say "the robot ran" for a fake-follower run. Do not call approval "start". Do not say VLA is part of this flow (see `VLA_DEMO_GUIDE.md`).
