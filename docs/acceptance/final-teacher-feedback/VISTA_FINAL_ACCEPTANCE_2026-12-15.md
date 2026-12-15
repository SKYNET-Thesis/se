# VISTA — final acceptance, F3–F7 (state on 2026-12-14, for 2026-12-15)

**Verdict: SOFTWARE COMPLETE, ready for the Owner to release.** Nothing was merged, deployed or migrated. **Not ACCEPTED in Production** and **not FULL SYSTEM ACCEPTED** (no real SO-101).

Versions: Web/API PR SKYNET-Thesis/se#362 (code tested at `af61752`; later commits are documentation and evidence only) · Desktop PR leduc121/vista_lab#22 at `19c0675` · Production API `c0c820b` (checked 2026-12-14, read-only).

Status words: IMPLEMENTED · LOCAL_TESTED · CI_GREEN · MERGED · DEPLOYED · ACCEPTED · NOT_VERIFIED · BLOCKED. CI_GREEN is not ACCEPTED.
"Production" column: `c0c820b` = that code is already deployed there; it was not re-accepted in Production in this pass.

## Test runs
| Run | Result |
|---|---|
| API Jest, local | 1913 passed, 516 skipped (database suites), 0 failed; build OK |
| CI `fresh-bootstrap` (PostgreSQL 17 + S3) | integration 530/530, none skipped; full API with database 2385 passed, 44 skipped; database safety and staged-migration tests 428 + 8 |
| CI `web` | Vitest 1658/1658 (226 files), TypeScript, ESLint, production build |
| CI `e2e-lms`, `e2e-demo`, `e2e-robot-sim` | pass |
| Playwright, local, on disposable stacks | blockly-drawer 4, notification-center 3, python-editor-qa 1, course import/export 4, python-lab 6, blockly-simulation 1, **ten-student chain 10/10 with the packaged Desktop `19c0675`** |
| Desktop `npm test` | 27 + 239 passed; UI smoke passed |
| Desktop CI (Linux, Windows, macOS) | pass at `19c0675` |
| Installers | `.deb` installed with `apt` in a clean Ubuntu 24.04 container: sign-in, 3D, offline assets, one-click setup 5/5 (fake follower). AppImage (extracted): startup, 3D, offline assets |

