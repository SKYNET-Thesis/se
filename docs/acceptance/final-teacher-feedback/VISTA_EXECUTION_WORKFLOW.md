# VISTA — execution workflows (sequence diagrams)

## 1. Student learning and simulation

```mermaid
sequenceDiagram
  actor S as Student
  participant W as Web LMS
  participant API as Education API
  participant E as Simulation Edge (MuJoCo)
  S->>W: Blockly or Python (workspace chosen by the assignment)
  Note over W: Blockly L1 generates Python with robot.* (golden-tested)
  S->>W: Run & Evaluate
  W->>API: create ONE job (idempotency key)
  API-->>W: QUEUED
  E->>API: claim job (device token)
  E->>E: validate -> MuJoCo simulate
  E->>API: result: trajectory, final pose, engine, reports
  API-->>W: COMPLETED/FAILED/TIMED_OUT
  W->>W: Digital Twin plays the trajectory automatically
  W->>S: Evaluation PASS/FAIL (engine mujoco only) or NOT_EVALUATED
  S->>W: Submit (separate action)
  W->>API: freeze source, source hash, plan hash, job id, result (version n)
```

## 2. Instructor grading and approval

```mermaid
sequenceDiagram
  actor T as Instructor
  participant W as Web LMS
  participant API as Education API
  T->>W: Classroom > Submissions (all students)
  T->>W: Review source + simulation + history
  T->>API: grade, feedback, release (assessment)
  Note over API: a grade never creates an approval
  T->>API: start Lab Session (robot, minutes)
  T->>API: GET eligibility (reasons if not eligible)
  alt approve
    T->>API: POST robot-executions {robotId}
    API->>API: snapshot plan + SHA-256; state APPROVED; valid until the session ends
  else reject
    T->>API: POST robot-executions/reject
    API->>API: CANCELLED / REJECTED_BY_INSTRUCTOR (not queued)
  end
  T->>API: revoke (stop) while still APPROVED -> CANCELLED
```

## 3. Operator execution (Desktop)

```mermaid
sequenceDiagram
  actor O as Operator
  participant D as VISTA Desktop
  participant API as Education API
  participant P as Physical Edge runtime
  participant R as SO-101 follower
  O->>D: Operator login (robot.control)
  D->>API: GET /devices/me/robot-executions (all pages)
  API-->>D: every APPROVED of this robot, active Lab Session
  O->>D: search/filter, select ONE program
  D->>D: show student, assignment, submission, source, hash; verify hash; preflight
  O->>D: Confirm (physical: at the robot, hand on the power switch)
  D->>API: claim (ROBOT_BUSY if another is claimed/running)
  D->>P: spawn --run (VISTA_EXECUTION_TELEMETRY=1)
  P->>R: execute plan (single serial owner), measured telemetry
  P-->>D: telemetry frames (measured vs commanded)
  D->>API: heartbeat (stop flag), result COMPLETED/FAILED/STOPPED
  API-->>API: student + instructor see the result; grade untouched
```
Nothing starts the next program: the Operator picks each one.

## 4. Simulation versus physical (architecture)

```mermaid
flowchart TB
  subgraph Sim[Simulation path]
    J[python_lab_jobs] --> SE[Simulation Edge] --> MJ[MuJoCo] --> TR[trajectory + evaluation]
  end
  subgraph Phys[Physical path]
    G[Instructor approval] --> Q[python_robot_executions APPROVED] --> D2[Desktop queue] --> OC[Operator confirm] --> PE[Physical Edge] --> SO[SO-101]
  end
  TR -. required evidence for .-> G
  TR -. never substitutes .-> SO
```
A passing simulation never authorises the real robot; a physical run never changes the grade.
