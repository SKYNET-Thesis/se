# VLA demo guide — what may be shown, and how to say it

Status of Feedback 7: **PARTIAL.** Show only what exists.

## What can be shown honestly (≈3 min, no robot)
1. **Architecture slide:** Prompt + images → VLA → action chunk → *validator* → (Instructor approval → Operator) → robot. The VLA only proposes.
2. **Live adapter test (terminal, instant):** `cd services/ai-integration && uv run --with pytest --with 'paho-mqtt>=2.1,<3' pytest -q tests` → 18 passed. Point out `test_the_real_evo1_output_is_refused_not_repaired`: a real model output is rejected because it leaves the plan limits.
3. **Evidence of real inference:** show `VLA_INTEGRATION_REPORT.md` section 3 (model loaded, chunk `[1,50,24]`, 31 s on CPU, synthetic input). If the room asks for a live run: it needs ≈6 GiB of free RAM and ~35 s; run `evo1_infer.py`-style probe only on the Owner's environment, CPU, offline, **no robot connected**.
4. **Desktop VLA panel (existing):** ACT/SmolVLA, simulation only, hardware locked. Say that it is separate and was not changed.

## What must not be said
- "VLA controls the robot." It does not: no VLA path reaches a motor.
- "VLA is integrated into the LMS." It is not.
- "The model understood the prompt." Input in the probe was synthetic; no task success was measured.
- "SmolVLA works." Not verified.

## If asked "why not run it on the arm?"
Because the checkpoint's output units are not established as SO-101 degrees (the validator refuses them), there is no calibrated camera pipeline, CPU latency is ~31 s per chunk, and any execution must first pass the same instructor-approval and operator-confirmation chain as a student's program. Those are listed as next steps.

## Presenter's one-liner
"We have a real SO-101 VLA checkpoint running on our machine, and a safety adapter that refuses its actions until their units are verified; connecting it to the robot is the next step, not something we claim today."

## Update 2026-12-10
You may also show **School Admin → AI Models** (local demo stack): import Evo-1 from the catalogue, validate with the checksum from `scripts/vla_attest_artifact.py`, activate, then disable. Say clearly: this is a registry; inference is not connected to the Web and action units are still blocked.