## Matrix
| Requirement | Implementation | Local Test | CI | Production | Evidence | Status |
|---|---|---|---|---|---|---|
| F3 Student Web: Blockly L1 / Python L2 | one workspace per assignment | ten-student, python-lab, blockly-simulation | pass | `c0c820b` | `evidence-2026-12-14/ten-student-packaged-desktop.json` | DEPLOYED |
| F3 MuJoCo, Digital Twin, Submit | Run & Evaluate on the Simulation Edge; immutable submission | same | pass | `c0c820b` | same | DEPLOYED |
| F3 Instructor grading | grade and release, never authorises a run | ten-student steps 2, 9 | pass | `c0c820b` | same | DEPLOYED |
| F3 Physical approval / reject | separate decision bound to submission, hash, robot, Lab Session, instructor, time; lives until the session ends | ten-student steps 3, 6 | pass | not deployed | same | CI_GREEN |
| F3 Approved queue (6 of 10), paging, filters | keyset paging, search, classroom/session filters | ten-student steps 4, 5; database specs | pass | not deployed (needs AC) | `desktop-approved-6.png` | CI_GREEN |
| F3 Desktop execution, one at a time, STOP, results | fake follower | ten-student steps 7–9 (COMPLETED, STOPPED, duplicate claim, late report) | pass (FAILED, device lost, outbox retry: API specs, Edge unit tests) | not deployed | same | CI_GREEN (fake follower only) |
| F4 Architecture, ERD, API, sequences, Twin | `VISTA_*_ARCHITECTURE.md`, `VISTA_EXECUTION_WORKFLOW.md` | 9 Mermaid diagrams render | — | — | this folder | IMPLEMENTED (Owner review pending) |
| F5 Python IDE | highlight, Bluloco Light, completion, format, diagnostics | python-lab, python-editor-qa | pass | `c0c820b` | CI reports | DEPLOYED |
| F5 Blockly | toolbox, drag and drop, → Python, drawer | blockly-drawer, blockly-simulation | pass | `c0c820b` | CI reports | DEPLOYED |
| F5 Run & Evaluate | one job per click | python-lab | pass | `c0c820b` | — | DEPLOYED |
| F5 Course import/export | JSON package and XLSX, preview, duplicates, one transaction | 4 browser specs | pass (database round trip) | `c0c820b` | CI reports | DEPLOYED |
| F6 Unit, integration, E2E, CI, evidence | table above | yes | pass | — | CI of se#362, this folder | CI_GREEN |
| F7 Import from Hugging Face | Desktop "VLA Model Demo" | real download and import in the app | unit tests only | not released | `evidence-2026-12-14/vla-model-and-sample.png` | LOCAL_TESTED |
| F7 Load model, prompt, real inference | SmolVLA `Elbarbary/so101_smolvla@3df582a`, recorded sample observation | real app on GTX 1650, packaged build | **no** (CI has no GPU or model) | not released | `vla-e2e.json` | LOCAL_TESTED |
| F7 Action output shown | 50 × 6 joint values; display only | same prompt twice: identical; other prompt: differs by up to 4.85 | — | not released | `vla-result-prompt-1.png`, `-2.png` | LOCAL_TESTED |
| Desktop: login with SO-101 3D, offline | packaged | container and AppImage checks | pass | not released | package check | LOCAL_TESTED |
| Desktop: Robot Setup one click | never says connected unverified | container, fake follower | pass | not released | package check | LOCAL_TESTED |
| Desktop: Approved Programs states | loading / not configured / empty / offline / auth / API / pagination / timeout; every listing logged | unit tests; four states seen in the preview UI | pass | not released | `tests/program-execution.test.cjs` | CI_GREEN |
| Desktop: Execution History | local records | UI smoke, unit tests | pass | not released | — | CI_GREEN |
| Desktop: installers | 0.3.11 | installed and run | pass | not released | SHA-256 in the Owner guide | LOCAL_TESTED |
| Production: migration AC | index only | rehearsed on disposable databases, preflight/post-check SQL | pass | **not applied** | `MIGRATION_AC_DEPLOY_RUNBOOK.md` | NOT_VERIFIED (Production) |
| Production: API, Web | se#362 | — | pass | `c0c820b` (old) | — | NOT_VERIFIED |
| Production: Simulation Edge | unchanged | new API accepts the installed agent | — | running, not touched | — | NOT_VERIFIED |
| Production: Notification Center | separate staged migration, **not part of AC** | notification specs | pass | table not created by this release | `docs/operations/notification-center-release.md` | NOT_VERIFIED |
| Production: smoke | Owner steps | — | — | not run | — | NOT_VERIFIED |
| TC-PHY-01 move and return | — | fake follower only | — | — | `VISTA_PHYSICAL_ACCEPTANCE.md` | BLOCKED (real SO-101) |
| TC-PHY-02 STOP while moving | — | fake follower only | — | — | same | BLOCKED (real SO-101) |
| TC-PHY-03 Twin from measured telemetry | — | fake follower only | — | — | same | BLOCKED (real SO-101) |

## Acceptance scenarios
Student, Instructor and Operator: covered by the ten-student chain (local, fake follower). School Admin: covered by existing LMS and AI-registry specs (CI). All four still have to be walked through in Production after release.
**VLA:** demonstrate on a computer with the VLA environment (this station: Ubuntu, GTX 1650). It runs in the Desktop, not on AWS; no server part is involved.

## Limits of F7 (state them in the demonstration)
- One recorded observation per run; no camera, no robot state, no closed loop, nothing is executed.
- The checkpoint is a community SmolVLA fine-tune (Apache-2.0). The samples are from its training data: the low error against recorded actions shows correct wiring, **not** real-world performance.
- The older Evo-1 path (registry and action adapter) is unchanged and its real output is still refused by the validator (different units); it is not part of the approved F7 scope.

## Known gaps
- The once-seen 60-second empty list was not reproduced; its cause is not proven. The screen loaded the list once and showed a failure as "no programs"; both failure display and logging are fixed, so a recurrence will name its cause.
- Database specs and full Web Vitest were run by CI, not on this computer.
- `npm run test:installer` (gate of the old v0.1.1 public download channel) still fails, unchanged from `main`; see the Owner guide.
