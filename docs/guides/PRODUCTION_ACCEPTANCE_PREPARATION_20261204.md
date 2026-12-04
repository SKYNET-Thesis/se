# Preparing isolated Production test accounts and running E0–E8

**Nothing here touches real users. Never put passwords in chat, in Git, in logs or in screenshots.** The harness (`scripts/production_acceptance/run_production_e2e.py`) was rehearsed end to end against the real local stack (19 PASS, 0 FAIL, secret-free report; the SHA row is BLOCKED locally by design) and has unit tests for its guards. It has **not** been run against Production.

## 0. Exactly SIX accounts (derived from the harness: `ROLES` in `run_production_e2e.py`) — these keys are mandatory in the file
| File key | Account | School |
|---|---|---|
| `student` | Student (active, enrolled in the test classroom, password already changed once) | test school |
| `instructor` | Instructor (teaches that classroom) | test school |
| `schoolAdmin` | School Administrator | test school |
| `systemAdmin` | System Administrator | platform |
| `otherSchoolAdmin` | School Administrator | **another** school |
| `otherSchoolStudent` | Student | **another** school |
Plus `testOrganizationId` (UUID of the test school) and, optionally, `edgeNameContains`. Reuse existing demo/test accounts and schools where they already exist and you authorise them; create nothing that already exists. The Python assignment (published in the test classroom) is needed only for flow E2; without it E2 is reported BLOCKED, not FAIL.

## 1. The approved test data (you create it once, in Production, with the normal screens)
| What | How (Production web `https://skynex.best`) |
|---|---|
| **Test school** `ACCEPT Test School 2026-12-04` | System Admin → *Organizations* → *New organization* → assign a **School Administrator** (a mailbox you control; the invitation e-mail sets the password) |
| **Other school** `ACCEPT Other School 2026-12-04` (for tenant isolation) | same, with its own School Administrator and **one student** (any enrollment-free student) |
| **Instructor** of the test school | School Admin → *Teachers & students* → add Instructor (invitation) |
| **Student** of the test school | School Admin → *Teachers & students* → create the student (temporary password): **sign in once in the browser and set a new password** (the harness cannot pass the forced password change) |
| **Classroom + course** | School Admin → *Courses* → open a published course for the school; create a classroom on that offering; add the Instructor as teacher and the Student as a member (enrollment **active**) |
| **Python assignment** | Instructor → *Assignments* → new assignment → **Python** toggle → publish to that classroom (needed for flow E2) |
| **System Admin** | your own System Administrator account (or a dedicated one) |
`testOrganizationId` = the UUID of `ACCEPT Test School` (System Admin → *Organizations*, or the read-only SQL `select id, name from public.organizations where name like 'ACCEPT%'` in the Supabase editor).
The harness refuses to run unless the School Admin, Instructor and Student have an **active membership in exactly that school** and the two "other school" accounts have **none** there.

## 2. The credentials file (only on your machine)
```
mkdir -m 700 ~/.vista-prod-e2e
$EDITOR ~/.vista-prod-e2e/accounts.json        # create it yourself; paste nothing into chat
chmod 600 ~/.vista-prod-e2e/accounts.json
```
Content (placeholders):
```
{"testOrganizationId":"<uuid of ACCEPT Test School>","edgeNameContains":"VISTA Edge Ubuntu",
 "student":{"email":"…","password":"…"},"instructor":{…},"schoolAdmin":{…},"systemAdmin":{…},
 "otherSchoolAdmin":{…},"otherSchoolStudent":{…}}
```
Guards (tested): the harness **refuses** a file that is group/world readable, a file **inside any Git work tree**, missing roles, a bad UUID; it never prints the file, never writes credentials or tokens to its report, and Production is selected only by its fixed URLs (a custom target must be loopback).

## 3. Edge first (flow E0)
Follow `EDGE_PRODUCTION_ENROLLMENT_20261204.md` (School Admin of the **test school** → `/school/devices` → one-time code → `vista-edge enroll --api https://api.skynex.best/api/v1 --code <code>` → `vista-edge restart` → `vista-edge status`; keep the device name containing `VISTA Edge Ubuntu`). Do not paste the code anywhere.

## 4. Run
```
cd <repo>
python3 scripts/production_acceptance/run_production_e2e.py --accounts ~/.vista-prod-e2e/accounts.json            # CHECK: signs in, verifies roles/school, reads the SHA — creates nothing
python3 scripts/production_acceptance/run_production_e2e.py --accounts ~/.vista-prod-e2e/accounts.json --run      # E0–E8 (creates ACCEPT-* test records)
```
Output: PASS / FAIL / BLOCKED / MANUAL per row and a JSON report in `~/.vista-prod-e2e/reports/` (mode 600): deployed SHA (API and Web vs `84aa30f3…`), actors by role, test data ids, cleanup. Exit code 1 only if a row FAILED.

## 5. What it creates and what is cleaned up
| Created (all in the test school, prefix `ACCEPT-20261204`) | Cleanup |
|---|---|
| 2 Python jobs (one valid, one 500° negative) | cancelled / expire after 1 h |
| 1 submission of the valid run to the Python assignment | stays as TEST data of the test school |
| 1 probe device `ACCEPT-…-probe-…` (never enrolled) | **revoked** by the harness |
| 1 support request on the probe device | **CLOSED** (history is append-only) |
| 1 Ask-instructor question | **RESOLVED** (messages are append-only) |
The real Edge device is never suspended or revoked by the harness. The refused requests of E6 create nothing.

## 6. Manual rows (UI facts the API cannot prove)
E2c (instructor grades/releases, student sees the result), E7b (WF01 allocation, WF02 grade/release, WF03 SIMULATION labels, WF04 review — screenshots), E8 (run `docs/operations/sql/production_rw_privilege_readonly_check.sql`: no PUBLIC/anon/authenticated privilege on the nine tables).

## 7. Closing rule
Production Accepted only when E0–E8 are PASS (MANUAL rows completed with evidence) on `84aa30f3…`. If a row FAILS, record it in the result sheet, fix the minimal cause, re-run only that flow. Then freeze: tag `84aa30f3…` as the demo version.
