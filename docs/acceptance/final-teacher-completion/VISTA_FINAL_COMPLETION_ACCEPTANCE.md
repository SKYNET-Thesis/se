# VISTA — Final Technical Report (2026-12-13)

Branch `feat/final-teacher-completion` on `origin/main` `c0c820b`. Companion files: `VISTA_TEACHER_FEEDBACK_COMPLETION.md` (matrix), `VISTA_PHYSICAL_ACCEPTANCE.md`, `VISTA_DEMONSTRATION_CHECKLIST.md`.

## Verdict
**Software: complete to the committed scope. Physical: not accepted.** TC-PHY-01/02/03 are BLOCKED (no SO-101 attached today, and moving motors needs the Owner). VISTA must not be declared DONE until the checklist section C has been run on hardware and its evidence stored.

## Implemented changes
1. **Edge telemetry on `main`** (`5c424c1`, cherry-pick of `5415cb2`, conflicts merged with the durable result outbox). Found by audit: Desktop 0.3.x draws measured joints from `vista.so101.telemetry.v1`, the station runs `release-5415cb2` which emits it, but `main` did not contain it. Without it an Edge built from `main` leaves the Digital Twin empty (TC-PHY-03 impossible). Behaviour: opt-in (`VISTA_EXECUTION_TELEMETRY=1`, set by Desktop), display only, reads the guard's own `measured/expected`, opens no serial port, errors swallowed, no change to any command, limit or gate.
2. **Instructor-led "Physical Robot Demonstration" lesson** in the existing SO-101 demo course (module Practical Robotics, now 5 lessons, course 20): objectives, what the session is, the experiment, expected behaviour (incl. STOP), a pointer to the instructor video, what to observe and write down, reflection questions. Students watch; the lesson states they never start, arm, connect or stop the robot. The video is the existing `video` activity, attached by the instructor after a real run. No new activity type or workflow.
3. **Toast position fix** (regression of my own Notification Center): on screens narrower than 1024 px toasts covered the Blockly/Python lab tab bar and blocked clicks (`ide-ux-browser` failed reproducibly with success toasts on screen). Toasts now sit bottom-right below 1024 px, top-right above.

## Architecture preserved
Student Web only; Desktop operator only (initial view `operatorLoginView`); one simulation pipeline (`python_lab_jobs` → Edge → MuJoCo); Blockly and Python both kept; grading separate from physical approval; immutable plan + SHA-256 on approval; one open execution per robot; no automatic physical run after approval. No change to SO-101 motion, calibration, limits, serial mapping, Leader/Follower config, commissioning, STOP, Production data or schema.

## Requirements satisfied (software)
R1–R4, R9, R10, R12 DONE; R5, R6, R7, R8, R11 PARTIAL (physical or video pending); see the matrix.

## Tests run (all sequential, local, disposable stack, nothing on Production)
| Check | Result |
|---|---|
| Edge unit tests (`edge/ubuntu-agent/tests`, MuJoCo 3.17.0) | 143 run, OK, 10 skipped (hardware) |
| `so101-practical-demo.data.spec.ts` | 18/18 (new lesson test included) |
| Web `tsc --noEmit`, API `tsc --noEmit` | clean |
| ESLint on the changed web file | 0 errors |
| Vitest `src/components/layout` | 30/30 |
| Playwright on the defense stack with a MuJoCo 3.17.0 Edge: `web-closure` | 4/4 |
| `fake-follower-chain` | 1/1 |
| `ide-ux-browser` | 4/4 after the toast fix (first run 3/4: the toast regression) |
| Seeded lesson in PostgreSQL | present, type reading, published |
| Full backend Jest, full Vitest, remaining Playwright | not re-run locally; left to CI on the PR (nothing outside the files above changed) |
An Edge on MuJoCo 4.1.0 makes `web-closure` fail by design (`engineVersion` must be 3.x, the accepted pin); a venv with `requirements.txt` was created in `/tmp` for the run and is disposable.

## Production compatibility
- Edge change is additive and opt-in; an older Desktop that does not set the variable behaves as before. The station's `release-5415cb2` already contains the same code.
- Lesson: `seed-practical-demo` returns early when the demo course already exists, so an existing Production demo course **does not get the lesson automatically**. Add it from the authoring page (copy the text of the lesson from `so101-practical-demo.data.ts`) or seed a fresh course. No schema or migration involved.
- Toast change is CSS only. No migration. The notification migration `20261212_ac_notifications.sql` remains staged and unapplied.

## Known limitations
Physical tests (above); Desktop renderer still holds unreachable Student view code and three duplicate legacy session listeners (cleanup would be a Desktop change); demonstration video does not exist until a real run is recorded; Production API version and `robot.control` on Production not queried today; BM04 fields TO CONFIRM remain unconfirmed.

## Deployment requirements
Merge by the Owner. Web deploy for the toast change; API unaffected (seed script only). Edge from `main` needs no action on the station. Desktop 0.3.9 is already installed on this machine.

## Rollback
Revert the PR: toasts return to top-right, the lesson text disappears from new seeds, the Edge falls back to no telemetry (Desktop shows "awaiting telemetry"). Nothing persistent to undo.
