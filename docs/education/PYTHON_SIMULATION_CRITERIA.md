# Python/Blockly simulation criteria (`simulationCriteria`)

A simulated run that finishes (`COMPLETED`) only proves the plan was valid and MuJoCo ran it without collision or tracking error.
Whether the student *solved the task* is decided by the server in `PythonLabService.result()` through `evaluatePythonRun()`
(`services/education-api/src/modules/python-lab/python-evaluation.ts`) and stored as `python_lab_jobs.result.evaluation`.

## Where the criteria live

`learning_assignments.constraints.simulationCriteria` (jsonb) of the assignment the job was created for
(`python_lab_jobs.result.assignmentContext.classroomAssignmentId` → `learning_classroom_assignments.assignment_id`). No migration is involved.

```json
{
  "version": 1,
  "finalPose": { "shoulder_pan": { "target": 30, "tolerance": 5 } },
  "gripperFinal": "closed",
  "endsAtHome": false,
  "requiredOps": ["move_joint", "gripper"],
  "maxDurationS": 20
}
```

| Field | Meaning | Evidence used |
|---|---|---|
| `version` | must be `1` | |
| `finalPose.<joint>` | `target` ± `tolerance` degrees. Joints: `shoulder_pan`, `shoulder_lift`, `elbow_flex`, `wrist_flex`, `wrist_roll`. `target` must be inside the joint limit (`python-plan.ts`), `tolerance` in (0, 90] | **measured** `simulation.finalPose` from MuJoCo |
| `gripperFinal` | `open` (last commanded opening ≥ 50 %) or `closed`. The gripper starts closed | last `gripper` step of the validated plan |
| `endsAtHome` | every measured joint within 3° of zero (`true`), or not (`false`) | measured `simulation.finalPose` |
| `requiredOps` | non-empty, unique, from `home`, `move_joint`, `gripper`, `wait` | validated plan |
| `maxDurationS` | simulated duration limit, in (0, 120] | `simulation.duration_s` |

Unknown fields are rejected (`CRITERIA_INVALID`) so that a typo can never silently weaken a check. A criteria object with only `version` has nothing to check (`NO_CRITERIA`).

## Verdicts

| Verdict | When |
|---|---|
| `PASS` | every criterion holds on a **MuJoCo** run |
| `FAIL` | at least one criterion definitely does not hold (`reason: CRITERIA_NOT_MET`, see `checks[]`) |
| `NOT_EVALUATED` | no verdict can be given. `reason`: `JOB_FAILED`, `JOB_TIMED_OUT`, `JOB_CANCELLED`, `JOB_NOT_COMPLETED`, `ENGINE_NOT_MUJOCO`, `NO_CRITERIA`, `CRITERIA_INVALID`, `EVIDENCE_MISSING` |

`PASS` is never produced for a mock engine, for a job that is not `COMPLETED`, or for a criterion the report could not measure.
A definite `FAIL` wins over a missing measurement.

## Simulation Edge status

`GET /me/python-jobs/simulation-status?organizationId=<uuid>` → `{ edgeOnline, lastSeenAt, windowSeconds }`.
`edgeOnline` is true when an active `edge_runtime` device of the organization reported in within 60 s (the simulation worker heartbeats every 15 s).
It is a liveness hint for the UI, not a guarantee that a worker will claim a job, and it exposes no device identity.
