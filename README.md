# VISTA — Robotics & AI Education Platform

> SEP490 Capstone · FA26SE183 · SKYNET-Thesis · **Status: release candidate (not yet deployed to Production)**

VISTA teaches robotics to secondary and high-school learners. Students program an SO-101 robot arm in **Blockly (Level 1)** and then **Python (Level 2)** in the browser, see the program run in a **MuJoCo** simulation with a Digital Twin, and submit it. Instructors grade the work and — as a separate step — approve a program for a **supervised demonstration on the physical robot**, which an authorised Operator runs from the **VISTA Lab Station** desktop app.

**Students use the web only. Only an Operator (a signed-in staff member with `robot.control`) can start a physical run.**

## Key features

- **Learning platform:** courses → modules → lessons → activities, quizzes, assignments, classrooms and offerings, per-school tenancy and role-based access (system admin, school admin, instructor, student).
- **Blockly → Python → MuJoCo:** blocks generate the same `robot.*` Python program; *Run & Evaluate* runs it in the sandboxed MuJoCo Edge and replays it in the Digital Twin with an honest PASS / FAIL / NOT_EVALUATED verdict. A wrong program never shows PASS; a submission is immutable.
- **Instructor review:** frozen submission snapshot, simulation evidence, grading and release; **physical approval is separate from grading**.
- **Course management:** course export/import (`vista-course-package` JSON), Excel course-template import, account creation with one-time temporary passwords.
- **Desktop Operator station:** operator login, approved programs, preflight, run, STOP, Station/Robot binding, device-token reuse and a durable result outbox so a result survives an API outage.

## Screenshots

Captured from the release-candidate build on an isolated stack with synthetic data.

| | |
|---|---|
| ![Student — My Learning](docs/readme/student-my-learning.png) **Student dashboard** | ![Blockly Lab](docs/readme/blockly-lab.png) **Blockly Lab** — generated Python, MuJoCo replay, PASS |
| ![Python Lab](docs/readme/python-lab.png) **Python Lab** — Run & Evaluate on MuJoCo | ![Instructor approval](docs/readme/instructor-approval-modal.png) **Instructor review** — physical approval opens in a dialog; an Operator still starts it |
| ![Course management](docs/readme/course-management.png) **Course management** — import / export | ![Desktop Operator](docs/readme/desktop-operator.png) **VISTA Lab Station** — Operator sign-in |

## Architecture

```mermaid
flowchart LR
  S[Student · Web] -->|Run & Evaluate| API[Education API · NestJS]
  I[Instructor · Web] -->|grade / approve| API
  API <--> DB[(PostgreSQL)]
  EDGE[Edge · MuJoCo sandbox] -->|poll jobs, results| API
  OP[Operator · Lab Station] -->|approved programs| API
  OP --> RUN[vista_edge.robot_execution] -->|claim · heartbeat · result| API
  RUN --> ROBOT[SO-101 follower / fake follower]
```

Simulation (`python_lab_jobs`, MuJoCo Edge) and physical execution (`python_robot_executions`, Operator only) are separate paths. Backend authorization is authoritative; hiding a menu item is never the control.

## Tech stack

Web: React, TypeScript, Vite, Blockly, CodeMirror · API: NestJS, Prisma, PostgreSQL · Auth: Supabase Auth (JWT) and Ed25519 device identities · Edge: Python, MuJoCo, bubblewrap sandbox · Desktop: Electron.

## Getting started

```bash
# API (needs a disposable local PostgreSQL; never point tests at Production)
cd services/education-api && npm ci && npx prisma generate && npm run build
# Web
cd web/robot-edu && npm ci && npm run dev
# Edge (simulation) — see edge/ubuntu-agent/README.md
cd edge/ubuntu-agent && python3 -m unittest discover -s tests
```

Read first: [`AGENTS.md`](AGENTS.md), [`docs/operations/VISTA_PROJECT_CONTEXT.md`](docs/operations/VISTA_PROJECT_CONTEXT.md), [`docs/operations/DATABASE_MIGRATION_STATUS.md`](docs/operations/DATABASE_MIGRATION_STATUS.md). Database migrations are applied through the documented release process only.

## Documentation

- Operations: [`docs/operations/`](docs/operations/) · Edge runbook: [`EDGE_OPERATIONS_RUNBOOK.md`](docs/operations/EDGE_OPERATIONS_RUNBOOK.md)
- Acceptance evidence: [`docs/acceptance/`](docs/acceptance/) (`closure`, `rel1`, `edge-auth1`)
- Course content: [`docs/operations/COURSE_PACKAGE_FORMAT.md`](docs/operations/COURSE_PACKAGE_FORMAT.md), [`COURSE_TEMPLATE_IMPORT.md`](docs/operations/COURSE_TEMPLATE_IMPORT.md)
- Physical robot: [`SO101_PHYSICAL_TEST_RUNBOOK.md`](SO101_PHYSICAL_TEST_RUNBOOK.md)
- Previous project handoff (1 Nov 2026): [`docs/PROJECT_HANDOFF_README_20261101.md`](docs/PROJECT_HANDOFF_README_20261101.md)

## Development / release status

Code complete and tested on an isolated stack; **not deployed**. Physical SO-101 execution is acceptance-tested with a fake follower only; real-robot acceptance is a separate, supervised step. Deferred: UI redesign, VLA, server-side late-result audit (needs a schema change, awaiting Owner design approval).
