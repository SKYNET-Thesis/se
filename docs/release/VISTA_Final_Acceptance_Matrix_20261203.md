# Final acceptance matrix — 2026-12-03

Legend: ✔ yes · ✘ no · ◐ partial · n/a. **Accepted = only with Production/physical evidence where that is the requirement.** Nothing here is deployed to, or tested on, Production; hardware detection is not physical acceptance. "Local Tested" = disposable local stack (PostgreSQL 17, real API, real browser, real Edge agent processes).

| Component | Implemented | Local Tested | CI | Deployed | Production / Physical Tested | Accepted | Blocker |
|---|---|---|---|---|---|---|---|
| WF01 robot allocation | ✔ | ✔ `lms-robot-lab-access`, `lms-robot-lab-assignment` (pass today) | ✔ (#316 last green head) | ✘ | ✘ | ✘ | Production release |
| WF02 assignments/review/grade | ✔ | ✔ `lms-assignment-grading`, `lms-academic`, `lms-module-quiz`, `rubric-levels-flow` (pass today) | ✔ | ✘ | ✘ | ✘ | Production release |
| WF03 robot experiment (simulation) | ✔ | ◐ not re-run today (needs the digital-twin service); last green: `docs/acceptance/WF03_ACCEPTANCE_REPORT.md` | ✔ | ✘ | ✘ | ✘ | Production release; physical |
| WF04 teacher review | ✔ | ✔ via `lms-assignment-grading` (pass today) | ✔ | ✘ | ✘ | ✘ | Production release |
| Python Lab | ✔ | ✔ real agent E2E 38 PASS / 0 FAIL / 1 BLOCKED / 1 NOT_RUN today; `python-lab.spec` not re-run today (see note 1) | ✔ (prior head) | ✘ | ✘ | ✘ | scope R-V + deploy |
| Assignment/Submission link | ✔ | ✔ `run_assignment_e2e.py` (prior) / `python-lab.spec` (prior) | ✔ | ✘ | ✘ | ✘ | scope R-V |
| MuJoCo engine | ✔ | ✔ default engine in the E2E (model sha pinned) | ✔ | ✘ | ✘ | ✘ | — |
| Ubuntu Edge agent | ✔ | ✔ 38 unit tests OK + E2E; systemd user service healthy (local) | ✔ | ✘ (local machine only) | ✘ | ✘ | Production enrollment |
| School Admin device management | ✔ | ✔ `edge-devices.spec` + `platform-device-provisioning` pass today | ✔ | ✘ | ✘ | ✘ | scope R-V |
| Multi-school isolation | ✔ | ✔ in every new spec (device support, ask-instructor, devices) | ✔ | ✘ | ✘ | ✘ | — |
| Physical SO-101 | n/a | ✘ (never moved) | n/a | n/a | **preflight only** (`VISTA_Physical_SO101_Acceptance_Report.md`) | ✘ | owner safety confirmation + explicit approval |
| Desktop safety guard | ✔ (PR #16) | ✔ fake-bus 18/18 today | ◐ Desktop repo CI not re-read | ✘ | ✘ (thresholds not validated on the arm) | ✘ | physical validation |
| Session refresh | ✔ (PR #15) | ✔ harness 11/11 (prior) | ◐ | ✘ | ✘ | ✘ | **BLOCKED**: owner interactive login on real Electron/Supabase |
| Curriculum importer | ✔ | ✔ 11 tests OK today | ✔ | ✘ | ✘ | ✘ | content PENDING_ACADEMIC_DECISION |
| Warranty policy | **DRAFT only** | n/a | n/a | n/a | n/a | ✘ | every term `PENDING_OWNER_POLICY_APPROVAL` |
| Technical support | ✔ (new) | ✔ DB spec 5/5 (+3 device cases), `support.spec` 2/2, model vitest 5/5 | ✔ #316 green at 5155b5a | ✘ | ✘ | ✘ | scope W approval |
| Student learning support | ✔ (new) | ✔ DB spec (2 ask cases), `support.spec` | ✔ #316 green at 5155b5a | ✘ | ✘ | ✘ | scope W approval |
| Migration R/V | ✔ | ✔ verifier 76/76 rehearsal; tests | ✔ | ✘ | ✘ | ✘ | owner approval |
| Migration W | ✔ (new) | ✔ rehearsal 69/69; `test_w_verifier_postgres` 7/7 on a pristine DB | ✔ #316 green at 5155b5a | ✘ | ✘ | ✘ | owner approval |
| Production E2E | n/a | n/a | n/a | n/a | **NOT RUN** (blocked) | ✘ | all Production gates |
| Report 6 | ✔ existing (84 pp, 30/11) | n/a | n/a | n/a | n/a | n/a | source **not modified** here; evidence index in `VISTA_Report6_Evidence_Package_20261203.md` |

## Scope W features — three separate statuses (addendum)
`Local Accepted` = verified on the disposable local stack. `Production Deployed` = running on Production. `Production Accepted` = Production E2E PASS with approved test accounts/data. **Production Accepted is never set before that E2E passes.**

| Feature | Local Accepted | Production Deployed | Production Accepted |
|---|---|---|---|
| Device Warranty / Technical Support | **YES** (evidence below) | **NO** (scope W not approved or applied) | **NO** |
| Student Ask Instructor / Learning Help | **YES** (evidence below) | **NO** | **NO** |

Local evidence for both (all executed; nothing on Production):
* **API + RBAC + tenant isolation:** DB spec `support.db.spec.ts` 5/5 (school admin vs other school vs student vs plain user all get 404; cross-school inbox 403; self-declared warranty 403; teacher of room A cannot read room B; revoked/expired membership denied; unenrolled member cannot ask; rate limits 429; validation 400). Browser spec `support.spec.ts` repeats the denials through the real API.
* **Flows in the browser:** School Admin → System Admin → school replies → resolve → close (5 audited STATUS events); Student → Instructor → reply → follow-up → resolved.
* **In-app notification:** the student's page shows "1 new answer" while a question is `ANSWERED` (asserted in `support.spec.ts`); it is a counter on the page, not a push/e-mail, and there is no notification store (unchanged platform limitation).
* **Data stored correctly (read-only DB check after the E2E):** request row CLOSED with `closed_at`, assigned, category HARDWARE; event trail `CREATED, ASSIGNED, STATUS OPEN→IN_PROGRESS, COMMENT, STATUS →WAITING_FOR_USER, COMMENT, STATUS →IN_PROGRESS, STATUS →RESOLVED, STATUS →CLOSED` with the right actor roles; question RESOLVED with `resolved_at` and messages `student>instructor>student`; a `<b>` in a question is stored verbatim as text; warranty row ACTIVE only with verifier + timestamp; **9 of 10 devices have no warranty row and therefore read UNKNOWN**; no secret/token/password text in support events (the single regex hit was the test's own sentence "Enrollment code is NOT included here").
* **Warranty UNKNOWN and DRAFT policy:** UI text "Unknown — no verified warranty record" asserted in `support.spec.ts`; policy file is DRAFT with every term `PENDING_OWNER_POLICY_APPROVAL`.

Production re-test plan (**only after the owner approves and applies scope W and deploys**): with approved test accounts and data — (1) School Admin of a test school registers/uses a test device and reports an issue; (2) System Admin assigns, replies, sets status, leaves warranty UNKNOWN or records a verified test record; (3) School Admin replies and closes; (4) other-school admin and a student are refused (404/403); (5) Student asks, Instructor answers, Student follows up and resolves; other student/other school refused; (6) verify rows via read-only query; (7) screenshots. Production Accepted only when all seven pass.

## Counts from today's runs
* API jest (RUN_POSTGRES_INTEGRATION=1): 172 suites passed, 6 skipped; 1839 tests passed, 44 skipped; exit 0.
* Web: vitest 147 files / 931 tests passed; lint 0 errors; build OK.
* Playwright regression subset (fresh stack, 15 spec files): **48 passed, 1 failed, 4 did not run**. The failure is `platform-system-admin` ("local GoTrue fixture identity creation returned 404" from the JWKS stand-in `/__test/users`); this is one of the two checks already listed as pre-existing in the release gate, and the 4 "did not run" are its serial dependents. I did not investigate or fix it and do not claim it passes. `edge-devices.spec` passed separately (1/1).
* Database suites on a pristine bootstrap: verifier (38), bootstrap (13), K-M (13), manifest (7) all pass; `test_production_db_backup` passes except tests that need `VISTA_D03_MIGRATION_TEST_URL`.
* `test_production_db_release` (ReleaseFlowTests) and `test_production_db_backup`: **53/53 and 85/85 pass** with a disposable `VISTA_D03_MIGRATION_TEST_URL` after fixing the temp-repo helper to treat scope W as a later scope. (An earlier local run failed only because I had `VISTA_DATABASE_PROJECT_REF` set to a label the tests do not expect; CI had caught the real defect: W missing from that helper's exclusion list.)

## Notes
1. `python-lab.spec` and the 9 real-GoTrue-harness specs (student/staff auth) were **not re-run today**: `setup_local_demo.py` rebinds the fixture users' auth identities, so the fixture-based specs and the demo cannot share one database; the Edge path was covered by the real-agent E2E and `edge-devices.spec` instead. The first two curated runs (28 failures) were caused by that conflict, not by product code; they are not counted.
2. The full 238-test Playwright suite was not run to completion (too slow); the subset above is what was run.
3. Nothing in this table was changed on Production.

## Update 2026-12-04 — supersedes the rows above where they differ
**Release scope:** `R-V` and `W` no longer exist; the migrations R, V, W are released together as scope **`R-W`** (owner decision). Every "Migration R/V", "Migration W", "scope R-V", "scope W" row above now reads: *Implemented ✔ · Local Tested ✔ (real release tool rehearsal: plan → snapshot → apply, postflight 105/0, second plan `nothing_to_do`, `compat` compatible / blocked when unapplied; `test_rw_verifier_postgres` 11/11; whole `tests/database` suite 402 tests, 0 failures with the bootstrap label set) · CI ◐ (see Go/No-Go; read on the final head) · Deployed ✘ · Production ✘ · Accepted ✘ · Blocker: owner approval of `R-W`.*

| Component | Local Accepted | Production Deployed | Production Accepted | Physical / other |
|---|---|---|---|---|
| Combined release scope R-W | **YES** (rehearsal above) | NO | NO | — |
| Desktop onboarding (fresh machine) | **PARTIAL**: implemented; 9/9 isolated tests (temp HOME, fake `/dev/serial/by-id`), Desktop suite 80/80, typecheck, smoke, packaged `--linux dir` contents checked | NO | n/a | **Not Accepted**: not installed on a second clean computer; no real arm; AppImage/DEB not built or launched here |
| Desktop Safety Guard | YES (18/18 fake bus) | NO | n/a | thresholds not validated on the arm |
| Physical SO-101 | n/a | n/a | n/a | **OWNER_REPORTED_PASS — EVIDENCE_INCOMPLETE** (Physical Accepted: NO) |
| Session refresh (real Electron/Supabase) | harness 11/11 | NO | n/a | BLOCKED on owner's interactive login |

**Web regression (clean stack, 17 spec files incl. Python Lab with a live MuJoCo agent): 57 passed, 2 failed** in the single run; both failures were test-environment/spec-coupling defects, fixed and re-run green in a second run (`support` 2/2, `edge-devices` 1/1 → 3 passed): `edge-devices` failed because my own regression agent (also enrolled in school A) took a job that spec expects to stay unclaimed; `support` assumed a default classroom that other specs change (now selected explicitly on both sides). **There was no single run with all 59 green.** `lms-catalog-enrollment` is not idempotent (it enrolls `otherStudent`; a second run on the same database fails) — passes on a fresh stack.
**The two former failures:** `platform-system-admin` 5/5 (stub route `/__test/users` implemented; identical failure on `origin/develop`/`main`) and `website-public-smoke` 6/6 (stale homepage-download assertion replaced by a `/download` test); both resolved with evidence.
**Not run:** the 9 real-GoTrue harness specs (student/staff auth), WF03 runtime/MuJoCo-evidence specs (need the digital-twin service), the remaining ~45 specs of the 70-file suite (visual/a11y/route sweeps etc.), `ReleaseFlowTests` against Production-like infrastructure (they ran on a disposable DB: 53/53, backup 85/85). The Desktop macOS CI job failed on runner capacity and was re-run.

## Update 2026-12-04 (after the Production deployment) — supersedes earlier "Deployed ✘ / Production ✘" cells
Evidence: `VISTA_Production_Evidence_20261204.md`. Known-good Production commit **`84aa30f319763392b06500a151699b8dc4765ef4`**.

| Component | Software Complete | Production Deployed | Production Accepted | Physical / other | Blocker |
|---|---|---|---|---|---|
| Migrations R, V, W, X | YES | **YES** (R-W run 47142073932; X run 47162977432, postflight 106/0) | n/a (no user-visible flow) | — | — |
| Production DB privileges (7 tables) | YES (X) | **YES** (112 exposed rows removed; postflight proves none on all nine) | independent read-only SQL pending (E8) | — | owner runs the read-only SQL |
| Web / API | YES | **YES** (both `84aa30f3`, health + readiness green) | **NO** | — | E2E not run |
| WF01–WF04 routes | YES | **YES** (mounted and guarded: 401) | **NO** | — | E2E E7 |
| Python Lab / Assignment / MuJoCo | YES | **YES** (routes live) | **NO** | — | Edge enrollment + E1/E2 |
| Ubuntu Edge | YES | n/a (runs on the owner's machine) | **NO** | machine preflight READY; **still enrolled to the local stack** | owner enrollment (E0) |
| School Admin Device Management | YES | **YES** | **NO** | — | E3 |
| Technical Support + warranty UNKNOWN | YES | **YES** | **NO** | policy is a **DRAFT** | E4; policy approval |
| Student Ask Instructor | YES | **YES** | **NO** | — | E5 |
| Multi-school isolation | YES | **YES** | **NO** | — | E6 |
| Desktop Safety Guard / Session Refresh / Fresh-Machine Onboarding | YES (PRs #14–#16 green, unmerged) | **NO** — only Desktop `v0.1.0` (pre-release) is published | n/a | **NOT Accepted**; Session Refresh BLOCKED on owner's interactive login; onboarding not installed on a second clean computer | merge the Desktop stack and publish a build (owner), then test on a clean computer |
| Physical SO-101 | n/a | n/a | n/a | **OWNER_REPORTED_PASS — EVIDENCE_INCOMPLETE** | evidence per the physical report |
| Release process | YES | n/a | n/a | — | — |

**Status words:** Software Complete **YES** · Production Deployed **YES** · Production Accepted **NO** · Physical Accepted **NO** · Desktop Onboarding Accepted **NO** · Project Completed **NO**.

## Update 2026-12-04 (acceptance execution)
* **Production E2E (E0–E8): NOT RUN on Production** — no approved Production test accounts exist yet. The acceptance harness `scripts/production_acceptance/run_production_e2e.py` is ready (guards unit-tested 7/7) and was **rehearsed against the real local stack: E0–E7 19 PASS, 0 FAIL**, report secret-free (local rehearsal only — not Production evidence). Preparation and run steps: `docs/guides/PRODUCTION_ACCEPTANCE_PREPARATION_20261204.md`; Edge: `EDGE_PRODUCTION_ENROLLMENT_20261204.md`.
* **Desktop:** see `VISTA_Desktop_Release_Readiness_20261204.md` (PRs #13–#16 green on 3 OS, unmerged; release workflow hard-coded to 0.1.0 needs a small fix; not released).
* Status words unchanged: Software Complete YES · Production Deployed YES · **Production Accepted NO** · **Desktop Released NO** · Physical Accepted NO · **Academic Accepted NO** (curriculum assignments/rubrics/labs/banks remain `PENDING_ACADEMIC_DECISION`; Warranty policy DRAFT) · Project Completed NO.
