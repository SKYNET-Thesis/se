# VISTA Final Release Candidate — 2026-12-09

Status: **release candidate, not pushed, not merged, not deployed, not accepted.**

## Sources
| Component | Branch | Commit |
|---|---|---|
| Backend + Web + Edge | `release/vista-final-2026-12-09` | `f93471a` (code = `09a6fc6`, plus README/docs only) |
| Desktop 0.3.7 | `release/desktop-final-2026-12-09` | `58b4ada80de57951d975efb146034d985044c659` |
| Edge runtime source | — | `09a6fc671f1d2ee863b1181606d1107b0673f6a5` |
| Production (read from git/CI only) | `main` | `d1e6185` (last Education CI deploy success 2026-12-05) |

## Diff against Production (`origin/main`)
Linear fast-forward, ~341 files. No database migration, no `.github`, no infrastructure change in the diff.
Contents: W1–W8, ACC1, COURSE-T1, FIX-WF03, SEC-1, REL-1 (result outbox, `result()` expires first), EDGE-AUTH-1 (shared device token), README/docs.

## Test evidence (disposable PG17 / RustFS / API / MuJoCo; no Production, no real robot)
- Backend: `tsc --noEmit` clean; jest `--runInBand` 211 suites passed, 6 skipped suites (env-gated), 2311 tests passed, 0 failed.
- Web: vitest 206 files / 1442 tests; tsc 0 errors; eslint 0 errors; `vite build` OK.
- Edge: unittest OK (skipped 10, env-gated).
- Desktop: 201/201 tests (both api.contract tests pass); packaged .deb/AppImage/unpacked built.
- Playwright (real Chrome → API → PG → MuJoCo Edge): final-web-qa 5/5 (x2), legacy batch 19/19, qa1-student-result pass.
- Packaged Desktop 0.3.7 + Edge `09a6fc6` + fake follower: Operator auth matrix; robot busy; duplicate claim; Web/Desktop STOP; tampered/expired plan; revoked device; operator revoked mid-run; token reuse; API outage → outbox → recovery DELIVERED.

NOT run: stale legacy `python-lab.spec.ts` (5 failing, pre-existing), `blockly-simulation.spec.ts` (needs WF03 fixture), `acc1-real-auth-ui` (needs real GoTrue), physical SO-101 (forbidden here).

## Migration status
None required (no `database/` change). Verified by diff.

## Production state — NOT VERIFIED
Production URL, health/version endpoint, feature flags (`ROBOT_EXECUTION_ENABLED`, `ROBOT_PHYSICAL_EXECUTION_ENABLED`, `VISTA_IOT_*`), `robot_devices.robot_id` and `robot.control` assignments were not readable without credentials. Owner must confirm before Phase 9.

## Deployment plan (after Owner approval only)
1. Owner approves Checkpoint A.
2. Push `release/vista-final-2026-12-09`; open PR to `main`.
3. Required checks green: api, web, docker, database-safety, validate-inventory.
4. Owner merges (no force-push).
5. Education CI on `main` → Auto Deploy → Education CI action=deploy.
6. Confirm deployed SHA equals merge commit.
7. Read-only smoke: health, auth, robot APIs (GET only), no physical flags, no real emails.
8. Push Desktop branch; publish 0.3.7 artifacts + checksums (Owner decides channel).
9. Station: Owner installs Desktop 0.3.7 and Edge `release-09a6fc6` manually (see `DESKTOP_EDGE_RELEASE.md`).
10. Final report with CODE COMPLETE / TESTED / INTEGRATED / MERGED / DEPLOYED / ACCEPTED.

## Rollback
- Backend/Web: revert the merge commit on `main` (new PR) or re-run deploy of `d1e6185`. No migration, so no data rollback.
- Desktop: reinstall previous .deb/AppImage (0.3.6 or earlier); `execution.json` can keep the older Edge release.
- Edge: point `execution.json` `agentDir` back to the previous `release-<sha>/agent`; the outbox directory is forward/backward tolerant (unknown statuses ignored → re-flushed as pending is not guaranteed: drain outbox first).

## Known risks
- Edge treats server state CANCELLED as unclear (bounded retries; unreachable in Production).
- Outbox entries for a revoked device stay PENDING until ABANDONED after 30 attempts.
- Desktop default screen is still Student login (deferred, UI5).
- Desktop does not embed `vista_edge`; Edge ships separately.
- Playwright is not in CI.
- Deferred by Owner: UI5, VLA, legacy IoT student execution, F-C, late-result migration.
