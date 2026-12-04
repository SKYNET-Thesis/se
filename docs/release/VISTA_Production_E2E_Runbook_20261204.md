# Production E2E — runbook and result sheet (2026-12-04)

**Result so far: `NOT RUN — BLOCKED on owner inputs` (no Production accounts/data were given to me; I will not ask for passwords in chat or logs). Production Accepted stays NO until every row below is PASS with evidence.**

## Rules
* Use only the **test school** and accounts you approve. Prefix every record with `ACCEPT-20261204`. Do not touch real users' data. Cancel/close what you create (jobs expire after 1 h; close the support ticket; resolve the question; revoke the acceptance device afterwards if not kept).
* Nothing here controls a robot. Physical mode is refused by design.

## Preparation and harness (updated 2026-12-04)
Test-school preparation, the credentials file and the run commands are in `docs/guides/PRODUCTION_ACCEPTANCE_PREPARATION_20261204.md`. The harness `scripts/production_acceptance/run_production_e2e.py` was rehearsed against the real local stack (E0–E7: 19 PASS, 0 FAIL, report secret-free; local SHA row BLOCKED by design) — **local rehearsal evidence only, not Production evidence**.

## How I can run it for you without seeing any password
Create a file **only on your machine**, mode 600, e.g. `~/.vista-prod-e2e/accounts.json` with `{"student":{"email":"…","password":"…"},"instructor":{…},"schoolAdmin":{…},"systemAdmin":{…},"otherSchoolAdmin":{…},"otherSchoolStudent":{…}}` for TEST accounts, and tell me the file path and the test school name. I would read it locally, sign in through the Production Supabase password grant, run these flows through the Production API, print PASS/FAIL per flow (never the credentials or tokens) and clean up what it created. Alternatively run the flows by hand in a browser and fill the sheet.

## Flows and result sheet
| # | Flow (actor → route → expected) | Evidence to attach | Result |
|---|---|---|---|
| E0 | Edge enrolled and Online (see `EDGE_PRODUCTION_ENROLLMENT_20261204.md`): auth ✔, heartbeat ✔, bubblewrap ✔, MuJoCo ✔ | `vista-edge status` (no keys), UI screenshot | PENDING |
| E1 | **Student** `/python-lab`: Run simulation → `COMPLETED`, `Simulation passed (mujoco)`, `mjSteps` > 0; invalid program / 500° refused; "Run on real robot" disabled | screenshot + job id; DB (read) `claimed_by_device_id` = the Edge device | PENDING |
| E2 | **Student** submits the completed run to a Python assignment → **Instructor** sees the submission (`/teacher/submissions`), opens the source, grades/releases (WF02/WF04) → Student sees the released result | screenshots of each role | PENDING |
| E3 | **School Admin** `/school/devices`: add → enroll → Online → suspend/resume → (revoke the acceptance device at the end) | screenshots | PENDING |
| E4 | **School Admin** `/school/support`: report an issue on the device (warranty shows **Unknown**) → **System Admin** `/admin/support` assigns, replies, resolves → School Admin replies/closes; history shows the status trail | screenshots; ticket id | PENDING |
| E5 | **Student** `/ask-instructor`: ask in an enrolled classroom → **Instructor** `/teacher/questions` replies → Student sees "1 new answer", follows up, marks resolved | screenshots | PENDING |
| E6 | **Tenant isolation / authorization** (safe, read-only requests): other-school admin/student get **404** for the ticket, the question, the device and the warranty; a Student gets 403/404 on `/support/requests` and `/education/devices/:id/support-requests`; an Instructor of another classroom gets 404 on the question | the status codes | PENDING |
| E7 | **WF01–WF04 critical screens** (WF01 allocation, WF02 assignment + rubric + grade/release, WF03 experiment in SIMULATION with labels, WF04 teacher review) | screenshots | PENDING |
| E8 | After X: Production grants — run `docs/operations/sql/production_rw_privilege_readonly_check.sql`: no PUBLIC/anon/authenticated privilege on the nine tables | the result sets | PENDING |

## Already verified without credentials (see `VISTA_Production_Evidence_20261204.md`)
Deployed SHA, health/readiness, every new and WF route mounted and guarded (401), new web routes present, device provisioning enabled, X postflight 106/0.

## Closing rule
If **all** E0–E8 are PASS → record *Production Accepted*, then freeze the demo at `84aa30f319763392b06500a151699b8dc4765ef4` (tag it). If any row FAILS: record the exact failure here, fix the minimal cause, and re-run only that row.
