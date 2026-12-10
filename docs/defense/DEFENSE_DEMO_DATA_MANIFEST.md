# Defense demo data — manifest and provisioning

Status: **LOCAL DEMO DATA READY** (built and checked on a disposable stack, 2026-12-10).
**PRODUCTION DEMO DATA NOT VERIFIED** — nothing was created or read on Production.

## 1. What exists (local, reproducible)
One command builds it on a disposable loopback stack (PostgreSQL 17 on tmpfs, S3 stub, Education API on :3101; needs Docker, Node, Python, and the repo's local auth stub on :54323):

```
VISTA_E2E_JWKS_PORT=54323 node web/robot-edu/tests/e2e/local-jwks-server.mjs &   # local sign-in stub
scripts/defense_demo_local.sh up      # ~2 min; prints the dataset path /tmp/vista-defense-dataset.json
scripts/defense_demo_local.sh down    # removes containers and the dataset file
```

### Accounts (feedback 2.A) — rows only; no password is stored in Git or in this document
| Role in demo | Email (synthetic, `@vista.demo`) | Mechanism |
|---|---|---|
| System Administrator | defense-admin@vista.demo | system role |
| School Administrator | defense-school-admin@vista.demo | `school_admin` membership |
| Instructor | defense-instructor@vista.demo | `instructor` membership, teacher of all three classrooms |
| Student Level 1 | defense-student-l1@vista.demo | `student` membership, enrolled in Level 1 and Theory |
| Student Level 2 | defense-student-l2@vista.demo | `student` membership, enrolled in Level 2 and Theory |
| Desktop Operator | defense-operator@vista.demo | `school_admin` membership + permission `robot.control` |

Locally, sign-in uses the repo's auth stub (token minted per account). On Production, accounts are created through the account-management UI (ACC1: temporary password shown once, copied by the Owner), never by this script.

`robot.control` is **not seeded by the repository**. The local script grants it to the `school_admin` role of the disposable DB only. On Production the Owner must confirm who holds it (NOT VERIFIED).

### School, classrooms, courses (feedback 2.B–2.D)
| Item | Content |
|---|---|
| School | VISTA Demo School, with one SO-101 robot resource (simulation station) entitled to it |
| Classroom **Level 1 — Blockly** | practical course; delivered and **published**: Blockly 1 (wave, return home), Blockly 2 (gripper cycle) |
| Classroom **Level 2 — Python** | same practical course; published: Python 1 (two-joint pose), Python 2 (pick and place sequence) + the two Blockly practicals |
| Classroom **Theory** | theory course only; both students enrolled |
| Practical course | "Introduction to Robotics Programming — SO-101 Demo": 4 modules (Robot Fundamentals, Blockly Level 1, Python Level 2, Practical Robotics), 19 lessons, 1 quiz (6 questions), 4 practical templates with starter code, simulation criteria and rubric |
| Theory course | "Introduction to Robotics & AI — Theory": 3 modules (What is a robot, Simulation and safety, AI in robotics), 6 reading lessons, 3 quizzes (12 questions). No lab, no robot control |

The two courses are separate: no long theory text sits in the practical course. Content is only what VISTA implements: the five `robot.*` calls, the real joint names and limits. The theory course says plainly that VISTA ships no trained VLA model.

### Submissions (feedback 2.E) — three kinds, never mixed
| Kind | How it is produced | Where |
|---|---|---|
| Sample | not stored: the Student runs a prepared starter live | live demo |
| QA submission | produced by the automated end-to-end run (real Blockly drag-and-drop, real MuJoCo) | disposable stack only, discarded with it |
| Approved execution | created live by the Instructor in the demo (UI5 dialog) | `APPROVED` row; expires after 600 s, so it is made right before the Desktop part |

No execution of a physical robot is fabricated. Local runs use the **fake follower** and say so (`engine: fake-follower`, `physical: false`).

## 2. Check performed on 2026-12-10 (API level, disposable stack)
- Student L1 sees exactly the 2 Blockly assignments; Student L2 sees all 4 (Blockly + Python).
- All six accounts resolve through `/me` with the intended names.
- Idempotency was **not** re-run in this session (single run on a fresh DB). The existing seeds refuse to duplicate a course by title; the defense seed upserts by fixed id/code. A second run is on the checklist.
- The end-to-end chain (Blockly drag-and-drop → MuJoCo → submit → Instructor approval dialog → Desktop 0.3.7 → fake follower → Student result) was run on the same practical content in Release V2 (`web-closure` 4/4 and the packaged-Desktop run).
- Not re-run on this exact dataset: the full UI E2E (only data and sign-in were checked).

## 3. Production provisioning plan (needs Owner approval for every write)
| # | Step | By | Notes |
|---|---|---|---|
| 1 | Confirm release deployed (`/api/v1/version`) and whether DB scope AA (`python_robot_executions`) is applied | Owner | NOT VERIFIED today |
| 2 | Create school and accounts through the account-management UI (or the XLSX account import) | Owner | passwords: temporary, shown once, never written down |
| 3 | Export the two courses from the disposable stack: `GET admin/courses/:id/export` | Claude/Owner | JSON packages |
| 4 | Import both as drafts: `POST admin/courses/import/preview` → `import`; review in the Course Builder; publish | Owner | duplicate detection is built in |
| 5 | Offerings, classrooms, enrollments through the school UI | Owner | |
| 6 | Allocate the robot resource; grant `robot.control` to the Operator | Owner | physical flags stay as they are |
| 7 | Publish the practicals per classroom | Instructor | |
| 8 | Rehearse with a throw-away student submission; create the Lab Session and the approval only right before the demo | Instructor | |

Idempotency: step 4 refuses a duplicate package; steps 2, 5, 7 are idempotent by email/code. **Rollback/cleanup:** unpublish and archive the demo classrooms and offerings; deactivate the demo accounts through the account UI; the imported courses remain as drafts. Nothing is deleted from Production by this plan; a hard delete needs a separate Owner decision.

## Idempotency run (2026-12-10, disposable PG17, branch feat/final-feedback-vla-model-management)
Stack brought up with `scripts/defense_demo_local.sh up`, row counts taken, then `seed-defense-demo (identities)`, `seed-theory-demo`, `seed-practical-demo`, `seed-defense-demo (classes)` and the two classroom deliveries were run again. Counts before = after: organizations 1, users 6, courses 2, lessons 7, classrooms 3, classroom members 7, assignments 16, classroom assignments 8, questions 18. **LOCAL DEMO DATA READY and idempotent on the counted tables. PRODUCTION DEMO DATA NOT VERIFIED.** Stack torn down afterwards.
