"""Evo-1 action chunk -> proposed VISTA SO-101 plan (keyframes), validated by the SAME validator the Edge uses. Proposal only.

What this is: a pure function from a model's action chunk (steps x 6, the checkpoint's post-processed output) to a `vista.so101-plan`
made of a few keyframes, plus the validator's verdict. What it is NOT: it never clamps, rescales or repairs a value, it executes nothing,
and it does not know the physical units of the checkpoint. The unit convention is an explicit parameter and is reported in the
provenance as UNVERIFIED: the Evo-1 checkpoint's action units have not been established as SO-101 degrees, so a proposal that leaves the plan
limits is REFUSED with the validator's own code instead of being squeezed into range.

Flow: prompt (+ camera frames) -> model (outside this module) -> chunk -> `propose_plan` -> validation -> [instructor approval, Operator confirmation: existing
VISTA path, not here]. The result always carries execution="not_executed".
"""
from __future__ import annotations

import sys
from pathlib import Path
from typing import Any, Sequence

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "edge" / "ubuntu-agent"))
from vista_edge import plan as edge_plan  # noqa: E402  (the Edge's own validator: one definition of the limits)

JOINT_ORDER = ("shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll")  # SO-101 arm joints; index 5 is the gripper
MAX_CHUNK_STEPS = 512


class VlaProposalError(ValueError):
    """The chunk itself is malformed (not merely out of range); the code is stable and safe to show."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _check_chunk(chunk: Any) -> list[list[float]]:
    if not isinstance(chunk, Sequence) or isinstance(chunk, (str, bytes)) or not chunk or len(chunk) > MAX_CHUNK_STEPS:
        raise VlaProposalError("chunk_shape_invalid")
    rows: list[list[float]] = []
    for row in chunk:
        if not isinstance(row, Sequence) or len(row) < 6:
            raise VlaProposalError("chunk_shape_invalid")
        values = [row[i] for i in range(6)]
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or abs(v) == float("inf") for v in values):
            raise VlaProposalError("chunk_value_not_finite")
        rows.append([float(v) for v in values])
    return rows


def propose_plan(chunk: Sequence[Sequence[float]], *, stride: int = 10, move_s: float = 2.0, units: str = "degrees-assumed",
                 model: str = "unknown", prompt: str = "") -> dict[str, Any]:
    """Keyframe every `stride` steps (always including the last one), move_joint per joint, gripper per keyframe.

    The values are used as given: joints as degrees, gripper as percent open. If the real units differ the validator refuses; nothing is rescaled.
    """
    rows = _check_chunk(chunk)
    if not isinstance(stride, int) or stride < 1:
        raise VlaProposalError("stride_invalid")
    picks = sorted(set(list(range(0, len(rows), stride)) + [len(rows) - 1]))
    steps: list[dict[str, Any]] = []
    for i in picks:
        for joint, value in zip(JOINT_ORDER, rows[i][:5]):
            steps.append({"op": "move_joint", "joint": joint, "degrees": value, "duration_s": move_s})
        steps.append({"op": "gripper", "percent": rows[i][5], "duration_s": move_s})
    plan = {"schema": edge_plan.SCHEMA, "schemaVersion": edge_plan.SCHEMA_VERSION, "steps": steps}
    try:
        edge_plan.validate_plan(plan)
        verdict: dict[str, Any] = {"ok": True, "code": None, "message": None, "stepIndex": None}
    except edge_plan.PlanError as error:
        verdict = {"ok": False, "code": error.code, "message": str(error), "stepIndex": error.index}
    return {
        "plan": plan if verdict["ok"] else None,
        "rejectedPlan": None if verdict["ok"] else plan,
        "validation": verdict,
        "provenance": {"provider": "evo1", "model": model, "learned_model": True, "units": units, "units_verified": False,
                       "prompt": prompt[:500], "keyframes": len(picks), "source_steps": len(rows)},
        "execution": "not_executed",
    }
