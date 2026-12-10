# WF01 — Robot ownership and device lifecycle

## Terms

| Term | Meaning | Stored in |
| --- | --- | --- |
| Robot Model | A type, e.g. SO-101. Not a record per robot. | `robots.model_name` |
| Robot Resource | One physical robot. | `robots` (unique `serial_no`) |
| School ownership | The one school the resource belongs to. | `robots.owner_organization_id` (source of truth) |
| Access grant | Derived from ownership; used by allocation and execution checks. | `org_entitlements` |
| Classroom allocation | Eligibility of a classroom to use the robot. | `learning_classroom_robot_allocations` |
| Edge device | The computer at the robot. | `robot_devices` |
| Lab Session | Supervised exclusive reservation. | `classroom_lab_sessions` |
| Physical execution | One approved run, started by an Operator. | `python_robot_executions`, `control_sessions` |

## Rules

1. A physical robot has at most one owning school. A school may own many robots of the same model.
2. There is no transfer, resale or reassignment. A future transfer needs its own audited, owner-approved process.
3. Once an owner is recorded, an entitlement held by any other school grants nothing (allocation, Lab Session, execution, Digital Twin, device pairing).
4. A robot without a recorded owner keeps working through its entitlement, as before. School Admins can see it but cannot change its status until a System Administrator records the owner.
5. A second school cannot be assigned: the request is refused and nothing is changed. Conflicting data is never resolved automatically.
6. Records are never deleted.

Ownership states: `unassigned`, `unconfirmed` (one holder, no owner recorded), `assigned`, `conflict` (several holders, or a holder that is not the owner).

## Lifecycle and statuses

Register → assign to a school → pair Edge → allocate to classrooms → Lab Sessions → disable / retire.

| Administrative state | `robots.status` | Allowed changes (owning School Admin only) |
| --- | --- | --- |
| Available | `available` | disable, retire |
| Disabled | `maintenance` | reactivate, retire |
| Retired (terminal) | `retired` | none; retiring needs the typed serial number |

Disable and retire are refused (`ROBOT_IN_ACTIVE_USE`) while a Lab Session is open, a physical execution is waiting or running, a control session is unfinished, or the last stop is unconfirmed. They send no command to the robot and are not an emergency stop.

Connectivity (Online / Offline / Unknown) comes only from the runtime shadow; without it the page says Unknown. Usage is Idle / Allocated / In Lab Session / Executing.

## Permission and API changes

| Action | Before | After |
| --- | --- | --- |
| System Admin disable / retire / enable | any robot; open sessions were terminated | refused for owned or entitled robots (`ROBOT_STATUS_SCHOOL_MANAGED`); possible only for an unassigned resource, no UI |
| System Admin grant | any number of schools | assigns one school (`ROBOT_ALREADY_ASSIGNED`, `ROBOT_OWNERSHIP_CONFLICT`) |
| System Admin revoke | any entitlement; terminated sessions | only a conflicting entitlement, never the owner's, never while that school has an open Lab Session or an unfinished run; audited; no UI |
| System Admin register | optional owner field only | optional assignment (owner + entitlement together); serial unique regardless of letter case |
| School Admin | allocate / release | also list, disable, reactivate, retire: `GET/POST /education-admin/organizations/{org}/robots[...]` |

School endpoints require an active membership of that school with `education.classroom.resource.allocate` (held only by `school_admin`). There is no System Administrator bypass. Changes write `audit_logs` entries.

## Schema impact

**No migration and no new permission.** `robots.owner_organization_id` and the statuses already exist. The one-owner invariant holds because it is a single column; the API serialises assignment with a per-robot advisory lock. The database does not stop a manual `INSERT` of a second school's entitlement, but such a row grants nothing once the owner is recorded. A database constraint could be added later, after reconciliation.

## Why revoke remains

Ending a conflicting entitlement is the reconciliation path: assignment is refused while another school still holds access. It is limited to System Administrators, to entitlements that conflict, and writes `robot.conflicting_entitlement_revoked` to `audit_logs`. On a robot with no recorded owner it can end either school's entitlement, so the choice must be owner-approved. The row is kept (`valid_to`), allocations are kept but grant nothing. It does not check an unconfirmed stop reported only by the IoT runtime; confirm the robot is idle before reconciling.

## Edge compatibility

No Edge, Desktop or motor-control code changes. The Edge still lists, claims and reports executions as before; the server re-checks the reservation, now including ownership, at claim and on every heartbeat. Local STOP and safety guards are untouched. Not changed and worth a later decision: a claim checks the device's school, not that the device is paired with that exact robot.

Operations scripts `provision-robot-entitlement` and `seed-wf01-demo-robot` do not record an owner; an entitlement they create for a non-owner grants nothing.

## Existing data and release gate

Production has not been queried or changed. The reported case — `SO-101 Dev Rig (SO101-DEV-001)` appearing for both `ACC-20261118-0a26 School A` and `VISTA Academy` — has not been verified here, and the correct school must not be inferred from names.

Before release, with owner approval, run the read-only audit `database/audits/robot-ownership-conflicts.sql`.

- Rows `CONFLICT: entitled school is not the owner` would lose access at release. **Do not release until each is decided.**
- Rows `CONFLICT: several schools, no owner` and `unconfirmed` keep working unchanged after release.

Reconciliation of one conflicting robot, each step approved by the owner:

1. From audit sections 3–7, decide which school operates the physical device.
2. Make sure no Lab Session or execution is open.
3. For the other school: release its classroom allocations, then end its entitlement (`DELETE /education-admin/robots/{robot}/entitlements/{entitlement}`).
4. Assign the operating school (**Robot Resources → Manage → Assign to school**).

## Rollback

Code-only: redeploy the previous Web and API. No schema to revert. Owners recorded and statuses set meanwhile stay valid for the old code. An entitlement ended during reconciliation is restored with `provision-robot-entitlement --restore <entitlement id>`; clearing a recorded owner is a manual, owner-approved database change.
