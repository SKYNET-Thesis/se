# Evo-1 SO-101 VLA — action contract and integration report (2026-12-10)

## 1. Source and artifact
| Item | Value | Status |
|---|---|---|
| Checkpoint | `nauq-hna/evo1-final-40k` (Hugging Face cache on the Owner's machine; not downloaded in this session) | present |
| Policy code | LeRobot 0.6.2 `policies/evo1` (`~/lerobot`) | present |
| Backbone | `OpenGVLab/InternVL3-1B-hf` | present in cache |
| `model.safetensors` SHA-256 | `62fe13e80743a1222c59a4099b588b5d17243b5033e78d2758383e97097bc6d5` — recomputed with `scripts/vla_attest_artifact.py` and equal to the catalogue pin | verified |
| Training dataset | `MinhDuk/final_dataset_annotated` (from `train_config.json`), not downloaded | named only |
| Licence (checked online 2026-12-10) | Upstream code `MINT-SJTU/Evo-1`: **MIT** (LICENSE file, "Copyright (c) 2025 MINT-SJTU"). This checkpoint `nauq-hna/evo1-final-40k`: Hugging Face page shows **no model card and no licence**. Training dataset `MinhDuk/final_dataset_annotated`: apache-2.0 (a duplicate of `nauq-hna/final_dataset`). Backbone `OpenGVLab/InternVL3-1B-hf`: tagged `qwen`; README: MIT project, Qwen2.5 component under the Qwen licence. The upstream README does not state a licence for any weights. | **Weights licence NOT VERIFIED**: no licence is stated, so redistribution and commercial/academic terms are unknown. Owner should ask the checkpoint's author. |

## 2. What the contract says (read from the checkpoint's own files)
| Question | Answer | Evidence |
|---|---|---|
| Inputs | two cameras `cam_head`, `cam_right` (3×480×640 → 448×448), 6-D state padded to 24, text prompt | `config.json`, `policy_preprocessor.json` |
| Output | chunk of 50 steps × 24 dims, first 6 used | earlier real inference: `[1,50,24]` |
| Normalisation | `MIN_MAX` for state and action; the un-normaliser holds dataset statistics | `policy_postprocessor_step_0_unnormalizer_processor.safetensors` |
| Units | **LeRobot normalised joint range, not degrees.** Dataset action range per joint: pan −96.9…24.2, lift −107.9…72.9, elbow −99.6…98.8, wrist_flex 10.7…105.1, wrist_roll 2.6…134.5, gripper 0…100 (percent) | same file (327 878 frames, 100 episodes) |
| Absolute vs delta | **UNRESOLVED.** Action and state statistics have similar magnitude (suggests absolute positions), but the upstream README says the server returns actions in a *relative* action space for its benchmark clients, which must be accumulated back to absolute. Nothing says which applies to this SO-101 checkpoint. | upstream README (MINT-SJTU/Evo-1) vs checkpoint statistics; earlier "absolute" note withdrawn |
| Joint order | shoulder_pan, shoulder_lift, elbow_flex, wrist_flex, wrist_roll, gripper (LeRobot SO-101 order) | inferred from the dataset ranges; not stated explicitly |
| Gripper | 0–100 percent | dataset range |
| Timing | dataset `meta/info.json`: 30 fps; chunk of 50 steps ≈ 1.7 s of motion. The dataset page lists 524 episodes while the checkpoint statistics were computed over episodes 0–99, so the checkpoint may have been trained on a subset: not reconciled | dataset card (online) |
| Dataset joint names / units | `shoulder_pan.pos … gripper.pos`; units not stated; calibration not stated; cameras `cam_head`, `cam_right` 480×640 | dataset card (online) |

## 3. Consequence for the adapter (decision D2/D3)
The VISTA plan validator takes **degrees** (±90, wrist_roll ±150) and gripper percent. The checkpoint speaks LeRobot's calibrated range. Converting arm joints needs the calibration (min/max ticks) of the robot the data was recorded on and of the target robot; neither is in the checkpoint. A guessed linear map or a clamp would be exactly the "arbitrary conversion" the Owner forbade.
- **Arm joints: BLOCKED** until the training robot's calibration file or an Owner-approved mapping is provided.
- Gripper (0–100 percent) is directly comparable to the plan's gripper percent, but is not used alone.
- The adapter keeps refusing the real chunk (`OUT_OF_RANGE`), which is the correct behaviour; no decoder was added.

## 4. Acceptance levels (separate)
| Level | Status | Note |
|---|---|---|
| Imported / registered | YES (local DB, test env) | `school_ai_models` registry, see `VISTA_AI_MODEL_MANAGEMENT_ACCEPTANCE.md` |
| Artifact verified | YES (checksum equals pin) | not re-checked by the server |
| Loaded | YES (earlier run, CPU, transformers 5.3 in a scratch dir) | version caveat |
| Inference verified | YES, synthetic input only | ≈31 s per chunk CPU; no task success claimed |
| Action validated | **NO** | units |
| Simulation verified | NO | blocked by the line above |
| Desktop integrated | NO | Desktop `policy_manager` supports ACT/SmolVLA only |
| Physical verified | NO | never attempted |

## 5. What is needed to unblock
1. Calibration (or the LeRobot calibration JSON) of the robot used for `final_dataset_annotated`, plus our robot's.
2. An explicit statement from the Evo-1 authors of absolute vs delta (relative) actions for this checkpoint, and of the joint units.
3. Real camera frames in the training viewpoints.
4. Owner decision to add `evo1` to the (frozen) Desktop adapter, with `transformers` 5.4–5.6 and a GPU.
5. Licence of the checkpoint from its author (none is stated).
