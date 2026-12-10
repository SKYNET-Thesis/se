# VLA integration report (Feedback 7, phases VLA-B and VLA-C)

## 1. Target design
```
Prompt (+ camera frames)  →  VLA model (Evo-1, outside the web)  →  action chunk (steps × 6)
   →  vla_plan_adapter.propose_plan  →  Edge plan validator (limits, speed, duration, steps)
   →  [Instructor approval → Operator confirmation → Edge execution: the EXISTING path]
```
Rules fixed by design: a proposal is data (`execution: "not_executed"`); nothing is clamped or rescaled to fit; a proposal outside the limits is refused with the validator's own code; the VLA never calls the Edge, the Desktop or a motor.

## 2. What was implemented (branch `feat/supervisor-feedback-2026-12-10`)
| Item | Where | Evidence |
|---|---|---|
| Adapter chunk → keyframe plan → validation | `services/ai-integration/src/vla_plan_adapter.py` | `tests/test_vla_plan_adapter.py` (10 cases) |
| Real Evo-1 output fixture (synthetic camera input) | `services/ai-integration/tests/fixtures/evo1_chunk_synthetic.json` | adapter refuses it with `OUT_OF_RANGE` (wrist_flex ≈ 87–113 > 90) — values stay unmodified in `rejectedPlan` |
| CI: pytest of `services/ai-integration` on PR | `.github/workflows/ai-ci.yml` | YAML valid; no GitHub run yet |
Prompt UI: a VLA panel already exists in the Desktop (ACT/SmolVLA, simulation only, from `VLA_PHASE7.md`); it was **not changed** (separate repository, frozen at 0.3.7). No new prompt UI was added to the Web.

## 3. Real inference evidence (the 8 acceptance levels)
Run on 2026-12-10, CPU only (`CUDA_VISIBLE_DEVICES=""`, GTX 1650 not used), offline Hugging Face cache, LeRobot 0.6.2 from the Owner's conda env, `transformers 5.3.0` installed **into a scratch directory outside that env** (the project asks `>=5.4,<5.6`; it loaded and ran, but this version mismatch is a caveat). Input: synthetic random camera frames, state `[0, .2, −.3, .1, 0, .5]`, prompt "pick up the cube and place it in the bowl". Peak RSS 5.85 GiB; lowest system `available` memory seen 3.94 GiB (above the 3 GiB stop rule).
| # | Level | Status | Detail |
|---|---|---|---|
| 1 | Prompt UI implemented | PARTIAL | Desktop panel exists (ACT/SmolVLA); nothing for Evo-1; none on the Web |
| 2 | Model loaded | **YES** | Evo-1 checkpoint (1.80 GB) loaded in ≈6–8 s; InternVL3-1B backbone loaded from cache |
| 3 | Real inference verified | **YES, with a caveat** | `predict_action_chunk` returned `[1, 50, 24]`, finite; ≈31–33 s per chunk on CPU. Input was synthetic, so the content of the action is meaningless; only "the model runs end to end" is shown |
| 4 | Action proposal generated | **YES (shape only)** | 50 steps × 6 values after the checkpoint's un-normaliser |
| 5 | Validation passed | **NO — correctly refused** | OUT_OF_RANGE: the model's units are not SO-101 degrees. The validator rejected it; no clamping |
| 6 | Simulation verified | NO | A refused proposal cannot be simulated; a unit mapping must be established first |
| 7 | Desktop/Edge integration verified | NO | not implemented |
| 8 | Physical robot verified | NO | never attempted |
Raw numbers (first step, post-processed): `[−27.65, −44.32, 22.56, 105.64, 32.66, −1.24]`; per-joint ranges over the chunk: pan −38…−19, lift −72…−40, elbow −3…26, wrist_flex 87…113, roll 30…70, gripper −8…3. Two runs differ slightly (flow-matching sampling is stochastic).

## 4. Blockers and the smallest next steps (Owner decisions)
1. **Unit/zero-point mapping of the checkpoint** (is it LeRobot's ±100 range mode? degrees centred differently?). Needs the training dataset's calibration or a hardware check. Without it, nothing may be executed.
2. **Real camera input** with the training views (`cam_head`, `cam_right`) — no camera pipeline exists in VISTA.
3. **Integration target:** either a Desktop adapter (add `evo1` to `policy_manager.py`, which needs `transformers` in the Edge Python environment and likely a GPU for acceptable latency; 31 s per chunk on CPU is too slow for closed-loop use) or a stand-alone "prompt → proposal" tool for the demo. Needs a decision before touching the frozen Desktop 0.3.7.
4. Version pin: `transformers` 5.4–5.6 as LeRobot requires.
5. Physical use would stay behind the existing instructor approval and Operator confirmation; the SO-101 physical acceptance for this release is also still open.
Not claimed: "VLA complete", "vision-language grounding verified", "task success of any kind".
