# VISTA Final Release V2 — 2026-12-09 (supersedes the Checkpoint A candidate)

Status: **release candidate V2 — local only: not pushed, not merged, not deployed, not accepted.**

## What changed since Checkpoint A (`e3b1be9`)
- `6b3a02c` UI5: Physical Robot Approval moves into a dialog. The submission pages keep a compact "Physical Robot Demonstration" card (Review & Approve / View Requirements / View Details / View Execution / View Result). Robot choice, Fake Follower vs Real SO-101, the real-robot confirmation, eligibility and execution status live in the dialog. Approve API payload and server rules unchanged; the dialog never starts a robot (the Operator still does, at the Desktop Station).
- `a15f76e` README shows the approval dialog.
- Web files only (`RobotExecutionPanel`, `SubmissionReviewDetail`, `TeacherSubmissionReview`, their specs, `web-closure.spec.ts`). Backend, Edge and Desktop sources are untouched, so Desktop 0.3.7 (`58b4ada`) and Edge `09a6fc6` artifacts stay valid.

## Evidence
- Web: `tsc` 0 errors; eslint 0 errors; vitest 206 files / 1459 tests pass; `vite build` OK.
- Real stack (disposable PG17 + API + MuJoCo Edge, real Chrome): `web-closure.spec.ts` 4/4 — Student Blockly (real drag and drop) and Python → MuJoCo → Submit → Instructor opens the dialog → approves for the fake follower (double click = one request, one APPROVED row) → ineligible refused → Student sees no approval controls. Dialog checked at 1440/1366/768/390 (no horizontal overflow, footer reachable).
- Packaged Desktop 0.3.7 + Edge `09a6fc6` + fake follower: Operator login → listed → started → COMPLETED (4 steps, `fake-follower`, `physical=false`) → Student `/me/robot-executions` shows COMPLETED without serial/device/plan hash; Instructor "View Result" shows it.
- Backend was not changed since the Checkpoint A run (tsc clean, jest 2311 passed, 0 failed).
- Screenshots: `FINAL_RELEASE_2026-12-09/ui5-shots/`. The "Real SO-101" screenshot mocks `robot-execution-capabilities` (UI only; no approve request was sent). Shots taken before the last fix show "Robot commands: Not reported" (the count now falls back to the Edge report).

## Production preflight (read-only, public endpoints and git/CI only)
- `https://api.skynex.best/api/v1/health` → 200, postgres up. `/api/v1/version` → `gitSha d1e61851…` = `origin/main`. `https://skynex.best/` → 200. Unauthenticated `robot-execution-capabilities` → 401.
- Diff `origin/main..release` : 45 commits, 344 files, +17693/−1538; **0** files under `database/`, `.github`, infra; fast-forward over main.
- **NOT VERIFIED** (no credentials): Production DB state (is scope AA `python_robot_executions` applied?), `robot_devices.robot_id`, `robot.control` assignments, feature flags (`ROBOT_EXECUTION_ENABLED`, `ROBOT_PHYSICAL_EXECUTION_ENABLED`, `VISTA_IOT_*`).
- Note: the AA migration is in `main` and its manifest, so no migration is added by this release; the API answers `ROBOT_EXECUTION_NOT_AVAILABLE` and the new card stays hidden while the table or flag is off. Open PR #333 ("NOT approved for Production") is the scope-AA DB release and conflicts with the current base.
- CI of the release branch: none yet (not pushed). Last `main` Education CI: success on `d1e6185`.

## Rollback
Same as the Checkpoint A report: revert the merge via a new PR or redeploy `d1e6185`; no migration to undo.
