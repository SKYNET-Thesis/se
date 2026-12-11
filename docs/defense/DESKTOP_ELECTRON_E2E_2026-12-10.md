# Desktop Electron E2E — packaged VISTA Lab Station 0.3.7 (2026-12-10)

Written for: the VISTA team and the supervisor. Result: **PASS on the local disposable stack with the fake follower** (2 consecutive runs). **Not a physical-robot result.**

## Setup (all disposable, loopback, test identities only)
| Part | What |
|---|---|
| Web | Real Chrome (`/usr/bin/google-chrome`, Playwright) against the Vite app |
| API / DB | Education API :3101 on PostgreSQL 17 (tmpfs). Migration AB applied. Auth = the repo's local auth stub (no Supabase) |
| Simulation Edge | `vista_edge.agent` from Edge source `09a6fc6`, **MuJoCo 3.17.0** (pinned) |
| Desktop | The **packaged 0.3.7** `.deb` from `FINAL_RELEASE_2026-12-09/desktop-0.3.7/`, **extracted with `dpkg-deb -x` (not installed)** and launched through Playwright `_electron`. Test user-data dir; env only: `VISTA_EDUCATION_API`, `VISTA_SUPABASE_URL` (stub), `VISTA_DESKTOP_TEST_USER_DATA`, `NODE_ENV=test` |
| Station fixture | `scripts/defense_desktop_station_fixture.py` writes `so101-pair.json` (synthetic serials `DEMOLEADER0001`/`DEMOFOLLOWER0001`, valid calibration JSON, school id), `execution.json` (Edge dir, python, identity, model dir). **No commissioning file → the Desktop runs the fake follower and says so.** The SO-101 model directory is copied from the repo (`web/robot-edu/public/assets/so101`) into the user-data `model/` |
| Device binding | **Official flow, no manual SQL**: `scripts/defense_demo_device.py` calls `POST /education-admin/organizations/:org/devices {robotId}` as the demo School Admin, then enrols with the Edge enrolment protocol. Idempotent |

Equivalence caveat: an extracted `.deb` runs the same Electron binary, `app.asar` and bundled edge-runtime as an installed one, but **an actual `dpkg -i` install was not done** (it must not touch the Owner's machine). Treat as "packaged, not installed".

## Flow exercised (spec `web/robot-edu/tests/e2e/desktop-electron-demo.spec.ts`)
Student Web (Blockly → real MuJoCo, Python L2 → real MuJoCo, Submit) → Instructor grades and releases → UI5 approval dialog → **Desktop Operator login** → Approved Programs → select the program → confirm → **Start Execution** → fake follower → `COMPLETED` (`physical=false`, `engine=fake-follower`, 4 steps done) → Student Web shows the result (`GET /me/robot-executions` and the assignment page). Screenshots `FEEDBACK_COMPLETION_2026-12-10/rehearsal/d1…d5`.

## Device-binding negative checks (`defense_demo_device.py --verify`)
Wrong robot, a robot the school is not entitled to, Instructor / Student attempting to register, another school's admin, and a revoked device (→ 401 on `robot_execution --list`): all PASS. SEC-1 holds: a device only sees executions of the robot it is bound to.

## Problems found and fixed while getting to PASS (all in test harness, none in Desktop)
1. Test user needed `so101-pair.json` with alphanumeric serials (hyphens are rejected by the Desktop's strict parser).
2. Stub user ids had to equal the seeded `authUserId`.
3. `window.confirm` in Electron is native; the spec replaces it in the renderer (`window.confirm = () => true`) — it stands for the Operator's confirmation click, which a real person gives.
4. The user-data `model/` directory must contain the SO-101 URDF/meshes (the Desktop passes it as `VISTA_SO101_MODEL_DIR`); without it the Edge reports `MODEL_MISSING` and the execution stays `APPROVED`.
5. Each run leaves an active Lab Session; `web-closure.spec.ts` expects none, so clear them (disposable DB) before running it after this spec.

## Not covered
Physical SO-101 (NOT VERIFIED), a true `.deb` install, the AppImage, Windows/macOS builds, commissioning-backed real follower, runtime `5415cb2` telemetry.
