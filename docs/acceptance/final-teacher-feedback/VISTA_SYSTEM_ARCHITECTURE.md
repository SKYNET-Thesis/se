# VISTA — system architecture (as implemented)

Status vocabulary: IMPLEMENTED · LOCAL-TESTED · CI-GREEN · MERGED · DEPLOYED · NOT VERIFIED · BLOCKED. Every box below exists in the repository at the commit of this document; nothing is drawn that is not built.
Frozen decisions (Post-Review Master Plan AD-1…AD-10): Student = Web only; Operator = Desktop only; one simulation pipeline; **Grading ≠ Physical Approval**; **Simulation Edge ≠ Physical Edge**.

## 1. System context

```mermaid
flowchart LR
  S[Student<br/>browser] -->|HTTPS| W[Web LMS<br/>React/Vite/TS]
  I[Instructor<br/>browser] -->|HTTPS| W
  A[School Admin<br/>browser] -->|HTTPS| W
  O[Operator<br/>VISTA Desktop, Ubuntu] -->|HTTPS, robot.control| API
  W -->|REST + Supabase JWT| API[Education API<br/>NestJS + Prisma]
  API --> DB[(PostgreSQL<br/>Supabase)]
  API --- AUTH[Supabase Auth]
  W --- AUTH
  O --- AUTH
  SE[Simulation Edge Agent<br/>Python, MuJoCo] -->|device-signed JWT, polls| API
  O -->|spawns, local only| PE[Physical Edge runtime<br/>vista_edge --run]
  PE -->|serial, one owner| R[SO-101 Follower<br/>Leader for teleop]
  PE -->|result, heartbeat, telemetry| O
  O -->|claim / heartbeat / result| API
```

## 2. Containers

```mermaid
flowchart TB
  subgraph Cloud[Cloud]
    WEB[Web LMS<br/>React SPA] -->|REST| API[Education API<br/>NestJS]
    API --> DB[(PostgreSQL<br/>Supabase)]
    API --> S3[(S3 media)]
    API --> AUTH[Supabase Auth]
    API -.->|optional, flag VISTA_TWIN_ENABLED| TW[Digital Twin service]
  end
  subgraph Sim[Simulation station]
    SE[Simulation Edge Agent] --> SBX[sandboxed student Python] --> MJ[MuJoCo]
  end
  subgraph Op[Operator computer]
    DESK[VISTA Desktop<br/>Electron] -->|spawns| PE[Physical Edge runtime]
    DESK -->|spawns, offline inference| VLA[VLA worker<br/>Python, SmolVLA]
    PE -->|serial| ARM[SO-101]
  end
  SE -->|device token, poll| API
  DESK -->|Operator JWT| API
  PE -->|device token| API
  VLA -.->|model download only, on Import| HF[Hugging Face]
```

| Container | Code | Responsibility | Talks to |
|---|---|---|---|
| Web LMS | `web/robot-edu` | Student learning, Blockly/Python labs, Run & Evaluate, Digital Twin, Submit; Instructor review/grade/approve/reject; School Admin; course authoring, import/export; Notification Center; AI Models page | Education API, Supabase Auth |
| Education API | `services/education-api` | AuthN/AuthZ (Supabase JWT + memberships/permissions), organisations, classrooms, courses, assignments, submissions (immutable), grading, Lab Sessions, Python Lab jobs, robot execution approvals/queue, device identity, AI model registry, notifications | PostgreSQL, Supabase, S3 media |
| Database | `database/migrations`, `prisma` | 103 public tables, RLS on 61; the migration stream D…AC is the schema source of truth | — |
| Simulation Edge Agent | `edge/ubuntu-agent/vista_edge` (`agent run`) | Polls `/devices/me/python-jobs/claim`, runs the student Python in a sandboxed child, simulates in **MuJoCo**, returns trajectory, final pose, evaluation inputs | Education API (device auth) |
| VISTA Desktop | repo `leduc121/vista_lab` (Electron) | Operator login, Robot Programs (approved queue), Robot Setup, AI Models (school registry + VLA Model Demo), execution monitor with Digital Twin, history | Education API, Physical Edge runtime (child process) |
| Physical Edge runtime | `edge/ubuntu-agent/vista_edge/robot_execution.py` (`--run`) | Verifies plan hash, preflight, executes on the SO-101 follower, emits telemetry `vista.so101.telemetry.v1`, STOP | Serial port (single owner), Desktop (stdout JSON) |

