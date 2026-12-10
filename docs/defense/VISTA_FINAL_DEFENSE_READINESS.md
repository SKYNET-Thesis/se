# VISTA — final defense readiness (2026-12-10)

Branch `feat/final-feedback-vla-model-management`, worktree `se-final-vla`, from `9bb2aed`. **Superseded for status by `VISTA_DEFENSE_FINAL_ACCEPTANCE_REPORT.md` (2026-12-10, later commits).** Release V2 `e3214bd` untouched (it is an ancestor; nothing was changed in it). Desktop 0.3.7 untouched. Nothing pushed, merged or deployed.

## 7-feedback matrix
| Feedback | Implementation | Evidence | Remaining | Status |
|---|---|---|---|---|
| F1 Slides | Content guide | `DEFENSE_SLIDE_CONTENT_GUIDE.md` | Team builds and confirms | PARTIAL |
| F2 Demo data | Seeds + manifest | Idempotent (counts equal); used by the browser rehearsal below | Production NOT VERIFIED; **Update:** Edge device binding now provisioned through the official API (`scripts/defense_demo_device.py`), idempotent | PARTIAL |
| F3 Demo workflow | Script/checklist/fallback + **real rehearsal** | `REHEARSAL_RESULTS_2026-12-10.md`: Chrome + API + PG + MuJoCo 3.x, 4/4; operator step on fake follower COMPLETED; student result seen; grading released | **Update:** packaged Desktop 0.3.7 now driven end to end (`DESKTOP_ELECTRON_E2E_2026-12-10.md`, 2/2, fake follower). Previously: Desktop Electron 0.3.7 not launched; grading via API; physical NOT VERIFIED | PARTIAL |
| F4 Architecture | Doc + AI addendum | `DEFENSE_ARCHITECTURE_EXPLANATION.md` | — | COMPLETE |
| F5 Editor/UI/Course | Browser QA | Python editor spec (starter, highlighting, `robot.` autocomplete of 5 commands, no overflow 1440/768/390), Blockly drag-drop in `web-closure`, UI5 dialog at 4 widths, AI Models; screenshots | Course import/export UI not re-driven in the browser this round (covered by earlier W7/W8 specs) | PARTIAL |
| F6 Tests/CI | New specs + CI step | See tests below | GitHub CI NOT VERIFIED (not pushed) | PARTIAL |
| F7 VLA | Adapter, real inference, contract study, prompt gate | `EVO1_VLA_INTEGRATION_REPORT.md` | Units/relative-vs-absolute unresolved; no calibration; no runtime on server; no simulation/Desktop/physical for VLA | PARTIAL — **not complete** |
| AI Model Mgmt | Registry, dedicated permissions, UI, browser QA | `VISTA_AI_MODEL_MANAGEMENT_ACCEPTANCE.md`, `MIGRATION_AB_AUDIT.md` | Production migration; inference not connected | PARTIAL (test-env flow COMPLETE) |

No "7/7": only F4 is COMPLETE.

## 1–6. Report items
1. Branch/commit above.
2. Demo rehearsal PASS (Web, API, PG, MuJoCo, fake follower); Desktop GUI and physical not covered.
3. Screenshots: `FEEDBACK_COMPLETION_2026-12-10/rehearsal/` and `browser/`.
4. Python editor QA: PASS (starter, highlighting, autocomplete, responsive). Not tested in the browser: syntax-error console text (covered by earlier `python-lab.spec.ts` with mock engine, not re-run).
5. UI5 QA: PASS in `web-closure` #3 (modal, double click = one approval, ineligible refused, no Approve for Student, 1440/1366/768/390).
6. AI Models browser QA: 3/3 (import, invalid checksum, validate, activate, disable, cross-school, responsive, Instructor visibility, disabled hidden).

## 7–8. Permissions and migration
New permissions `education.ai_model.manage` (School Admin) and `education.ai_model.view` (School Admin, Instructor), in staged migration AB, shown in the Roles page labels. Student and Operator hold neither. System Admin may read any school's registry; the catalogue itself is code and changes only by release. AB audited: `MIGRATION_AB_AUDIT.md` (constraints, FKs, RLS, grants, idempotent, rollback tested, not in manifest).

## 9–10. Tests and CI readiness (local only)
- `school-ai-model.db.spec.ts` (real PostgreSQL 17): 6/6.
- Vitest `pages/school`, `pages/teacher`, `data`, `lib`: 57 files, 385 tests passed; `tsc --noEmit` clean for education-api and web.
- `education-admin` Jest (non-DB): 241 passed, 45 skipped (DB specs without the DB variables, by design).
- Playwright (Chrome): `web-closure` 4/4, `ai-models-browser` 3/3, `python-editor-qa` 1/1.
- `services/ai-integration` pytest 18/18 (earlier this session).
- CI: AB applied in `database-bootstrap.yml` before the PostgreSQL integration job; YAML valid. **GitHub CI NOT VERIFIED.** Playwright specs are run manually (not in CI).
- Lowest `available` RAM seen in this round: ≈ 6.2 GiB (Evo-1 run earlier: 3.94 GiB). No stop rule triggered.

## 11–15. Evo-1 / VLA
- Licence: code MIT; checkpoint states **no licence**; dataset apache-2.0; backbone Qwen licence component. Weights licence NOT VERIFIED.
- Action contract: LeRobot-normalised joint ranges (not degrees); gripper 0–100; 30 fps; joint order from dataset names; **absolute vs relative is unresolved** (upstream README says relative for its benchmark servers); no calibration for the training robot. Action decoding stays **BLOCKED**; nothing is clamped.
- Prompt UI: `/teacher/vla-prompt` (Instructor): model picker (active only), prompt, honest `UNAVAILABLE`/`BLOCKED`, no image input (no camera pipeline), no action sent anywhere.
- Real inference: earlier CPU run, synthetic input, ≈31 s/chunk. Not repeated this round (no new large model use).
- Remaining VLA blockers: authors' statement on action semantics, calibration, camera frames, licence, Desktop `evo1` adapter (frozen 0.3.7), inference runtime, transformers 5.4–5.6.

## 16–17. Production readiness and Owner actions
Not production-verified: Production DB/flags/`robot.control`, migration AB, Edge device binding for demo, physical robot.
1. Decide on integrating this branch (separate from Release V2).
2. Approve migration AB (staged) for the release workflow.
3. ~~Pin MuJoCo~~ **Done** (`edge/ubuntu-agent/requirements.txt` → `mujoco==3.17.0`, commit `5b6348b`); assertions were not changed.
4. Ask the checkpoint author for a licence; supply calibration and action semantics for Evo-1.
5. Push for GitHub CI when ready; rehearse once on the Owner's Desktop 0.3.7 with the fake follower.
6. Any physical test.
