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
  "minCounts": { "move_joint": 2, "gripper": 2 },
  "sequence": ["home", "gripper:open", "move_joint:shoulder_pan", "gripper:close"],
  "maxDurationS": 20
}
```

| Field | Meaning | Evidence used |
|---|---|---|
| `version` | must be `1` | |
| `reachedPose.<joint>` | `target` ± `tolerance` degrees that the program must command for this joint at **some** step; where it ends afterwards (for example Home) does not matter. One target per joint | `move_joint` steps of the validated plan (the plan MuJoCo ran) |
| `finalPose.<joint>` | `target` ± `tolerance` degrees. Joints: `shoulder_pan`, `shoulder_lift`, `elbow_flex`, `wrist_flex`, `wrist_roll`. `target` must be inside the joint limit (`python-plan.ts`), `tolerance` in (0, 90] | **measured** `simulation.finalPose` from MuJoCo |
| `gripperFinal` | `open` (last commanded opening ≥ 50 %) or `closed`. The gripper starts closed | last `gripper` step of the validated plan |
| `endsAtHome` | every measured joint within 3° of zero (`true`), or not (`false`) | measured `simulation.finalPose` |
| `requiredOps` | non-empty, unique, from `home`, `move_joint`, `gripper`, `wait`. Only says the program uses the command **at least once** | validated plan |
| `minCounts.<op>` | the program uses `<op>` at least this many times: a whole number from 1 to 200 (the plan step limit). One check `minCounts.<op>` per operation, `actual` = number found | validated plan |
| `sequence` | 1 to 50 steps that must appear **in this order**, other commands allowed in between (an ordered subsequence of the plan). Steps: `home`, `wait`, `move_joint`, `move_joint:<joint>` (that joint only), `gripper`, `gripper:open`, `gripper:close`. `gripper:open`/`gripper:close` use the `gripperFinal` rule (≥ 50 % is open; `open_gripper()` is 100 %, `close_gripper()` 0 %). One check `sequence`; on failure the message names the first step not found, e.g. `Step 4 of 7 (gripper:close) was not found after step 3.` `actual` = number of steps matched | validated plan |
| `maxDurationS` | simulated duration limit, in (0, 120] | `simulation.duration_s` |

`requiredOps`, `minCounts` and `sequence` never look at angles. An assignment whose instructions name an angle needs `reachedPose` or `finalPose`; without one, a run with any angle can PASS. Existing assignments are not changed automatically: the Instructor adds the criterion on a draft.

Unknown fields are rejected (`CRITERIA_INVALID`) so that a typo can never silently weaken a check. A criteria object with only `version` has nothing to check (`NO_CRITERIA`).

`minCounts` and `sequence` are optional and still `version: 1`: criteria without them are evaluated exactly as before (same verdict, same checks).
`requiredOps` alone lets a program pass with a single `move_joint`; use `minCounts` and `sequence` when the task is a procedure, for example:

```json
{
  "version": 1,
  "requiredOps": ["home", "move_joint", "gripper", "wait"],
  "minCounts": { "move_joint": 6, "gripper": 4, "wait": 2, "home": 2 },
  "sequence": ["home", "gripper:open", "move_joint:shoulder_pan", "gripper:close", "wait", "move_joint:shoulder_lift",
               "move_joint:shoulder_pan", "gripper:open", "wait", "gripper:close", "home"],
  "gripperFinal": "closed", "endsAtHome": true, "maxDurationS": 60
}
```

The same validation (`simulationCriteriaProblem`) is applied when an instructor saves an assignment, when a course is imported from a JSON package
and when it is imported from the Excel template (Practical → Simulation Criteria). Only this server evaluates the criteria: the Edge (`vista_edge`)
validates and simulates the plan, and the web shows the server's checks.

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
