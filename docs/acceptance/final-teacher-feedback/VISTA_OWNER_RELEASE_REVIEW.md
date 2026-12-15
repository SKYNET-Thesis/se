# VISTA Web/API + Desktop 0.3.11 — final release gate and Owner guide (updated 2026-12-14)

> **15/12:** version, hash và thứ tự phát hành trong file này đã cũ (0.3.11). Dùng `VISTA_PRODUCTION_RELEASE_2026-12-14.md`; chỉ mục 4 (nâng runtime robot) còn dùng.

**Verdict: READY FOR PRODUCTION RELEASE** (software), provided both PRs show green CI on the HEADs named in their descriptions.
Not "release verified": nothing was merged, deployed or migrated by Claude. Not FULL SYSTEM ACCEPTED: no real SO-101 was used.

Acceptance matrix: `VISTA_FINAL_ACCEPTANCE_2026-12-15.md`. Production today (checked 2026-12-14, read-only): `https://api.skynex.best` health `ok`, ready `ready`, version `c0c820b`.

## 1. Gate results
| Gate | Result |
|---|---|
| Packaging | DEB installed with `apt` into a clean Ubuntu 24.04 container and driven: sign-in screen, SO-101 3D, no asset from outside the package, one-click Robot Setup 5/5 (Fake Follower, fake API). AppImage (extracted) the same. |
| Migration and deploy order | rehearsed; AC before the deploy (`docs/operations/MIGRATION_AC_DEPLOY_RUNBOOK.md`) |
| Old API on new schema, the 2 failing specs | explained and probed; no data or state damage (runbook §3) |
| Student → Instructor → Operator, ten students | 10/10 with the packaged Desktop 0.3.11 (grading, approve/reject, queue of 6, paging 4+2, duplicate claim, one at a time, COMPLETED, STOP from the Desktop window, result on the Web LMS) |
| Same, with the installed Simulation Edge and the upgraded robot runtime | 10/10 (§4) |
| FAILED, claim races, safety refusals | API database specs and Edge unit tests (CI) |

### `npm run test:installer` still fails — not a defect of 0.3.11
It is the gate of the **v0.1.1 public download channel**: `assemble-download-release.cjs` exits 2 because it accepts only version 0.1.1, and `validate-download-release.cjs` looks for `releases/v<current>/manifest.json`, which exists for 0.1.1 only. It also needs CI provenance files and the 0.1.1 installers (the local copies do not match that manifest). The scripts, `install.sh` and the test are unchanged from `main`; nothing was skipped or relaxed. The gate for this release is `npm run test:package` (the container install above) plus the transitive packaging test in `npm test`.
Related, outside this release: the web Homepage and Download page still offer the old public builds (0.1.0 / 0.1.1). 0.3.11 is handed over directly.

## 2. Release artifacts
| | Web/API | Desktop |
|---|---|---|
| PR (base `main`, ready for review) | SKYNET-Thesis/se#362 | leduc121/vista_lab#22 |
| Version | — | 0.3.11, built from `19c0675` (`dirty: false`) |

Installers (built locally, not published), in `vista-lab-station-queue/dist/phase6-candidate/`:

| File | SHA-256 |
|---|---|
| `VISTA Lab Station-0.3.11-amd64.deb` | `09966f0e19de79cf126f64115f6be3d51a8fb44554028bd0244ae90f6e4c3692` |
| `VISTA Lab Station-0.3.11-x86_64.AppImage` | `6e363a8a23718336a5339d5adbc1c0a48e3593805dd58ef1656820aad547c90b` |

Dependency: se#362 must be merged, migrated and deployed **before** vista_lab#22 is used in Production. Each PR can be merged on its own; the Desktop relies on the new API only after the deploy.

## 3. Owner steps
| # | Step | Stop if |
|---|---|---|
| 1 | Production now: `GET /api/v1/health/ready` and `/version`; Simulation Edge online in the Web UI | not healthy |
| 2 | Run `docs/operations/sql/ac_preflight_readonly.sql`; confirm the backup configuration (runbook §4) | open robot programs, unexpected indexes |
| 3 | Merge se#362; note the merge SHA. The automatic deploy fails at the schema gate: expected | |
| 4 | Production Database Release: scope `AC`, `logical`, that SHA; check the plan and `restoreTestPassed`; approve apply; run `ac_postcheck_readonly.sql` | plan lists more than AC; backup or verifier fails |
| 5 | Approve the AWS deployment that the workflow dispatches | |
| 6 | Smoke (runbook §4 step 8), post-check again | |
| 7 | Merge vista_lab#22 | |
| 8 | Check the SHA-256, `sudo apt install ./"VISTA Lab Station-0.3.11-amd64.deb"`; then upgrade the robot runtime (§4) | |
| 9 | Operator sign-in (`robot.control`) | |
| 10 | Approved Programs shows the Production approvals, the bound robot, Production API. Do not press Start on a real robot | |
| 11 | Simulation Edge still online; one Run & Evaluate completes | |
| 12 | VLA demo (optional, per computer): `bash "/opt/VISTA Lab Station/resources/app.asar.unpacked/vla/setup-vla.sh" --from <lerobot python>`, then AI Models / VLA → Import model → Run Inference | runtime not ready |
| 13 | Notification Center (separate decision, **not part of AC**): `docs/operations/notification-center-release.md`. Until then the API answers 503 and the Web hides the bell | |

