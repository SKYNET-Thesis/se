# Defense architecture explanation — two applications, one backend

Written for: the project team, to redraw the architecture slides themselves (Supervisor feedback 4). Every statement below is taken from the code of release `e3214bd` + Desktop `0.3.7`; where something is not implemented it says so.

## 1. Two applications

| | Application 1 — VISTA Web LMS | Application 2 — VISTA Lab Station (Desktop) |
|---|---|---|
| Who | Student, Instructor, School Administrator, System Administrator | Operator (an Instructor/School Administrator account that also holds the `robot.control` permission) |
| Runs | In a browser (React + Vite) | On the robot station PC (Electron) with a bundled-separately Edge runtime (Python) |
| Does | Courses and lessons, Blockly (Level 1) and Python (Level 2) labs, MuJoCo simulation with Digital Twin, submission, grading, quizzes, account and course management, **approval** of a program for a robot demonstration | Operator sign-in, station and robot setup, list of **approved** programs, preflight, Operator confirmation, execution on the SO-101 follower, STOP, result reporting |
| Student | The only place a Student works | A Student never signs in here (Operator login refuses Student accounts) |

## 2. How they communicate: the server, not files

The two applications never exchange files with each other. Both speak HTTPS to the **same Education API**, which owns the **same PostgreSQL database**.

```mermaid
flowchart LR
  subgraph Web["Application 1: Web LMS (browser)"]
    S[Student] --> B[Blockly Lab L1 / Python Lab L2]
    I[Instructor] --> R[Review, grade, Approve dialog]
  end
  B -->|"POST /me/python-jobs (run & evaluate)"| API
  B -->|submit frozen program| API
  R -->|"POST /submissions/:id/robot-executions (approve)"| API
  API[(Education API<br/>NestJS)] <--> DB[(PostgreSQL<br/>RLS, immutable snapshots)]
  API -->|"claim simulation job, result + trajectory"| SIM
  SIM["Simulation Edge agent<br/>vista_edge + MuJoCo sandbox"] -->|device-key auth| API
  subgraph Desk["Application 2: Lab Station Desktop (robot PC)"]
    O[Operator] --> D[Approved Programs, Preflight, Confirm]
    D --> E["Edge runtime<br/>vista_edge.robot_execution"]
  end
  D -->|Operator sign-in| API
  E -->|"GET /devices/me/robot-executions, claim, heartbeat, result"| API
  E --> F[SO-101 follower]
  API -->|"GET /me/robot-executions (sanitised)"| S
```

Reading the picture left to right:
1. **Simulate (Web).** "Run & Evaluate" creates a job in the database. A simulation Edge agent (authenticated by a device key, not by a user) claims it, runs MuJoCo in a sandbox and posts the trajectory back. The Web polls the job and plays the Digital Twin automatically.
2. **Submit (Web).** Submitting freezes the exact source, its SHA-256 and the validated plan into an immutable submission row.
3. **Grade and approve (Web).** Grading and robot approval are separate steps. Approving creates a `python_robot_executions` row in state `APPROVED` holding an immutable copy of the plan and its hash, valid for 600 s, only for a student still in the class, a MuJoCo-verified run, and an active Lab Session.
4. **Execute (Desktop).** The Operator signs in; the Edge runtime (device identity) lists the `APPROVED` executions of its school, verifies the plan hash, the Operator confirms, the Edge claims it (one claim wins), runs it, sends heartbeats and the result. Result delivery survives an API outage (durable outbox).
5. **See the result (Web).** The Student reads a sanitised view (state, practice-run flag, steps). Serial numbers, device ids and plan hashes are never sent to a Student.

## 3. Three different mechanisms — do not mix them up

| Mechanism | What moves | How | Files? |
|---|---|---|---|
| **Course export / import** | Course content: modules, lessons, quizzes and question versions, rubrics, practical templates | `GET admin/courses/:id/export` → `vista-course-package` JSON; `POST admin/courses/import/preview` then `.../import` (draft course, atomic); `.../import/xlsx` converts the Excel course template to the same package first | Yes — a JSON/XLSX file the administrator moves by hand. No student data, no programs, no robots |
| **Program submission** | One student's program (Blockly workspace + generated Python + simulation evidence) | Database rows created through the API at Submit; immutable afterwards | No |
| **Approved execution delivery** | One instructor-approved program snapshot for one robot | The Desktop's Edge runtime polls the API with its device identity | No |

"Export/import" in the supervisor's feedback therefore means mechanism 1 (content between schools/environments). Moving a student's program from Web to Desktop is mechanism 3, and it goes through the shared server.

## 4. What the integrity fields mean

- **Source hash (`sourceSha256`)**: SHA-256 of the exact Python that ran in MuJoCo; stored with the submission.
- **Plan hash (`plan_sha256`)**: SHA-256 of the robot plan snapshot copied at approval. The Edge refuses to run a plan whose hash does not match.
- **Approval**: the Instructor's decision; it only creates the `APPROVED` request.
- **Device claim**: the Edge's atomic take of the request; a second device cannot claim it.
- **Operator confirmation**: a human at the robot station; there is no Start button in the Web.
- **Result**: `COMPLETED / FAILED / STOPPED / TIMED_OUT`; first result wins.

## 5. Limits to state honestly
- Edge ships separately from the Desktop package (the Desktop points to an installed Edge release).
- Physical execution of this release on the SO-101 is **not verified** (fake-follower E2E only).
- The simulation Edge agent must be running somewhere for "Run & Evaluate" to work; the Web shows when none is online.

## Addendum (2026-12-10): AI model registry and VLA path
- Web LMS gained **School Admin → AI Models**: a registry (`school_ai_models`) of catalogue models per school. It is metadata only; checkpoints are not stored in the database and nothing is executed by the Web.
- The VLA path is: prompt (+ images) → external runtime running Evo-1 → action chunk → adapter → Edge plan validator → Instructor approval → Desktop Operator → execution. The server and Web never send a model output to a motor. Today the chain stops at the validator because the model's action units are not degrees (see `EVO1_VLA_INTEGRATION_REPORT.md`).

## Addendum 2 (2026-12-10): device binding and what the Desktop E2E proved
- **Device binding.** An Edge device belongs to a school and is bound to **one robot resource** when it is registered (`POST /education-admin/organizations/:org/devices {robotId}`, needs the school's entitlement for that robot). `GET /devices/me/robot-executions` returns only executions for the robot the device is bound to (SEC-1); an unbound or revoked device sees nothing (revoked → 401). The Desktop additionally checks the program's robot against its own Station Binding before it lets the Operator start.
- **Packaged Desktop 0.3.7 was driven end to end** (`DESKTOP_ELECTRON_E2E_2026-12-10.md`) on a disposable stack with the fake follower. This is evidence for the software chain, not for a physical robot.
- **AI integration level (one line for slides):** registry + prompt gate exist; inference, action decoding, simulation and Desktop/Edge integration for VLA do **not**.
