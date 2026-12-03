"""VISTA SO-101 plan: the ONLY thing student Python is allowed to produce.

A plan is plain data (no code). It is versioned (`schema` + `schemaVersion`) and is separate from the legacy Blockly `RobotProgram` (dual-arm,
mm units), which this module never touches. Validation is strict and never "repairs" input: nothing is clamped, rounded or defaulted into range.
Anything unsupported is rejected with a stable error code.

This file is also bind-mounted read-only into the sandbox so student-facing errors and the trusted host validator share ONE definition. The host
always re-validates what the sandbox returns; the sandbox is never trusted.

Joint limits below are PLAN limits: deliberately inside the calibrated mechanical span (follower calibration spans in degrees: pan 245, lift 214,
elbow 199, wrist_flex 215, wrist_roll 340, gripper 132; LeRobot degree mode is centred, so the half-spans are 122/107/99/107/170). They have NOT been
verified on the physical robot; physical execution stays blocked until the owner does that (see docs).
"""
import math

SCHEMA = 'vista.so101-plan'
SCHEMA_VERSION = '1.0'

JOINT_LIMITS_DEG = {  # name -> (min, max) in degrees, centred calibration convention
    'shoulder_pan': (-90.0, 90.0),
    'shoulder_lift': (-90.0, 90.0),
    'elbow_flex': (-90.0, 90.0),
    'wrist_flex': (-90.0, 90.0),
    'wrist_roll': (-150.0, 150.0),
}
GRIPPER_RANGE = (0.0, 100.0)  # percent open
MAX_STEPS = 200
MIN_MOVE_S, MAX_MOVE_S = 0.5, 10.0
MAX_SPEED_DEG_S = 60.0
MAX_WAIT_S = 30.0
MAX_TOTAL_S = 120.0
HOME_S = 3.0
ACTIONS = ('home', 'move_joint', 'gripper', 'wait')


class PlanError(ValueError):
    def __init__(self, code, message, index=None):
        super().__init__(message)
        self.code, self.index = code, index

    def as_dict(self):
        return {'code': self.code, 'message': str(self), 'step': self.index}


def _num(value, name, index):
    # bool is an int subclass and strings are not numbers: both are refused, as are NaN/Infinity.
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise PlanError('NOT_A_NUMBER', f'{name} must be a number', index)
    if not math.isfinite(value):
        raise PlanError('NOT_FINITE', f'{name} must be finite (NaN/Infinity are rejected)', index)
    return float(value)


def validate_step(step, index=None):
    if not isinstance(step, dict) or step.get('op') not in ACTIONS:
        raise PlanError('UNSUPPORTED_ACTION', f'unsupported action: {step.get("op") if isinstance(step, dict) else step!r}', index)
    op = step['op']
    allowed = {'home': {'op'}, 'move_joint': {'op', 'joint', 'degrees', 'duration_s'}, 'gripper': {'op', 'percent', 'duration_s'}, 'wait': {'op', 'seconds'}}[op]
    extra = set(step) - allowed
    if extra:
        raise PlanError('UNKNOWN_FIELD', f'unknown field(s) for {op}: {sorted(map(str, extra))}', index)
    if op == 'home':
        return {'op': 'home'}
    if op == 'wait':
        s = _num(step.get('seconds'), 'seconds', index)
        if not 0 < s <= MAX_WAIT_S:
            raise PlanError('INVALID_TIMING', f'wait must be in (0, {MAX_WAIT_S}] s', index)
        return {'op': 'wait', 'seconds': s}
    d = _num(step.get('duration_s'), 'duration_s', index)
    if not MIN_MOVE_S <= d <= MAX_MOVE_S:
        raise PlanError('INVALID_TIMING', f'duration must be in [{MIN_MOVE_S}, {MAX_MOVE_S}] s', index)
    if op == 'gripper':
        p = _num(step.get('percent'), 'percent', index)
        if not GRIPPER_RANGE[0] <= p <= GRIPPER_RANGE[1]:
            raise PlanError('OUT_OF_RANGE', f'gripper percent must be within {GRIPPER_RANGE}', index)
        return {'op': 'gripper', 'percent': p, 'duration_s': d}
    joint = step.get('joint')
    if not isinstance(joint, str) or joint not in JOINT_LIMITS_DEG:
        raise PlanError('UNKNOWN_JOINT', f'unknown joint {joint!r}; allowed: {sorted(JOINT_LIMITS_DEG)}', index)
    deg = _num(step.get('degrees'), 'degrees', index)
    lo, hi = JOINT_LIMITS_DEG[joint]
    if not lo <= deg <= hi:
        raise PlanError('OUT_OF_RANGE', f'{joint} target {deg} is outside [{lo}, {hi}] degrees', index)
    return {'op': 'move_joint', 'joint': joint, 'degrees': deg, 'duration_s': d}


def validate_plan(plan):
    """Returns a normalised copy or raises PlanError. Also enforces step count, total duration and the per-move speed limit (needs prior pose)."""
    if not isinstance(plan, dict) or plan.get('schema') != SCHEMA or plan.get('schemaVersion') != SCHEMA_VERSION:
        raise PlanError('UNSUPPORTED_SCHEMA', f'expected {SCHEMA} {SCHEMA_VERSION}')
    if set(plan) - {'schema', 'schemaVersion', 'steps'}:
        raise PlanError('UNKNOWN_FIELD', 'unknown top-level field')
    steps = plan.get('steps')
    if not isinstance(steps, list):
        raise PlanError('INVALID_PLAN', 'steps must be a list')
    if not steps:
        raise PlanError('EMPTY_PLAN', 'the program produced no robot actions')
    if len(steps) > MAX_STEPS:
        raise PlanError('TOO_MANY_STEPS', f'more than {MAX_STEPS} steps')
    pose = {j: 0.0 for j in JOINT_LIMITS_DEG}  # assumed start pose = home; every move is checked against it
    out, total = [], 0.0
    for i, raw in enumerate(steps):
        s = validate_step(raw, i)
        if s['op'] == 'home':
            pose = {j: 0.0 for j in JOINT_LIMITS_DEG}; total += HOME_S
        elif s['op'] == 'wait':
            total += s['seconds']
        else:
            total += s['duration_s']
            if s['op'] == 'move_joint':
                speed = abs(s['degrees'] - pose[s['joint']]) / s['duration_s']
                if not speed <= MAX_SPEED_DEG_S:  # written so NaN could never pass
                    raise PlanError('TOO_FAST', f'{s["joint"]} would move at {speed:.1f} deg/s (limit {MAX_SPEED_DEG_S}); lengthen duration_s', i)
                pose[s['joint']] = s['degrees']
        out.append(s)
    if not total <= MAX_TOTAL_S:
        raise PlanError('TOO_LONG', f'plan lasts {total:.0f} s (limit {MAX_TOTAL_S})')
    return {'schema': SCHEMA, 'schemaVersion': SCHEMA_VERSION, 'steps': out}
