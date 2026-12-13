# VISTA Web/API + Desktop 0.3.11 — Owner release review (2026-12-13)

**Not FULL SYSTEM ACCEPTED:** no real SO-101 was used. Nothing was merged, deployed or migrated in Production by Claude. Exact CI results for the final commits are in the two PR descriptions.

## 1. What is released
| | Web/API | Desktop |
|---|---|---|
| PR | SKYNET-Thesis/se#362 (base `main`) | leduc121/vista_lab#22 (base `main`) |
| Production today | `main` `c0c820b` | 0.3.9 merged (#21) |
| Version | — | 0.3.11, built from `e126d05` |

Installers (built locally on Linux x64, not committed, not published), under `vista-lab-station-queue/dist/phase6-candidate/`:

| File | SHA-256 |
|---|---|
| `VISTA Lab Station-0.3.11-amd64.deb` | `73c6d540f66be04b6719a304c91d8ca89163fa84b9768aec2cdbaf6eff9936d9` |
| `VISTA Lab Station-0.3.11-x86_64.AppImage` | `3c6166e7b75a0e7334b555aee4d9a43e2c851648d80859ce7eedda3c65e1915e` |

Both: `build-info.json` commit `e126d05`, `dirty: false`; the SO-101 URDF and 13 STL meshes are inside the package (no network needed); the packaged binary passed the one-click setup run (5 checks) with a Fake Follower. Installing the `.deb` on the station itself was not done.

## 2. Release order (details and rehearsal: `docs/operations/MIGRATION_AC_DEPLOY_RUNBOOK.md`)
Migration **AC must be applied before the deploy**: the deploy's read-only schema gate refuses a build with an unapplied migration.

1. **Before:** no robot program waiting or running; ask Instructors not to approve until step 5. Approvals C1 (lives until the Lab Session ends) and C2 (queue, one at a time) were accepted by the Owner.
2. **Merge se#362.** Record the merge SHA. CI on `main` runs; the automatic deploy stops at the schema gate (expected, running system untouched).
3. **Production Database Release:** scope `AC`, `backup_mode=logical`, `expected_main_sha=<merge SHA>`. Stop if the plan lists anything besides AC. Backup job (with restore test) must pass. Approve `production-database-apply`; verifier `ac` must pass.
4. The workflow's `resume-deployment` job starts **Education CI (deploy)**; approve `aws-demo`. API then Web.
5. **Smoke Web/API:** health endpoint; Student opens a Python assignment, Run & Evaluate, Submit; Instructor opens submissions, grades, approves two programs for one robot in a Lab Session (both accepted), revokes both.
6. **Merge vista_lab#22.**
7. **Install 0.3.11** (`sudo apt install ./"VISTA Lab Station-0.3.11-amd64.deb"`), verify the SHA-256 first.
8. **Update the station's Edge agent** to the merged `edge/ubuntu-agent` release. The installed agent lists only the first 50 approved programs and reports a refused claim without its reason (Desktop then shows a generic "server refused" message).
9. **Operator sign-in** (instructor or School Admin with `robot.control`); Robot Setup only if the binding must change (it asks before suspending an Edge Device).
10. **Check:** Approved Programs lists the programs approved in Production; status shows Production API and the bound robot. Do not press Start on a real robot until physical acceptance.

**Rollback:** API/Web: previous image through the workflow's rollback action (`rollback-guard` applies). AC: the rehearsal SQL (refuses while a robot has several open rows) or restore the verified backup. Desktop: reinstall 0.3.9.

## 3. Software acceptance matrix
"Prod" = deployed and accepted in Production. Nothing below is in Production yet unless it says M (merged earlier and deployed with `c0c820b`).

| Item | Implemented and tested | Prod | Physical | Note |
|---|---|---|---|---|
| F3.1 Blockly L1 / Python L2 | PASS | M | — | |
| F3.2 Run & Evaluate (MuJoCo, Twin, verdict) | PASS | M | — | |
| F3.3–F3.4 Immutable submission, Instructor review | PASS | M | — | |
| Grade, then separately approve/reject | PASS | pending | — | ten-student chain |
| F3.6 Approved queue, several per robot, all pages | PASS | pending | — | needs AC |
| One program at a time, Operator picks and starts | PASS (Fake Follower) | pending | **pending** | |
| COMPLETED / FAILED / STOPPED back to LMS | PASS (Fake Follower; STOP from the Desktop window) | pending | **pending** | |
| Changed / superseded / inactive student never runs, reason shown | PASS | pending | — | |
| F3.8 Operator sign-in with the Homepage SO-101 3D | PASS | pending | — | offline assets |
| One-click Robot Setup | PASS (Fake Follower, fake API) | pending | **pending** | not tried with a real school account |
| F4 Documentation | written; Owner review pending | — | — | |
| F5 Python editor / IDE / Preview / course import-export | PASS | M (fix in this PR pending) | — | |
| F6 Test cases and matrix | PASS | — | — | `VISTA_TEST_CASE_MATRIX_F3_F7.md` |
| F7 model registry, adapter refusing out-of-range actions | PASS | M | — | |
| F7 prompt → external VLA inference → MuJoCo → Twin | **BLOCKED** | — | — | needs unit/zero mapping, camera source, provider access; no result is simulated |

Verified how: `ten-student-chain.spec.ts` 10/10 on a disposable stack with the Desktop 0.3.11 window; Desktop `npm test` 27 + 231 pass; Edge unit tests 145 pass (10 skipped); AC rehearsal; PR CI.

## 4. Still blocking or open
**Blocks the release:** nothing found in software. The release needs the Owner's merge and the two approval gates.
**Open, not blocking:**
- Window between AC and deploy: the old API accepts a second approval; an old claim colliding with a running program returns HTTP 500 (nothing runs twice).
- `npm run test:installer` fails on `assemble-download-release.test.cjs` (CLI arguments out of date) and needs a release manifest not produced locally; the files involved are unchanged from `main`.
- F4 documents not yet reviewed by the Owner.

**Needs a real SO-101 only (later):** motor movement from an approved program, physical STOP, Twin from real telemetry, pose/calibration check, one-click setup against the real Follower, TC-PHY-01…03 (`../final-teacher-completion/VISTA_DEMONSTRATION_CHECKLIST.md` section C).

## 5. Untouched
No motor command, no serial device, no change to calibration, binding, joint limits, REST pose, servo IDs or execution mechanics. The Owner's Edge identity file is unchanged. The machine rebooted during this work (18:12); the Production Edge agent came back on its own and was not stopped or restarted by Claude.
