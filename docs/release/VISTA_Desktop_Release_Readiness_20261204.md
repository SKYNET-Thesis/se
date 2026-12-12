# Desktop release readiness — PRs #13–#16 (`leduc121/vista_lab`) — 2026-12-04

**Verdict: `NOT RELEASED`. Software is complete and CI-green on all three OS; the release needs your merge approval, one small release-tooling fix, and a test on a clean computer. Nothing was merged, published or sent to a robot.**

## 1. The stack (each PR contains the one below it)
| PR | Base ← head | Content | Size | Head | CI (3 OS: Ubuntu, Windows, macOS) |
|---|---|---|---|---|---|
| #13 | `main` ← `feat/physical-commissioning-m1-m6` | physical commissioning M1–M6 (fake-follower tested, **hardware locked by default**) | 5 commits, 17 files | `0b3030e5` | green |
| #14 | #13 branch ← `feat/desktop-iot-explicit-optin` | explicit opt-in AWS IoT connectivity | +3 commits, 13 files | `258794ca` | green |
| #15 | #14 branch ← `feat/desktop-lelab-station` | Robot Control Station (embedded LeLab), Operator mode with **session refresh** (harness 11/11 against the real Education API + a local IdP stand-in) | +15 commits, 110 files, +18k lines (incl. the forked LeLab frontend) | `63560afc` | green |
| #16 (**draft**) | #15 branch ← `feat/desktop-lerobot-action-guard` | **Safety Guard** (mandatory, fail-closed), fresh-machine **SO-101 onboarding**, `main.js` syntax fix, Windows-safe tests | +5 commits, 17 files | `ade9ae95` | green (macOS needed one re-run after a runner-capacity failure) |
Top of the stack vs `main` (`0c7c9df1`): **28 commits ahead, 0 behind, 136 files**; `main` is not branch-protected. All heads carry `package.json` version **0.1.1**.

