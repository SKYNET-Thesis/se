# VISTA — supervisor feedback + VLA model management, final V2 (2026-12-10)

Branch `feat/final-feedback-vla-model-management` (worktree `se-final-vla`, from `2971d84`). Local only. Release V2 `e3214bd` untouched. Nothing pushed, merged, deployed; no Production access; no robot.

| Feedback | Implementation | Evidence | Remaining | Status |
|---|---|---|---|---|
| F1 Slides | Content guide only | `DEFENSE_SLIDE_CONTENT_GUIDE.md` | Team builds slides, confirms | PARTIAL |
| F2 Demo data | Seeds, manifest, local script | Built on disposable PG; **idempotency re-run done: counts equal** (`DEFENSE_DEMO_DATA_MANIFEST.md`) | Production data NOT VERIFIED | PARTIAL |
| F3 Demo workflow | Script, checklist, fallback | Docs; data + API publish verified; full Web→Desktop→fake-follower rehearsal **not re-run in this session** | Live rehearsal; physical NOT VERIFIED | PARTIAL |
| F4 Architecture | Doc + Mermaid + AI addendum | `DEFENSE_ARCHITECTURE_EXPLANATION.md` | — | COMPLETE |
| F5 Editor/UI/Course | Verified from code/specs | `FEEDBACK5_UI_EDITOR_COURSE_VERIFICATION.md`; **no browser evidence** | Browser run at 390/768/1440 | PARTIAL |
| F6 Testing | Test cases, matrix, CI edits (+ AB staged-migration step) | Local runs below | No GitHub CI run; stale Playwright specs | PARTIAL |
| F7 VLA | Adapter, real Evo-1 inference, contract read from checkpoint | `EVO1_VLA_INTEGRATION_REPORT.md` | Units/calibration BLOCKED; no sim/Desktop/physical | PARTIAL (arm-action decoding BLOCKED) |
| AI Model Management | Backend registry, migration AB (staged), UI, nav, tests | `VISTA_AI_MODEL_MANAGEMENT_ACCEPTANCE.md` | Browser UI evidence; Production migration; inference not connected | PARTIAL (backend COMPLETE on test env) |

Only F4 is COMPLETE; no "7/7".

## Report items
1. See table. 2. Branch above; commit hash in `git log`. 3. Files: migration AB, `ai-model-catalog.ts`, `school-ai-model.{service,controller}.ts`, DTO, DB spec, `SchoolAiModels.{tsx,spec.tsx}`, `api.ts`, `App.tsx`, `navigation.ts`, `database-bootstrap.yml`, `scripts/vla_attest_artifact.py`, docs. 4–5. Demo dataset and idempotency: F2 row. 6. Rehearsal: not repeated. 7–9. AI Models UI/registration/tenant isolation: acceptance file (16 checks). 10. Evo-1 source: Hugging Face `nauq-hna/evo1-final-40k`; licence NOT VERIFIED. 11. Checkpoint SHA-256 verified. 12. Inference: real, synthetic input, ≈31 s CPU. 13. Decoding: BLOCKED (units). 14. Validator: refuses real chunk. 15–16. Simulation/fake follower/Desktop: not done for VLA. 17–18. Not re-verified in browser. 19–21. Tests: below. 22. GitHub CI: not run. 24. Schema: one additive staged table. 26. Blockers: calibration, camera, licence, Desktop evo1 support. 27. Release compatibility: no change to Release V2; AB is staged and independent. 28. Owner approvals: see below.

## Local test results (sequential)
- `school-ai-model.db.spec.ts` on PG17 disposable: 5/5.
- `SchoolAiModels.spec.tsx`: 4/4; whole `src/pages/school` 77/77; `navigation.spec.ts` 13/13; `services/ai-integration` pytest 18/18.
- `tsc --noEmit`: education-api and web/robot-edu clean.
- Idempotency: counts equal. HTTP walkthrough of AI model endpoints: as in the acceptance file.
- Lowest `free` available during the session ≈ 0.9 GiB in the "free" column with ≈ 6.1 GiB reclaimable cache (`available` never below ≈ 6.4 GiB here; Evo-1 run earlier reached 3.94 GiB `available`). No stop rule triggered.

## Owner approvals needed
Production migration AB; dedicated permission instead of reusing `education.classroom.resource.allocate`; licence decision for Evo-1; calibration data and Desktop `evo1` adapter; push for GitHub CI; live rehearsal on the Owner's Desktop; any physical test.
