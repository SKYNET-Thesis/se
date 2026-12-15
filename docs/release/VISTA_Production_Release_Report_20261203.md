# Production release report — 2026-12-03

**Verdict: `NOT RELEASED`. `RELEASE GATE: BLOCKED_PENDING_OWNER`.** Nothing was merged, deployed, migrated or configured in Production by this work. Every step below that mutates Production is an owner step.

## Candidate
Branch `feat/student-python-edge-lab` (draft PR SKYNET-Thesis/se#316, base `develop`). It carries scope **R-V** (device provisioning + Python Lab) and, new today, scope **W** (device support + Ask instructor). `origin/develop` = `47eed87`, `origin/main` = `65da562` at the time of reading (read-only `git fetch`/`gh`). Desktop: PR leduc121/vista_lab #15 (ready, stacked on #14) and #16 (draft, guard, stacked on #15).

## Gate checklist
| # | Gate | State | Notes |
|---|---|---|---|
| 1 | Rotate `DEVICE_TOKEN_SECRET` (AWS Secrets Manager) | **OWNER, not done** | I never read or print it; required ≥ 48 chars; `DEVICE_PROVISIONING_ENABLED=true` also needed |
| 2 | Re-run the membership SQL (`docs/operations/sql/membership_window_impact.single_query.sql`) | **OWNER, not done** | last result on file: 59 valid, 0 expired, 0 not-started; re-run right before R-V and before deploy |
| 3 | Verify an actual backup **and** a recovery | **OWNER/workflow, not verified** | no Production access here; the workflow has `managed` and `logical` (dump + restore test) modes |
| 4 | Pre-existing failing checks `website-public-smoke`, `platform-system-admin` | **Not changed by this work; still to be classified by the owner** | they predate #316/W; I did not hide or "fix" them; local `platform-system-admin` result is in the acceptance matrix |
| 5 | New migrations | R, V (scope R-V) and W (scope W): each its own scope, pinned, verifier + manifest + fresh-bootstrap + disposable-DB tests | W is **independent** of R-V and unapproved |
| 6 | Merge #316 → `develop` → `main` | **OWNER** | CI on #316 was green at the previous head; the new commits must be pushed and re-checked |
| 7 | Apply R-V, then W (workflow "Production Database Release", reviewer approval) | **OWNER** | order is enforced by `schema-gate`: API deploy is blocked until applied |
| 8 | Deploy API + web | **OWNER** | after 7 |
| 9 | Health + SHAs | after 8 | `/health`; deployed image SHA must equal `main` |

## Release impact of the new features
* **W** adds 5 empty tables; no existing data is touched; no new permission and no new environment variable (rehearsal 69/69, see `docs/operations/PRODUCTION_DB_RELEASE_W.md`).
* The API that contains the `support` module needs W before its new routes work; old routes are unaffected. If the owner approves R-V but not W, do not promote the four new screens.
* Warranty status is UNKNOWN for every device until an operator records a verified row; the warranty **policy is a DRAFT** with every commercial term `PENDING_OWNER_POLICY_APPROVAL`.

## Local evidence supporting the gate (disposable stack, not Production)
See `VISTA_Final_Acceptance_Matrix.md` for counts and the exact commands.