## 2. Item-by-item
| Item | State | Evidence / gap |
|---|---|---|
| Merge dependencies | stacked: #13 → #14 → #15 → #16 | each head contains its base; no conflicts (all `CLEAN`) |
| Packaged build readiness | **builds**; not launched | CI runs python tests, `npm test`, edge-runtime build, renderer, `electron-builder` for AppImage/DEB (Linux), NSIS (Windows), DMG (macOS), checksums + provenance, and uploads artifacts (latest #16 run: Ubuntu 506 MiB, macOS 510 MiB, Windows 301 MiB). Locally: `electron-builder --linux dir` succeeds and `app.asar` contains `so101-onboarding.js`, the policy/station modules and the renderer, with `lelab-guard/*.py` unpacked. **Not launched here** (AppArmor blocks Electron's sandbox on this host) |
| Safety Guard | implemented, unit-tested | fake-bus **18/18** (NaN/Inf, 500°, step, velocity, first-step, unknown joint, missing calibration…); mandatory at service start, fail closed; thresholds are conservative defaults, **not validated on the arm** |
| Session Refresh | implemented; local harness only | 11/11 with a virtual clock; **real Electron + real Supabase: BLOCKED** until you sign in interactively on the Desktop app |
| Fresh-Machine SO-101 Onboarding | implemented; isolated tests only | 9/9 (temp HOME, fake `/dev/serial/by-id`); Desktop suite 80/80; **not installed on a second clean computer** |
| Calibration discovery / persistence | implemented | scan + structural validation + import with `wx` (never overwrites); calibration lives in the LeRobot cache, the operator-confirmed pair + pinned SHA-256 in `<userData>/so101-pair.json`; reloaded after restart (tested); ownership of a calibration file cannot be proven from the file — the operator confirms |
| LeLab runtime | **external**, not bundled | Python venv with `lelab` + `lerobot` (`uv tool install` of `huggingface/leLab` at `9b5afae`); the app reports `lelab_python_missing` and the onboarding panel says how to install |
| Physical acceptance evidence | **incomplete** | `OWNER_REPORTED_PASS — EVIDENCE_INCOMPLETE` (see the physical report) |
| Existing public release | `v0.1.0` Ubuntu amd64 **pre-release** only | it has none of the work above |

## 3. A real release-tooling blocker (small)
`desktop-release-draft.yml` is hard-coded to **0.1.0** (draft tag `v0.1.0`, asset `VISTA Lab Station-0.1.0-amd64.deb`, `RELEASE_NOTES_0.1.0.md`, a default `source_sha` of an old commit, Ubuntu DEB only), while the code and the notes (`docs/desktop/RELEASE_NOTES_0.1.1.md`) are **0.1.1**. Run as is, it would fail or mislabel. Minimal fix: take the version from `package.json` (or a `version` input) for the tag, asset names and notes file.

## 4. Smallest safe merge and release plan (each step needs your approval; I wait for each result)
**Merge — Plan A (recommended, one merge, one CI):**
1. Mark #16 *Ready for review*; **change its base to `main`** (it already contains #13–#15). Wait for the 3-OS CI on the aggregate (136 files).
2. **Merge #16** into `main`. Then close #13, #14, #15 as "superseded by #16" (their heads are ancestors of the merged commit — I will verify before you close them).
**Merge — Plan B (conservative, per-PR review):** merge #13 into `main`; set #14's base to `main` and merge; same for #15 and #16 (4 merges, 4 CI runs; do not delete the intermediate branches until the next PR is retargeted).
**Release:**
3. Small Desktop PR "release workflow: version from package.json" (section 3) → merge → CI green.
4. Actions → **Desktop release draft** → `source_sha` = the merged `main` commit (full 40 chars), `create_draft` = true → a **draft** release with the DEB, SBOMs, licences, `SHA256SUMS`, provenance. (A human publishes it; nothing is public yet.)
5. **On a clean Ubuntu computer:** download the draft assets, `sha256sum -c SHA256SUMS`, install the DEB, follow `docs/guides/DESKTOP_FRESH_MACHINE_ONBOARDING.md` up to "assign Leader/Follower" and "import calibration" **without moving any motor**; sign in as Operator and let the session cross a token refresh (Session Refresh evidence). Record results.
6. Publish the release as a **pre-release** (like v0.1.0), with the limits stated: LeLab is external; Guard thresholds not validated on the arm; Physical Accepted pending.
7. Education web: set the 0.1.1 DEB's `artifactUrl` / `availability` in `web/robot-edu/src/data/desktop-release.ts` (now `null` / `release-candidate`) in a small PR → merge → deploy (the existing Production release flow; no migration).
8. **Physical**: only with your separate approval, the safety confirmation and the guard active; capture evidence this time.

## 5. Statuses
Desktop **Software Complete: YES** · Desktop **Released: NO** (draft workflow fix + clean-computer test + publish pending) · Fresh-Machine Onboarding Accepted: **NO** · Session Refresh Accepted: **NO** · Physical Accepted: **NO**.

## Update (closeout)
* **Done (no merge):** `desktop-release-draft.yml` now takes a validated `version` input (must equal `package.json` at `source_sha`; tag, asset names and notes file derive from it; the stale default `source_sha` is removed) — commit `908fdb3` on the #16 branch (YAML parses, every shell block passes `bash -n`). Not exercised end-to-end yet (it runs only from `main` after the merge).
* **Done (no merge):** PR #16 is **retargeted to `main`** (aggregate: 136 files, +21,218/−303) and its 3-OS CI was re-triggered on the aggregate; merge only after it is green and you approve.
* `RELEASE_NOTES_0.1.1.md` still says "candidate not approved, no public URL": **edit it before publishing**.
* Windows/macOS packages are produced by CI but are unsigned/untested and the web page says "Coming Soon"; the release workflow publishes the **Ubuntu amd64 DEB only** (as v0.1.0 did).
