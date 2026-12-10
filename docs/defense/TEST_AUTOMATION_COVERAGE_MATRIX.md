# Test automation coverage matrix

Feedback 6. Two questions are kept apart: *what kind of test is it*, and *where does it run*. **A local pass is not a GitHub CI pass.** Workflow changes below are validated as YAML only; no GitHub run of them exists yet.

## 1. What the tests are (counted from the repository, 2026-12-10)
| Layer | Location | Count | Kind |
|---|---|---|---|
| Backend unit specs (no database) | `services/education-api/src/**/*.spec.ts` minus `*.db.spec.ts` | 160 files | **Unit** (pure logic, mocked collaborators) |
| Backend DB specs | `*.db.spec.ts` (57) | 57 files, 4 of them `*.http.db.spec.ts` | **Integration** (real PostgreSQL; the `http` ones through the real HTTP guard) — not unit tests |
| Web unit/component | `web/robot-edu/src/**/*.spec.ts(x)` | 206 files, 1459 tests | **Unit / component** (jsdom, mocked API) |
| Edge | `edge/ubuntu-agent/tests/test_*.py` | 11 files | Unit; `test_sandbox`/`test_agent_status` need unprivileged namespaces; MuJoCo tests need `mujoco` |
| Robot runtime, AI integration | `services/robot-runtime/tests`, `services/ai-integration/tests` | — | Unit/contract (18 AI tests incl. the new VLA adapter) |
| Desktop | repo `vista-lab-station` | 201 tests (`npm test`) | Unit/contract (separate repository) |
| Browser end-to-end | `web/robot-edu/tests/e2e` | 75 spec files | **E2E** (real Chrome → API → PostgreSQL; some with MuJoCo Edge) |
Last full local results: backend jest 211 suites passed / 6 skipped (env-gated), 2311 tests; web vitest 206/1459; edge unittest OK; Desktop 201/201; Playwright `web-closure` 4/4, legacy batch 19/19 (Release V2).

## 2. Where they run in CI (workflows in `.github/workflows`)
| Check | Before this branch | After this branch | Needs a GitHub run to prove |
|---|---|---|---|
| Backend `npm test` (jest) + `nest build` + `prisma validate` | on PR (`backend-ci` job `api`) | unchanged | already proven on `main` |
| Backend DB specs | `database-safety` job | unchanged | already proven |
| Web `vitest`, `eslint`, `vite build` | on PR (job `web`) | unchanged | already proven |
| **Web TypeScript check** (`tsc --noEmit`) | **missing** — `vite build` does not type-check | added to job `web` | yes |
| Edge unittest | 6 test modules only | **+ `test_edge_auth`, `test_result_outbox`, `test_robot_api_reference`** (54 tests; the two newest suites guard EDGE-AUTH-1 and REL-1) | yes (they pass locally on Python 3.12) |
| AI integration | `compileall` only | **+ pytest of `services/ai-integration/tests`** | yes |
| Robot runtime | `integration-ci` | unchanged | already proven |
| Desktop tests | separate repo (`desktop-release-draft.yml`, `native-build.yml` there); not in this repo's CI | unchanged | out of scope |
| Playwright E2E | **none** | new `e2e-smoke.yml`: on demand + weekly, **not** a PR gate; runs 3 specs on the disposable stack | yes — **unproven until it succeeds once** |
| MuJoCo Edge, packaged Desktop, fake-follower chain | none | still none: needs privileged namespaces, a display and a built Desktop; kept as a documented local acceptance run | not automatable on a hosted runner as is |
| Physical SO-101 | never in CI | never in CI | — |

## 3. Gaps that remain
1. Playwright is not a required PR check; weekly smoke only after the workflow is proven.
2. Edge sandbox/MuJoCo suites and the Desktop chain are not on hosted runners.
3. Some old Playwright specs are stale or need a special fixture (`python-lab.spec.ts` has 5 failing tests; `blockly-simulation.spec.ts` needs the WF03 fixture; `acc1-real-auth-ui.spec.ts` needs real GoTrue); they are left failing visibly, not skipped.
4. The Desktop repository's own test run is not wired into this repository's PR checks.
