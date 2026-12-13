# VISTA — final acceptance F3–F7 (software completion and release readiness)

Date 2026-12-13 · Author: Claude 02 · Branch `feat/final-teacher-completion` (PR SKYNET-Thesis/se#362, **draft**, base `main`) · Desktop PR leduc121/vista_lab#22 (**draft**).
Physical SO-101 acceptance: **NOT DONE — no robot was attached; nothing in this report claims it.** Fake Follower ≠ Physical Robot · MuJoCo ≠ Physical Execution · CI green ≠ Production deployed · Build success ≠ accepted.

## 0. State found at the start
`main` = `c0c820b` (PR #361 merged). Merged earlier: #358 (final demo release), #359 (Coding Studio), #360, #361 (Notification Center), vista_lab#21 (Desktop 0.3.9). Open and untouched (teammates): #357, #356, #352, #351. Nothing of this report is deployed by me; Production state was not queried.

## 1. Conflicts found (not silently resolved)
| # | Conflict | Decision taken | Owner must confirm |
|---|---|---|---|
| C1 | Frozen decision "approval valid 600 s to START" vs requirement "approval must not be lost because the Operator opened Desktop late; separate durable approval from per-run lease" | approval now lives until its **Lab Session ends** (`start_before` = session end); the per-run lease stays the heartbeat (`DEVICE_LOST_SECONDS`); claim re-checks the session, hash, binding | YES — relaxes a freshness guard; the Operator's physical confirmation and the session bound remain |
| C2 | "One open execution per robot" (migration AA) vs "several APPROVED at once, one running" | migration **AC** (index-only): exclusivity moved to CLAIMED/RUNNING; claim on a busy robot → `ROBOT_BUSY`, program stays queued | YES — Production migration, not applied; needs backup, plan, verifier `ac` |
| C3 | Homepage 3D URDF vs Desktop URDF | same SO-101 model/meshes; the two files differ only in two joint-limit values (Desktop keeps its calibrated limits, deliberately untouched) | no |
| C4 | Requirement "REJECT" as a decision vs API (approve only) | added `POST …/reject` (recorded as CANCELLED / `REJECTED_BY_INSTRUCTOR`, no schema change) | no |

## 2. Status by item
Legend: I = IMPLEMENTED, L = LOCAL-TESTED, C = CI-GREEN, M = MERGED, N = NOT VERIFIED, B = BLOCKED, D = DEFERRED.

### F3 — end-to-end
| Item | Status | Evidence / note |
|---|---|---|
| F3.1 Blockly L1 + Python L2, workspace from assignment | M | PR #358/#359; golden + editor specs |
| F3.2 Run & Evaluate one job, MuJoCo, Twin autoplay, PASS/FAIL/NOT_EVALUATED | M, L | web-closure 4/4 + fake-follower-chain 1/1 with real MuJoCo 3.17 (earlier today) |
| F3.3 Immutable submission, versions, hashes | M | DB specs in CI |
| F3.4 Instructor review of all submissions | M | learning specs |
| F3.5 Approve / **Reject** / Revoke, eligibility, bound to submission+plan hash+session | I, L | `robot-execution*.spec.ts` on PostgreSQL (172/172 for python-lab+notifications) |
| F3.6 Desktop queue = all approved (6 of 10), paging, persistence, no 600 s loss | I, L | `robot-execution.queue.db.spec.ts`; Desktop `readApprovedQueue` 4/4 |
| F3.7 Operator selects one; one at a time; STOP; results sync | I (software), L (fake follower contract), **B (physical)** | queue + classroom specs; checklist section C unexecuted |
| F3.8 Desktop login with the Homepage SO-101 3D | I, L | **Correction applied**: first attempt (small Twin-viewer arm on a dark plane) was wrong and was replaced. Now `renderer/login-robot.js` ports the Homepage hero scene: web `home-lab/robotScene.ts` (URDF `/assets/so101/urdf/so101_new_calib.urdf` + 13 STL meshes, materials, key/rim/fill lights, RoomEnvironment, ACES, navy `0x0b1023`), `home-v2/V2Scene.tsx` (hero rig, ready pose), `HeroChapter.tsx` (joint labels). Meshes byte-identical to the Web; URDF differs only in two joint-limit values (Desktop calibrated limits kept). Electron screenshots 1366×768 and 1920×1080 match the reference; loading state; SVG only if WebGL/assets fail |

### F4 — documentation
I (written from code and introspected schema): five documents in this folder + Mermaid diagrams (context, container/component, ERD, three sequences, simulation-vs-physical). Not yet reviewed by the Owner. SVG/PNG exports: D.

### F5
| Item | Status |
|---|---|
| F5.1 Python editor (highlight, `robot.*` completion from the real API list, format, diagnostics, Bluloco Light) | M (earlier PRs); not re-audited visually this turn |
| F5.2 IDE UI/UX (toast covered Lab tabs <1024 px fixed in this PR) | L: ide-ux-browser 4/4 |
| F5.3 Preview vs Run & Evaluate | M; no change this turn |
| F5.4 Course import/export (preview, duplicate, ID remap, confirm, rollback, idempotency, round trip, no personal data/secrets) | I, L: 149/149 on PostgreSQL (import, export, xlsx, package) — already existed; nothing added |

### F6
Matrix: `VISTA_TEST_CASE_MATRIX_F3_F7.md`. Local runs: see matrix. CI of PR #362: see §4. Full Web Vitest and full API Jest were **not** run locally (left to CI).

### F7
| Item | Status |
|---|---|
| Model registry (Evo-1 SO-101 pinned `final-40k`, checksum-gated READY) | M |
| Real inference of the external checkpoint | L, 2026-12-10, CPU, synthetic input: chunk 50×6 produced (shape only) |
| Action → plan adapter + Edge validator | M; real output **refused** (units not SO-101 degrees); no clamping |
| Prompt → provider → plan → MuJoCo → Twin end to end | **B** |
Needs from the Owner: (1) unit/zero-point mapping of the checkpoint, (2) a real camera source with the training views, (3) the integration target (Desktop adapter vs stand-alone tool) and GPU/provider access. No inference result is invented; physical VLA control is out of scope.

### Desktop
| Item | Status |
|---|---|
| Version | 0.3.10 in vista_lab#22 (draft); 0.3.9 is merged (#21) |
| Operator-only login, no student programming | M (0.3.8+) |
| Approved queue (all pages), search, classroom filter | I, L |
| DEB / AppImage of 0.3.10 | **Built locally (not installed on the station, not published)**: `VISTA Lab Station-0.3.10-amd64.deb` sha256 `d7e824e9c1e071e85fd4190f964c4de674083d79c975750dfee977de7e9616a7`, `VISTA Lab Station-0.3.10-x86_64.AppImage` sha256 `952106e4cdd4255a8582cc089100334c82b1f6fbe53d85103c4c1bd38d5d00db`; deb metadata Package vista-lab-station, Version 0.3.10, amd64; app.asar contains `login-robot.js`, the URDF and the STL meshes; unpacked binary launched (8 s, then closed). Login/operator auth through the packaged build against a real account: NOT VERIFIED |
| AI Models page | M (0.3.9) |
| Physical run | **B** |

## 3. Safety statement
No motor command was sent. No serial device was opened (none attached). No change to servo IDs, ports, baud rate, calibration, REST pose, joint limits, Leader/Follower mapping, device identity, station binding, robot runtime or Edge Production. The Owner's Simulation Edge was not touched. Not done: deploy, Production migration, Production secrets, merge, force-push.

## 4. CI
PR #362 at commit `062b1ac`: **CI-GREEN** — api, web, unit, docker, runtime, ubuntu-agent, database-safety, validate-inventory, fresh-bootstrap ×2, syntax ×2, e2e-demo, e2e-lms, e2e-robot-sim all pass; deploy-api, deploy-web, schema-gate, rollback-guard, changes skipped by design. (An earlier run failed on 8 database tests that pinned the manifest tail; fixed for scope AC, not weakened.) CI green ≠ deployed. The Playwright chain is the existing web-closure/fake-follower-chain; the 10-student fixture is proven at service/PostgreSQL level, not in Playwright. Desktop PR vista_lab#22 CI: not checked here.

## 5. Release package (for the Owner)
1. Merge se#362 (software) → decide C1/C2 → backup → `production-database-release` plan/apply **scope AC** → postflight verifier `ac` → deploy API/Web. The new API tolerates the old index (a second approval is then refused as before) — by code reading, **not tested**.
2. Merge vista_lab#22 → build 0.3.10 DEB/AppImage → install.
3. Physical acceptance: `final-teacher-completion/VISTA_DEMONSTRATION_CHECKLIST.md` section C, with the Owner at the robot.
Rollback: AC — recreate the old index (only possible while ≤1 open row per robot) and drop the two new ones; API — redeploy the previous image; Desktop — reinstall 0.3.9.

## 6. Not verified / blocked (complete list)
Physical TC-PHY-01/02/03 · physical telemetry-driven Twin · Production API version/state · `robot.control` on Production · AC on Production · DEB/AppImage 0.3.10 · VLA prompt-to-simulation with an external provider · outbox retry for a RUNNING execution after API recovery · demonstration video.

## 7. Update 2026-12-13 (after the Owner's decision)
**Decided by the Owner:** C1 (approval lives until the Lab Session ends) and C2 (several approved programs may queue per robot; one runs at a time) are ACCEPTED. Merge, Production deploy and Production migration still need separate confirmation.

| Item | Status | Evidence |
|---|---|---|
| Approval bound to one submission and its plan hash; revoked / tampered / removed-student / ended-session approvals never run | IMPLEMENTED, LOCAL-TESTED | `assertStillApproved()` at claim (`SUBMISSION_CHANGED`, `STUDENT_NOT_ACTIVE`, row cancelled, not re-queued); submission program is immutable by trigger; new spec case in `robot-execution.queue.db.spec.ts`; python-lab + notifications 17 suites / 173 tests PASS on PostgreSQL 17; API `tsc` clean |
| Claim retry idempotent, second device refused, one active program per robot, Stop reaches the device, first final state stands, student sees STOPPED | LOCAL-TESTED | same spec |
| `source_sha256` / `program_version_id` copied onto the execution row | NOT DONE (by design) | would turn AC into a column migration; the values are read from the immutable submission and shown to the Operator |
| Migration AC review + deploy/rollback runbook | DOCUMENTED | `docs/operations/MIGRATION_AC_DEPLOY_RUNBOOK.md`; rollback SQL `docs/operations/sql/ac_robot_execution_queue_rollback_rehearsal_only.sql` rehearsed (rollback + re-apply) on a disposable local PG17 only |
| Old API image on new schema / new API on old schema | NOT VERIFIED against deployed images | code reading only; runbook says deploy API first, then AC |
| vista_lab#22 CI | native builds (Linux AppImage+deb, Windows nsis, macOS dmg) PASS on the previous head | re-check after any new push |
| Desktop wording for the new claim errors (`SUBMISSION_CHANGED`, `STUDENT_NOT_ACTIVE`, `ROBOT_BUSY`) | NOT VERIFIED | the claim path runs in the Edge agent; the codes come back as API errors, no dedicated Operator message was added |
| Desktop installer rebuild | REQUIRED, done with the Desktop PR | Desktop source changed (approved-program cards show class, submission, version, grade) |
| Playwright 10-student chain | PASS 10/10 (local, disposable stack) | section 8 |
| Physical TC-PHY, VLA end-to-end | BLOCKED | no SO-101, no unit mapping or camera source |

## 8. Ten-student chain, local E2E (2026-12-13)
`web/robot-edu/tests/e2e/ten-student-chain.spec.ts`, real PostgreSQL 17 (disposable), real API, real Web LMS, real Desktop (Electron) window, my own Edge agent on the Fake Follower / MuJoCo. **No physical robot, no Production system, no migration applied to Production.**

| Step | Result |
|---|---|
| 0 Setup: 10 Students, robot allocated, Lab Session open | PASS |
| 1 Students: Python assignment, Run & Evaluate in Simulation (MuJoCo, verdict PASS), Submit. Student 1 through the real browser UI, 2 to 10 through the same API calls the UI makes | PASS |
| 2 Instructor: reviews 10, grades with rubric, releases; grading alone creates no approval and no queue entry | PASS |
| 3 Instructor: 6 approved (first through the real dialog), 2 rejected, 2 left pending; duplicate approval refused (`ALREADY_APPROVED`); `physical:true` refused (`PHYSICAL_EXECUTION_BLOCKED`) | PASS |
| 4 Operator queue (Edge CLI the Desktop uses): exactly the 6, student name/code, class, assignment, grade, attempt, version, source hash, approver; repeated fetch adds nothing; device API pages of 4 give 4+2 without loss or duplicate | PASS |
| 5 Desktop window: 6 cards with the same facts; rejected and pending absent | PASS |
| 6 Approval safety: revoked, student removed (`STUDENT_NOT_ACTIVE`), plan hash changed (`SUBMISSION_CHANGED`), newer attempt (`SUBMISSION_SUPERSEDED`): each becomes CANCELLED and never runs | PASS |
| 7 Execution: duplicate claim idempotent, second claim `ROBOT_BUSY`, late FAILED refused after COMPLETED; one more program run through the real `edge --run`: COMPLETED, Student sees COMPLETED | PASS |
| 8 Stop: Operator presses STOP in the Desktop window, execution becomes STOPPED | PASS |
| 9 After Stop: late COMPLETED refused, Web LMS and Student show STOPPED, ending the Lab Session gives `LAB_SESSION_REQUIRED` | PASS |

Evidence: `evidence-ten-student/ten-student-evidence.json` (execution IDs and states) and screenshots `evidence-ten-student/ten-01 ... ten-12` (Student, Instructor, Desktop Operator, Stop).

Defect found and fixed by this run: the Edge CLI, and therefore the Desktop, listed only the first 50 approved programs; it now follows every page (a failing page fails the whole listing, never a partial one). Test: `test_listing_follows_every_page_of_the_queue_and_never_shows_a_partial_one`.

Not covered here (stated, not hidden): a second device identity claiming in the browser chain (covered at DB-spec level), device disconnect (`DEVICE_LOST`, DB-spec level), Students 2 to 10 through the browser (API), physical SO-101.
