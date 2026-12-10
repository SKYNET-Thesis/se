import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from vla_plan_adapter import VlaProposalError, propose_plan  # noqa: E402

FIXTURE = json.loads((ROOT / "tests" / "fixtures" / "evo1_chunk_synthetic.json").read_text())


def smooth_chunk(n=50):
    # a gentle in-range motion: 30 degrees on the first joint, gripper opening to 40 %
    return [[30.0 * i / (n - 1), 0.0, 0.0, 0.0, 0.0, 40.0 * i / (n - 1)] for i in range(n)]


def test_in_range_chunk_becomes_a_valid_not_executed_plan():
    result = propose_plan(smooth_chunk(), stride=10, model="test", prompt="open the gripper")
    assert result["validation"]["ok"] is True and result["plan"] is not None and result["rejectedPlan"] is None
    assert result["execution"] == "not_executed"
    assert result["provenance"]["learned_model"] is True and result["provenance"]["units_verified"] is False
    assert result["provenance"]["keyframes"] == 6  # steps 0,10,20,30,40 and the last (49)
    assert {s["op"] for s in result["plan"]["steps"]} == {"move_joint", "gripper"}


def test_the_real_evo1_output_is_refused_not_repaired():
    # Real output of the cached checkpoint (CPU, synthetic camera frames). Its wrist_flex values are ~87-113: outside the +-90 plan limit.
    chunk = FIXTURE["chunk"]
    assert len(chunk) == 50 and all(len(r) == 6 for r in chunk)
    result = propose_plan(chunk, stride=10, model="nauq-hna/evo1-final-40k", prompt="pick up the cube and place it in the bowl")
    assert result["validation"]["ok"] is False and result["validation"]["code"] == "OUT_OF_RANGE"
    assert result["plan"] is None and result["execution"] == "not_executed"
    # nothing was clamped: the rejected plan still carries the model's own numbers
    wrist = [s["degrees"] for s in result["rejectedPlan"]["steps"] if s.get("joint") == "wrist_flex"]
    assert max(wrist) > 90.0 and wrist[0] == pytest.approx(chunk[0][3])


def test_a_jump_that_is_too_fast_is_refused_by_the_speed_limit():
    chunk = [[0, 0, 0, 0, 0, 0], [80, 0, 0, 0, 0, 0]]
    result = propose_plan(chunk, stride=1, move_s=0.5)
    assert result["validation"]["code"] == "TOO_FAST" and result["plan"] is None


@pytest.mark.parametrize("bad", [[], "abc", [[1, 2, 3]], [[0, 0, 0, 0, 0, float("nan")]], [[0, 0, 0, 0, 0, True]], [[0, 0, 0, 0, 0, float("inf")]], [[0, 0, 0, 0, 0, "1"]]])
def test_malformed_chunks_are_rejected_with_a_stable_code(bad):
    with pytest.raises(VlaProposalError) as caught:
        propose_plan(bad)
    assert caught.value.code in ("chunk_shape_invalid", "chunk_value_not_finite")


def test_chunk_longer_than_the_bound_is_rejected_and_stride_must_be_positive():
    with pytest.raises(VlaProposalError):
        propose_plan([[0, 0, 0, 0, 0, 0]] * 513)
    with pytest.raises(VlaProposalError):
        propose_plan(smooth_chunk(), stride=0)


def test_too_many_keyframes_trip_the_plan_limits_instead_of_being_truncated():
    result = propose_plan([[0, 0, 0, 0, 0, 0]] * 400, stride=1)  # 400 keyframes x 6 steps > 200
    assert result["validation"]["code"] == "TOO_MANY_STEPS" and result["plan"] is None
