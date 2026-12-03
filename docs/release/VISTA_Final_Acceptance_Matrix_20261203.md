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