Recovery: runbook §5. The workflow rollback action is refused in Production; a code revert alone is refused by the schema gate.

## 4. Edge runtimes on this station
Three separate code folders; upgrading one does not change the others.

| Role | Folder | Changes at release |
|---|---|---|
| **Simulation Edge** (Web LMS; `vista-edge-agent.service`) | `~/.local/share/vista-edge/agent` | **none.** Checked against the new API with a copy: the ten students' Run & Evaluate jobs all completed |
| **Physical Edge** (run by the Desktop for the real SO-101) | `~/.local/share/vista-edge/release-5415cb2` (`execution.json`) | **upgrade required** (below) |
| Local simulation profile | `~/.local/share/vista-edge/release-4fa1fb5` | none |

With the present robot runtime (`5415cb2`) and Desktop 0.3.11: approved programs are listed (6 of 6), but "Mã bài nộp" shows "—", only the first 50 are read and a refused claim gives no reason. Start and STOP with that old runtime were not tested. In one of eight openings during the check the list stayed empty for 60 s; it did not recur and the cause is not proven. Desktop `19c0675` now names a failed listing and logs every listing.

**Upgrade (after step 3, the Desktop closed; `<sha>` = merge commit; does not touch the service or its identity):**
```bash
cd <se checkout> && git fetch origin && mkdir ~/.local/share/vista-edge/release-<sha> && git archive <sha> edge/ubuntu-agent web/robot-edu/public/assets/so101 | tar -x -C ~/.local/share/vista-edge/release-<sha>
cp ~/.config/vista-lab-station/execution.json ~/.config/vista-lab-station/execution.json.before-0.3.11
```
Then set `agentDir` in `execution.json` to `…/release-<sha>/edge/ubuntu-agent`; keep `python`, `identity`, `commissioning`, `modelDir`. Start the Desktop. To go back, restore the copied file.
Checked: the new runtime with the station's `venv-physical` passes the ten-student run on the Fake Follower, reads the existing commissioning file, and uses the same model files; 139 of 140 unit tests pass from the extracted folder (the remaining one needs a web source file). `requirements.txt` is unchanged.

## 5. F3–F7
"Prod" = deployed and accepted in Production.

| Item | Implemented and tested | Prod | Physical |
|---|---|---|---|
| F3 Blockly / Python, Run & Evaluate, immutable submission, review | PASS | already live | — |
| F3 grade, separate approve/reject, approved queue, one at a time, STOP, results | PASS | after release | pending |
| F3.8 Operator sign-in with the SO-101 3D; one-click Robot Setup | PASS | after release | pending |
| F4 documentation | written; Owner review pending | — | — |
| F5 editor, IDE, Preview, course import/export | PASS | mostly live | — |
| F6 test cases and matrix | PASS | — | — |
| F7 (approved scope): import from Hugging Face, prompt, real inference, show actions | PASS locally on GPU (packaged Desktop); not covered by CI | after release | not in scope |

**Physical robot acceptance: NOT PASSED (not run).** Motor movement, physical STOP, Twin from telemetry, pose/calibration, one-click setup on the real Follower, TC-PHY-01…03. Approvals for the real robot additionally need physical execution enabled on the API and the station's commissioning file; neither was changed or tested.

## 6. Untouched
No motor command, no serial device, no change to calibration, binding, joint limits, REST pose, servo IDs or IoT configuration. The Simulation Edge service (`vista-edge-agent.service`; the computer was rebooted on 2026-12-14, it started at boot, 0 restarts) and its identity were not stopped, restarted or modified. No file in the installed Edge folders was changed. Two early VLA test runs on 2026-12-14 opened the real Desktop profile `~/.config/vista-lab-station` through `XDG_CONFIG_HOME`: they appended log lines and browser cache, the station check refused to list anything, no motor command; the test scripts now use a temporary profile.
