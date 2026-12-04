# VISTA Production acceptance result — 2026-12-04

**Production:** web and API at commit `84aa30f319763392b06500a151699b8dc4765ef4` (`https://skynex.best`, `https://api.skynex.best`). **Edge:** device `2dada88f-f2ae-4ae5-88bf-2ef2b2d26d0e` "VISTA Edge Ubuntu — acceptance", School VISTA Academy, service `vista-edge-production` (separate identity; the local demo identity is untouched and is the fallback).
Machine report (no secrets): `~/.vista-prod-e2e/reports/e2e-run-20261204T023118Z.json`. Screenshots: `docs/release/evidence/20261204/`.

| Row | Result | Evidence |
|---|---|---|
| E0 SHA, readiness, six accounts, Edge heartbeat | PASS | SHA 84aa30f (API+Web); 6 accounts bound to the right school |
| E1 Student → Python Lab → Edge → bubblewrap → MuJoCo | PASS | job `313e4b41…` COMPLETED, engine mujoco, 3600 steps; Edge journal `job_claimed` same id |
| E1b out-of-range refused / E1c physical refused | PASS | FAILED / HTTP 403 |
| E2 submit + instructor read; E2b other school 404 | PASS | submission `a0502dd7…` |
| E2c instructor grades + releases; student sees result | PASS | instructor UI: 9/10 on "Program runs in simulation", released; student UI "Evaluated, Score 9 / 10, feedback" (`e2c-1…4`) |
| E3/E3b probe device, credential re-issue, warranty UNKNOWN | PASS | probe revoked at cleanup |
| E4 Technical Support | PASS | CLOSED, audit events complete |
| E5 Ask Instructor | PASS | |
| E6 isolation (15 requests) | PASS | |
| E7a reads | PASS | |
| E7b four-role UI screenshots | PASS | `e7b-sysadmin-*`, `e7b-schooladmin-*`, `e7b-instructor-*`, `e7b-student-*` |
| E8 privilege / RLS / ledger | PASS (owner-reported) | Owner ran `production_rw_privilege_readonly_check.single_query.sql`: 9/9 tables, no PUBLIC/anon/authenticated grants, RLS on with one `vista_app_runtime_backend_access` policy each, runtime and service_role grants present, ledger R, V, W, X executed. The raw JSON cell was summarised by the owner and not read by the agent. |
| **Browser Python Lab (UI-driven)** | PASS | `student@vista.demo` typed and ran a 5-command program on `/python-lab`: job `ee20feee…` COMPLETED, mujoco, 4050 steps, no self-collision, device "VISTA Edge Ubuntu — acceptance"; same id in the student API, the instructor "Python Lab runs" list and the Edge journal (`e7b-student-1/2`, `e7b-instructor-4`) |

## Not covered / limits
- Advanced lesson → Python Lab link (PR #324) and the Excel template/results export (PR #323) are **not deployed**, so they are **not Production-accepted**.
- Grading is manual by design. Physical SO-101 is not part of this acceptance (no hardware connected): status `OWNER_REPORTED_PASS — EVIDENCE_INCOMPLETE`.
- The `lessonRef` of the browser job is empty because the lesson link is not deployed.
- The Excel workbooks were verified with openpyxl and the server reader, not opened in Excel/LibreOffice (LibreOffice could not load any file in the test environment).

**Verdict:** Production acceptance of the deployed scope (E0–E8, Python Lab through the real Edge, support, ask-instructor, isolation, grading) is **PASS**; the E8 line rests on the owner's report. Academic acceptance is not claimed.
