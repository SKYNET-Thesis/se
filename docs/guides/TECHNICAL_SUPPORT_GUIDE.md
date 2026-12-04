# Technical Support Guide (devices)

Audience: **School Admins** (report and follow) and **VISTA support operators** (System Administrators). Status of the feature: implemented locally; **not deployed to Production** (needs release scope `W`, see `docs/operations/PRODUCTION_DB_RELEASE_W.md`). This is a *support request* tool, not a warranty claim — see `docs/policies/WARRANTY_AND_MAINTENANCE_POLICY_DRAFT.md` (draft, unapproved).

## School Admin: report a problem
1. Sign in → **Device support** (`/school/support`).
2. Pick the **Device** (only your school's devices are listed). The page shows *Warranty for this device*. It says **Unknown** unless VISTA has verified a warranty record; it is never guessed from dates.
3. Choose a **Category** (Hardware, Connectivity, Software, Calibration, Other), write a short **Summary** and describe **What is happening**. Do not include passwords, enrollment codes or keys. Photos/videos: keep them in your school's storage and mention where; the platform has no upload.
4. **Send to VISTA support** → status **Open**.
5. Open the request in the list to read replies. When status is **Waiting for your reply**, add a message and press *Start / reopen work*. When it is **Resolved**, press **Close** (or reopen it if the problem remains). You can cancel an **Open** request with **Close**.

Limits: 10 new requests per user per hour; messages up to 4000 characters.

## Operator: work the inbox
1. Sign in as System Administrator → **Support inbox** (`/admin/support`); filter by status.
2. Open a request → **Assign to me** → **Start / reopen work** (IN_PROGRESS).
3. Reply with *Add a message*; ask for information with **Ask school for information** (WAITING_FOR_USER); finish with **Mark resolved**.
4. **Warranty record**: only after checking the supplier/manufacturer paperwork choose a status (ACTIVE / EXPIRED / NOT_COVERED) with provider, reference and dates. Saving a non-UNKNOWN status records you as verifier with a timestamp. Use UNKNOWN to clear it.

## Lifecycle
`OPEN → IN_PROGRESS → WAITING_FOR_USER → RESOLVED → CLOSED` (a resolved or waiting request can go back to IN_PROGRESS; CLOSED is final). Only operators start work, ask for information and resolve; schools can cancel an open request, reply, reopen and close. Illegal jumps are refused (HTTP 409).

## What you will not see
Another school's devices or requests ("not found"), student accounts (students cannot reach this feature), credentials or key material.

## Troubleshooting
| Symptom | Cause / action |
|---|---|
| "Your school has no registered device yet" | Register a device first (*Edge devices*). |
| "Too many support requests" | Hourly limit; wait or add a message to an existing request. |
| Page says *No school to manage* | The account has no active School Admin membership. |