**Simulation Edge ≠ Physical Edge.** Both share the plan validator (`vista_edge.plan`), but: the Simulation Edge never opens a serial port and answers `python_lab_jobs`; the Physical runtime is started only by the Desktop after the Operator confirmed an approved execution and answers `python_robot_executions`. The tables, API routes, device bindings and process lifecycles are separate.

## 3. Components of the Education API (modules in `services/education-api/src/modules`)

Arrows are real imports between module folders.

```mermaid
flowchart LR
  subgraph API[Education API]
    ID[identity<br/>guard, current user]
    ADM[education-admin<br/>orgs, users, robots, AI registry]
    LRN[learning<br/>courses, classrooms, submissions,<br/>grading, Lab Sessions, import/export]
    PY[python-lab<br/>jobs, Edge routes, robot-execution]
    DEV[devices<br/>enrolment, device token]
    NOT[notifications]
    MET[metadata]
    SUP[support]
    RT[runtime]
    HS[health, status]
  end
  ADM --> ID & LRN & NOT
  LRN --> ID & NOT & PY
  PY --> ID & LRN & DEV & NOT
  DEV --> ID & LRN & NOT
  ID --> ADM
  NOT --> ID
  MET --> ID & LRN
  SUP --> ID & LRN & DEV
  RT --> ID
```

Notification Center: its tables come from the staged migration `20261212_ac_notifications.sql`, which is **not** in the migration manifest; until it is applied the API answers 503 `NOTIFICATIONS_NOT_AVAILABLE`.

## 4. Component view of Web LMS

Pages: `Practice`, `PythonLab`, `BlocklyLab`, `StudentAssignmentDetail`, `SimulationResult`, instructor submission pages, `AiRegistry`, authoring. Shared: `PythonEditor` (CodeMirror: Bluloco Light theme, `robot.*` autocomplete from the real API list, format, diagnostics), `blocklyToPython` (golden-tested generator), `RobotExecutionPanel` (Approve/Reject/Revoke, eligibility), `PhysicalDemonstration` (student read-only), Notification Center.

## 5. Digital Twin and telemetry

Three separate things are called "Digital Twin"; only the second and third ever show a physical arm.

```mermaid
flowchart LR
  subgraph A[1. Simulation playback - Web]
    MJ[MuJoCo on Simulation Edge] -->|trajectory in the job result| API[(Education API)] --> PB[Browser plays the trajectory]
  end
  subgraph B[2. Execution monitor - Desktop, local]
    EX[Physical Edge executor] -->|measured + commanded, vista.so101.telemetry.v1, max 10 Hz, stdout| DT[Desktop 3D SO-101]
  end
  subgraph C[3. Cloud Twin - optional]
    IOT[Signed Edge/IoT telemetry] --> FW[IoT feedback worker] -->|private network| TS[Digital Twin service] -->|scoped WebSocket| V[Web viewer]
  end
```

| | Source of the pose | Stored | Enabled |
|---|---|---|---|
| 1 | Simulation only | trajectory inside the job result | always |
| 2 | Follower readings the executor already takes (fake follower: the software model) | Desktop memory, current/last run only; never uploaded | with an execution |
| 3 | Signed scope + the single follower owner | see `services/digital-twin/README.md` | only with `VISTA_TWIN_ENABLED`; **Production state NOT VERIFIED** |

## 6. VLA Model Demo (Desktop only)

Operator screen → main process → `vla/vla_demo.py` in its own Python environment: import a SmolVLA checkpoint from Hugging Face, then prompt + recorded sample observation → predicted actions, shown on screen. No connection to the Edge, the API, the serial port or the simulator. Details: `vla/README.md` in the Desktop repository.

## 7. Simulation vs Physical — what each path may do

| | Simulation (Run & Evaluate) | Physical execution |
|---|---|---|
| Trigger | Student presses Run & Evaluate | Instructor approval (separate from grade) **and** Operator confirmation at the Desktop |
| Table | `python_lab_jobs` | `python_robot_executions` |
| Runs on | Simulation Edge, MuJoCo | Physical Edge on the Desktop machine, follower SO-101 |
| Evaluation | PASS/FAIL only from engine `mujoco`; else NOT_EVALUATED | Never overwrites the grade; result stored as COMPLETED/FAILED/STOPPED |
| Needs | Edge online | Lab Session, entitlement, allocation, approval, one claimed/running per robot |
| Verified here | CI + local E2E with real MuJoCo | **BLOCKED** until the Owner runs the hardware checklist |

Sources of truth: `docs/acceptance/final-teacher-completion/` (checklist, physical acceptance), `docs/defense/*` (earlier architecture write-ups).
