# CI readiness audit (2026-12-10) — LOCAL CI VALIDATION / GITHUB CI NOT VERIFIED

Nothing was pushed. Every number below comes from running the same commands locally; GitHub Actions was **not** run.

## Workflows reviewed
| Workflow | Trigger | Runtime | Services / install | What it runs | Verdict (local review) |
|---|---|---|---|---|---|
| `backend-ci.yml` | PR, push, dispatch | Node 22 | `npm ci` (+ cache) | api: `prisma generate`, `npm test`, `build`, `prisma validate`; web: `tsc --noEmit`, `npm test`, lint, build; docker builds; DB safety | OK. `npm test` (Jest) runs DB specs as skipped without DB vars by design; DB coverage is in `database-bootstrap` |
| `database-bootstrap.yml` | PR/push on db, scripts, api paths | Py 3.12, Node 22 | PostgreSQL 17 service + RustFS (digest-pinned) | bootstrap, safety tests, **staged M then AB applied**, `tests/database_staged` (M and the new AB test), `jest --testPathPatterns '(db|int)\.spec'` with minimum counts and no skips, full `jest --runInBand` | OK. AB is applied before the DB specs, so `school-ai-model.db.spec` runs. New `test_staged_ab_migration.py` is picked up by the same step (same env var `VISTA_STAGED_M_DATABASE_URL`) |
| `edge-ci.yml` | PR | Py 3.12 | `pip install -r edge/ubuntu-agent/requirements.txt` (**mujoco==3.17.0**, cryptography) | unittest list incl. `test_mujoco_engine` | OK; 3.17.0 installs on 3.12. 10 tests skip (need lerobot 0.6.0 / sandbox namespaces), same as before |
| `ai-ci.yml` | PR | Py | none | `compileall` + pytest of `services/ai-integration` | OK |
| `e2e-smoke.yml` | **dispatch / schedule only** | Node 22, Py 3.12 | `local_integration_stack.sh` | 3 specs (security matrix, grading, Lab Session); artifact `test-results` retention 7 days | Not a PR gate. Not extended: the new browser specs depend on the defense dataset and the packaged Desktop, not on that stack |
| `database-migration-safety.yml`, `integration-ci.yml`, others | PR | — | — | inventory / runtime checks | not touched |

YAML of all 12 workflows parses (`yaml.safe_load`).

## Local validation (sequential, this session; MuJoCo 3.17.0)
| Check | Result |
|---|---|
| `education-api` `tsc --noEmit` | clean |
| `education-api` Jest, 27 suites for course import/export/xlsx/duplicate, python-lab, robot-execution, device, school-ai-model **including the DB specs on PostgreSQL 17** | 27 suites, **328 tests passed, 0 skipped** |
| web `tsc --noEmit` | clean |
| web Vitest (all) | **208 files, 1465 tests passed** |
| Edge unittest (CI list) with MuJoCo 3.17.0 | 116 run, OK, **10 skipped** (`run with the LeLab venv python (lerobot 0.6.0)`) |
| Staged AB isolated test (`tests/database_staged/test_staged_ab_migration.py`) on the disposable DB | 5/5 pass. The three staged **M** tests fail on my local DB only because M is not applied there (CI applies M first) |
| Playwright (Chrome): `web-closure` 4/4 (MuJoCo 3.17.0), `python-editor-qa` 1/1, `ai-models-browser` 3/3, `course-import-export-browser` 4/4, `desktop-electron-demo` 1/1 ×2 | PASS |
| Not run locally | web lint, web production build, docker image builds, `database-bootstrap` as a whole, `ai-ci` pytest this round |

## Gaps (no test was skipped or deleted)
1. Playwright specs are not PR gates. The new ones are manual/local; `desktop-electron-demo` skips itself without `VISTA_E2E_DESKTOP_APP`.
2. `web-closure` (real MuJoCo) is not in CI; MuJoCo is covered in CI only by `test_mujoco_engine`.
3. `services/digital-twin` pins `mujoco==3.3.6` while Edge pins 3.17.0 — a deliberate separate service; align only with an Owner decision.
4. GitHub CI: **NOT VERIFIED** until the branch is pushed with approval.
