# Evo-1 — questions for the upstream maintainers (2026-12-10)

Written for: the VISTA team, to send (after the Owner approves sending anything outside the team) to the Evo-1 authors (`MINT-SJTU/Evo-1`) and to the author of the checkpoint (`nauq-hna/evo1-final-40k`) / dataset (`MinhDuk/final_dataset_annotated`).

**Status: F7 stays BLOCKED for action decoding.** Everything below is already established from the checkpoint's own files, the dataset card and the upstream README (see `EVO1_VLA_INTEGRATION_REPORT.md` §2). This session added no new download, no guessed calibration, no scaling, no clamping, and no synthetic action used as evidence. Nothing unverified is, or may be, sent to the Desktop or the Edge.

## What is known (do not ask again)
- Code MIT; checkpoint has no model card and no licence; dataset apache-2.0.
- `model.safetensors` SHA-256 `62fe13e8…97bc6d5` equals the catalogue pin.
- Input: two cameras (`cam_head`, `cam_right`, 480×640 → 448×448), 6-D state padded to 24, text prompt. Output chunk 50 × 24, first 6 dims used. MIN_MAX normalisation, statistics over dataset episodes 0–99 (327 878 frames); dataset 30 fps; the dataset card lists 524 episodes.
- Action ranges per joint are in LeRobot's normalised range (pan −96.9…24.2, lift −107.9…72.9, elbow −99.6…98.8, wrist_flex 10.7…105.1, wrist_roll 2.6…134.5, gripper 0…100).

## Questions that block us
| # | Question | Why it blocks | Who can answer |
|---|---|---|---|
| Q1 | For this checkpoint, is each of the 6 action values an **absolute joint target** or a **delta/relative** step? The README says its benchmark servers return relative actions; the statistics look absolute. Which applies to a LeRobot SO-101 client, and is accumulation needed? | Decides whether a chunk can be turned into a plan at all | Evo-1 authors |
| Q2 | What are the **units** of the 5 arm joints (degrees, radians, LeRobot `[-100,100]` range-normalised, or ticks)? | Our plan validator takes degrees; a wrong unit is a safety fault | Evo-1 authors / dataset author |
| Q3 | Which **calibration** was used when `final_dataset_annotated` was recorded (the LeRobot calibration JSON of the follower: min/max/offset per motor)? Was the same file used for state and action? | Needed to map to a different SO-101 without guessing | Dataset author |
| Q4 | Is the **joint order** exactly `shoulder_pan, shoulder_lift, elbow_flex, wrist_flex, wrist_roll, gripper`? Is `wrist_roll` range 2.6…134.5 a real range or a calibration artefact? | We only inferred the order from ranges | Dataset author |
| Q5 | Was the checkpoint trained on all 524 episodes or only episodes 0–99 (the statistics)? Are the statistics in the checkpoint those of the training set? | Un-normalisation is wrong if they differ | Checkpoint author |
| Q6 | Camera placement and intrinsics for `cam_head` and `cam_right`; is a single-camera or simulated-camera input supported (and with what degradation)? | VISTA has no head/right rig; MuJoCo cameras differ | Dataset author |
| Q7 | What is the intended **control rate** (30 fps) versus chunk execution (execute all 50 steps, or the first N, receding horizon)? | Maps chunk → timed plan steps | Evo-1 authors |
| Q8 | Which `transformers` version is supported (we saw 5.3 work; the policy code targets 5.4–5.6) and is CPU inference supported at all? | Runtime pinning on a school server | Evo-1 authors |
| Q9 | **Licence of the checkpoint** weights (none stated) and the redistribution terms of the InternVL3-1B backbone. | Schools cannot be asked to import weights of unknown licence | Checkpoint author |
| Q10 | Is there an official SO-101 client/adapter (LeRobot `policies/evo1` async inference) that already performs Q1–Q3, and which commit do you recommend? | Prefer the official path over our own decoder | Evo-1 authors |

## What VISTA will do with the answers
1. Q1–Q4 answered with files → write a decoder behind the existing adapter, with unit tests, in a **simulation-only** path first (MuJoCo, fake follower). Any value outside the plan limits keeps being refused (`OUT_OF_RANGE`), never clamped.
2. Q9 unanswered → keep the catalogue entry flagged "licence not stated"; a school can still register it (metadata), but the Web says so.
3. Desktop integration (frozen 0.3.7) needs a separate Owner decision.

## Do not claim
No VLA action has been decoded, validated, simulated or run on any robot. Inference on synthetic input (≈31 s/chunk CPU, earlier session) is **not** task success.
