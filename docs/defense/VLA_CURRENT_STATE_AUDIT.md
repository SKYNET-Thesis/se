# VLA — current state audit (Feedback 7, phase VLA-A)

Date 2026-12-10. Read-only audit of the repositories and of the Owner's local model cache. No model was downloaded; no GPU job, robot, serial port, torque or Production service was used.

## 1. Where VLA lives
| Place | What it is | State |
|---|---|---|
| `se/services/ai-integration/src/vla_contract.py` | Seam for "language → proposed canonical robot program". Only provider: `ScriptedBaselinePolicy`, a keyword mapper (`learned_model: false`) | Exists; **not a VLA**; not wired to any API or UI |
| `se/services/ai-integration/src/vla_plan_adapter.py` | **New (this session)**: model action chunk → proposed `vista.so101-plan` validated by the Edge's own validator | Implemented, unit-tested |
| `vista-lab-station/edge/policy_manager.py` (+ Desktop VLA panel, `docs/desktop/VLA_PHASE7.md`) | LeRobot 0.6.x adapter for **ACT** and **SmolVLA**; MuJoCo-only proposals, limit-checked; hardware motion off | Exists; ACT real inference verified once on a pinned checkpoint (`HF_ACT_ACCEPTANCE_2026-11-22.md`); SmolVLA **not verified**; `evo1` **not in** its `SUPPORTED` set |
| `~/lerobot` (LeRobot 0.6.2 source) and conda env `lerobot` (torch 2.11 CUDA build, LeRobot 0.6.2) | Owner's research environment; contains policies `evo1`, `molmoact2`, `smolvla`, `act`, … | `transformers` is **not installed** in that env |
| `~/.cache/huggingface/hub/models--nauq-hna--evo1-final-40k` | **Evo-1 policy checkpoint for SO-101** (`model.safetensors` 1.80 GB, SHA-256 `62fe13e8…97bc6d5`, config type `evo1`, `OpenGVLab/InternVL3-1B-hf` backbone cached too) | Present on this machine |
| `~/Code/molmoact2-so101` | MolmoAct2 client/inference code with camera, calibration, `--live` guard | Present; model server not run here |
| `/home/quangduc/Code/vista/docs`… (project documents) | A VLA system description (`FA26SE183_VISTA_VISION_LANGUAGE_ACTION_SYSTEM…docx`) | Not analysed for content in this session |

## 2. The twelve audit questions
1. **Repositories:** see table; no separate VLA repository inside `se`.
2. **Vision input:** Evo-1 config: `observation.images.cam_head` and `cam_right`, 3×480×640, resized to 448×448. A real camera path (calibrated, streamed) is not part of VISTA; the Desktop only renders virtual MuJoCo camera views.
3. **Language handling:** Evo-1 takes a text task through InternVL3-1B (max 1024 tokens). ACT ignores language; SmolVLA is language-conditioned.
4. **Architecture (Evo-1 config):** InternVL3-1B vision-language backbone (14 layers) + flow-matching action head, chunk 50, state/action padded to 24 dims, 6 used.
5. **Inference code:** LeRobot `evo1` policy (`predict_action_chunk`, `select_action`) in `~/lerobot`.
6. **Action representation:** 6 values per step (5 arm joints + gripper) after the checkpoint's min-max un-normaliser. **Units are not documented as SO-101 degrees** (observed: wrist_flex 87–113, gripper −8…3).
7. **Dataset:** not in the repositories; the checkpoint's `train_config.json` is cached, dataset not verified here.
8. **Checkpoints:** Evo-1 present (above). ACT/SmolVLA weights are not on this machine.
9. **SO-101 compatibility:** 6-D state/action in the config matches the SO-101 layout; **joint order, zero point and units are unverified**.
10. **Desktop/Edge integration:** only ACT/SmolVLA, simulation only. Evo-1 is not integrated. The Edge has no "VLA" execution path; physical execution takes only instructor-approved plans.
11. **Hardware boundary:** every proposal must become a `vista.so101-plan`, pass the Edge validator, be approved by an Instructor and confirmed by an Operator. Nothing in VLA code reaches motors.
12. **Existing tests:** `test_vla_contract.py` (scripted baseline vs Robot Runtime), Desktop `test_policy_manager.py`, and (new) `test_vla_plan_adapter.py`.

## 3. Verdict
A real SO-101 VLA checkpoint exists and **real inference was run** (see the integration report). It is **not** integrated into the Web LMS, the Desktop or the Edge, and its action units are unverified, so no proposal can be accepted for execution yet. Requirement 7 is therefore **PARTIAL**, not complete.
