# Production evidence — 2026-12-04 (read from GitHub runs and public endpoints; no Production credentials used)

**Known-good Production commit: `84aa30f319763392b06500a151699b8dc4765ef4`** (merge of PR #321; `main` head). Web `https://skynex.best` · API `https://api.skynex.best`.
Status words: **Production Deployed = YES (evidenced below). Production Accepted = NO (E2E not yet run: needs test accounts/data, see the E2E runbook).**

## 1. Database release — scope X (the privilege correction after R-W)
| Item | Evidence |
|---|---|
| Run | GitHub `Production Database Release` **47162977432**, scope `X`, `backup_mode=logical`, `expected_main_sha` = `84aa30f3…`, approval `gh-run-47162977432-1`, operator `leduc121`; jobs `preflight`, `backup`, `apply`, `resume-deployment` all **success** (17:29–17:34Z) |
| Plan | status `ready`, pending exactly `20261204_x_revoke_exposed_privileges` (sha256 `d8cf2fe5…`), planHash `5f063e01…`; the plan's data preview reported `exposed_grants_on_the_seven_tables: 112` and `…_on_robot_devices_and_challenges: 0` — Production really had the exposure X removes, and the count is now role-independent (the earlier refusal, run 47155915839, was my role-dependent preview, fixed by PR #320) |
| Backup | **fresh** `logical-pg_dump` (sha256 `ce81c07a…`, 630,449 bytes) restored into a disposable PostgreSQL 17.12 with **101 tables compared**; encrypted, retention 90 days; re-verified by `apply` before applying |
| Apply / postflight | `applied: [20261204_x_revoke_exposed_privileges]`; postflight **106 passed, 0 failed** — this includes "nothing for PUBLIC/anon/authenticated" on all nine R/V/W tables, the exact runtime grants, one backend policy per table, RLS, the permission grant and unchanged pre-existing rows. R, V, W were not re-applied and not edited |
| Earlier history | R-W (run 47142073932) applied R, V, W; its postflight failed only on the 7 privilege checks; the first X attempt (run 47155915839) was refused by the state-drift guard **before** any change |

## 2. Deployment
| Item | Evidence |
|---|---|
| Schema gate | the deploy dispatched before X was applied was **blocked** by `schema-gate` (run 47163681174: "migrations not applied: …x_revoke_exposed_privileges"); the deploy dispatched by `resume-deployment` (run **47163992337**) passed `schema-gate` |
| Deploy jobs | `deploy-api` **success** (17:42Z), `deploy-web` **success** (17:43Z), through the reviewer-gated `aws-demo` environment |
| Deployed SHA, checked by the workflow | "Production API is running 84aa30f3…" (SSM deploy + `/api/v1/version`), "Production web is serving 84aa30f3…" (`/version.json`) |
| Deployed SHA, checked independently by me | `GET https://api.skynex.best/api/v1/version` → `{"service":"vista-education-api","gitSha":"84aa30f3…"}`; `GET https://skynex.best/version.json` → `{"gitSha":"84aa30f3…"}` — both equal the `main` head |
| Health / readiness | `GET /api/v1/health` → 200 `{"status":"ok","postgres":"up"}`; `GET /api/v1/health/ready` → 200 `{"status":"ready","checks":{"database":true,"academicMetadataColumns":true,"mediaArchiveColumns":true,"runtimeRole":true}}`; web `/` → 200 (S3 + CloudFront, published 17:42:59Z) |
| New code is live | the web bundle contains `ask-instructor`, `school/support`, `admin/support`, `teacher/questions`, `python-lab`, `school/devices`; every new API route answers **401 unauthenticated (mounted and guarded)**: `me/questions`, `support/requests`, `education/organizations/:id/support-requests`, `me/python-jobs`, `me/python-assignments`, `education-admin/organizations/:id/devices`, `education/devices/:id/warranty`, `learning/classrooms/:id/questions`, plus the WF01–WF04 routes (`eligible-robots`, `classrooms/:id/assignments`, `me/submissions`, `me/experiments`, `…/physical-execution-eligibility`, `submissions/:id`); `GET devices/me` without a device token → 401 |
| Device provisioning | **enabled**: a single `POST /devices/enroll/start` with a non-existent code returned "Enrollment code was not found or has expired." (when disabled it returns a bare "Not found."). Whether `DEVICE_TOKEN_SECRET` is present and ≥ 32 characters is proven only when a device authenticates (Edge step below); it stays `OWNER_ACCEPTED_RISK` (not rotated) |

## 3. Not verified by me (and why)
* **A direct SQL look at the Production grants after X** — I have no Production credentials. The postflight above is the privileged-role proof; for an independent confirmation run `docs/operations/sql/production_rw_privilege_readonly_check.sql` in the Supabase SQL editor (read-only, role-independent) and send the result.
* **Authenticated behaviour (WF01–WF04 screens, roles, tenant isolation)** — unauthenticated probes only prove the routes are mounted and guarded. See the E2E runbook.
* Anything about the SO-101 hardware (not touched).

## 4. Statuses
| Status | State |
|---|---|
| Software Complete | **YES** (all agreed features implemented; required CI green on `main` at this commit's PRs) |
| Production Deployed | **YES** — DB R, V, W, X applied and verified; API and Web at `84aa30f3` |
| Production Accepted | **NO** — pending Production E2E (accounts/data from the owner) |
| Physical Accepted | **NO** — `OWNER_REPORTED_PASS — EVIDENCE_INCOMPLETE` |
| Desktop Onboarding Accepted | **NO** — implemented, but Desktop PRs #14–#16 are unmerged and not in any published Desktop build (only `v0.1.0` pre-release exists); not tested on a second clean computer |
| Project Completed | **NO** |
