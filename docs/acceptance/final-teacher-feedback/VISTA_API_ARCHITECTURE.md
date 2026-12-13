# VISTA — API architecture (routes read from the controllers)

Base path `/api/v1`. Humans authenticate with a Supabase JWT (`SupabaseAuthGuard`); Edge devices with a device-signed token (`DeviceAuthGuard`: challenge → signature → 15-min access token). Authorization is re-read from the database on each call (memberships, classroom role, permissions, device binding).

## Counts (controller decorators)
learning 207 routes · education-admin 77 · metadata 47 · python-lab 23 · support 18 · devices 13 · identity 5 · notifications 4 · health 3 · runtime 2 · status 1.

## Student → Instructor → Operator path

| Step | Route | Actor | Notes |
|---|---|---|---|
| Run & Evaluate | `POST` Python Lab job (python-lab controller) | Student | exactly one job per click (idempotency key); never submits |
| Edge claims job | `POST /devices/me/python-jobs/claim`, `/:jobId/heartbeat`, `/progress`, `/result` | Simulation Edge | result carries trajectory, final pose, engine |
| Submit | `POST /me/attempts/:attemptId/submission` | Student | freezes source, hash, simulation result; new version on resubmit |
| Review | `GET /classrooms/:classroomId/submissions`, `GET /submissions/:id` | Instructor | all students of the classroom the Instructor teaches |
| Grade | `POST /submissions/:id/assessment`, `/feedback`, `POST /submissions/:id/release` | Instructor | grade ≠ approval |
| Lab Session | `POST /classrooms/:id/lab-sessions`, `/lab-sessions/:id/extend`, `/end`, `/stop-execution` | Instructor | reserves one robot for the class |
| Eligibility | `GET /submissions/:id/robot-executions/eligibility` | Instructor | real reasons (MuJoCo completed, student in class, session, robot) |
| **Approve** | `POST /submissions/:id/robot-executions` `{robotId, physical?}` | Instructor | snapshots plan + SHA-256; valid until the Lab Session ends; `ALREADY_APPROVED` if one is open |
| **Reject** | `POST /submissions/:id/robot-executions/reject` `{robotId}` | Instructor | recorded, never queued |
| Revoke / stop | `POST /robot-executions/:id/stop` | Instructor | cancels a waiting approval; asks a running one to stop |
| **Operator queue** | `GET /devices/me/robot-executions?limit&cursor&classroomId&labSessionId&q` → `{executions, nextCursor, total}` | Desktop (device) | all APPROVED of the device's robot with an active Lab Session; keyset paging |
| Claim | `POST /devices/me/robot-executions/:id/claim` | Desktop | after the Operator confirmed; `ROBOT_BUSY` if another program is claimed/running (it stays queued) |
| Heartbeat / result | `POST …/:id/heartbeat`, `…/:id/result` | Desktop | `stop` flag; final states COMPLETED/FAILED/STOPPED |
| Student view | `GET /me/robot-executions`, `GET /submissions/:id/robot-executions` | Student | sanitized shape |

## Course import/export
`GET /admin/courses/:courseId/export` · `POST /admin/courses/import/preview` · `POST /admin/courses/import` · `GET /admin/courses/import/template` · `POST /admin/courses/import/xlsx`.

## AI models
`GET /education-admin/ai-model-catalog`, `GET/POST /education-admin/organizations/:id/ai-models`, `…/:id/validate|activate|disable|proposals`; Desktop reads the school registry.

## Error codes the Operator/Instructor UIs rely on
`LAB_SESSION_REQUIRED`, `ALREADY_APPROVED`, `ROBOT_BUSY`, `NOT_CLAIMABLE`, `PHYSICAL_EXECUTION_BLOCKED`, `PLAN_REJECTED`, `RESULT_INVALID`, simulation-evidence codes from `approvalProblems`.
