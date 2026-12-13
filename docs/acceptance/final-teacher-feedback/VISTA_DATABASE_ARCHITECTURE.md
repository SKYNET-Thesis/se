# VISTA — database architecture (introspected)

Introspected from a disposable PostgreSQL 17 bootstrapped from baseline + manifest (24 migrations before AC, 25 with AC): **103 public tables**, RLS enabled on 61, runtime role `vista_app_runtime` (no PUBLIC/anon/authenticated grants on the WF-03 and AI-model tables). The foreign keys below were read from `pg_constraint`, not typed from memory.

```mermaid
erDiagram
  organizations ||--o{ memberships : has
  users ||--o{ memberships : holds
  roles ||--o{ memberships : grants
  organizations ||--o{ learning_classrooms : owns
  learning_course_offerings ||--o{ learning_classrooms : offered_as
  learning_classrooms ||--o{ learning_classroom_members : enrols
  users ||--o{ learning_classroom_members : is
  memberships ||--o{ learning_classroom_members : via
  learning_courses ||--o{ learning_lessons : contains
  learning_lessons ||--o{ learning_assignments : has
  learning_assignments ||--o{ learning_classroom_assignments : delivered_as
  learning_classrooms ||--o{ learning_classroom_assignments : receives
  learning_classroom_assignments ||--o{ learning_assignment_attempts : attempted_in
  users ||--o{ learning_assignment_attempts : learner
  learning_assignment_attempts ||--o{ learning_submissions : submits
  learning_assignments ||--o{ learning_submissions : for
  learning_programs ||--o{ learning_program_versions : versions
  learning_program_versions ||--o{ learning_submissions : frozen_as
  learning_submissions ||--o{ learning_assessments : graded_by
  users ||--o{ python_lab_jobs : runs
  learning_classrooms ||--o{ python_lab_jobs : in
  robot_devices ||--o{ python_lab_jobs : claims
  organizations ||--o{ robots : owns
  robots ||--o{ robot_devices : bound_to
  robots ||--o{ org_entitlements : entitled
  robots ||--o{ learning_classroom_robot_allocations : allocated
  learning_classrooms ||--o{ learning_classroom_robot_allocations : uses
  learning_classrooms ||--o{ classroom_lab_sessions : reserves
  robots ||--o{ classroom_lab_sessions : reserved
  learning_submissions ||--o{ python_robot_executions : approved_as
  classroom_lab_sessions ||--o{ python_robot_executions : within
  robots ||--o{ python_robot_executions : runs_on
  robot_devices ||--o{ python_robot_executions : claimed_by
  users ||--o{ python_robot_executions : approver_and_student
  organizations ||--o{ school_ai_models : registers
```

## Key tables and invariants

| Table | Invariant (enforced where) |
|---|---|
| `learning_submissions` | Immutable once submitted/reviewed (trigger `guard_learning_submission_attempt`, migration J); carries `submitted_workspace` (language, jobId, **sourceSha256**, source) and `submitted_program`; `program_version_id` pins the version; one row per attempt (`attempt_id`) |
| `learning_assessments` / attempts | Grade and release are stored separately from execution; `grading_released_by` on the attempt |
| `python_lab_jobs` | The simulation job behind a submission (state, result JSON with `simulation.engine`, `source_sha256`, idempotency key) |
| `classroom_lab_sessions` | One open reservation per robot (partial unique index, migration S); `expires_at` bounds everything approved inside it |
| `python_robot_executions` | `plan` + `plan_sha256` frozen at approval; state ∈ APPROVED, CLAIMED, RUNNING, COMPLETED, FAILED, STOPPED, TIMED_OUT, CANCELLED; **one CLAIMED/RUNNING row per robot** (`ux_python_robot_executions_one_active_per_robot`, migration AC — before AC: one APPROVED/CLAIMED/RUNNING); queue index `(robot_id, created_at, id) WHERE state='APPROVED'`; a rejected decision is a CANCELLED row with `result_code='REJECTED_BY_INSTRUCTOR'` |
| `robot_devices` | One device ↔ at most one robot; a device sees executions of its own robot only |
| `school_ai_models` | `active` requires `status='READY'` (CHECK); metadata only |

Migration AC (index-only, not applied to Production): see `database/migrations/20261213_ac_robot_execution_queue.sql`, scope `AC` in `database/release-scopes.json`, verifier `scripts/verify_production_release_ac.py`.
