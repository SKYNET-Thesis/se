"""The owner-written commissioning file of ONE real SO-101 follower. It does not exist by default, and without it nothing physical can run.

Every value in it is something a person verified on the arm; nothing here is guessed or filled in by the agent.
"""
import json
import math
import os
from pathlib import Path

from . import plan as P

SCHEMA = 'vista.so101.commissioning.v1'
MAX_TRACKING_ERROR_DEG = 15.0


class CommissioningError(ValueError):
    pass


def _number(value, name, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low < value <= high:
        raise CommissioningError(f'{name} must be a number in ({low}, {high}]')
    return float(value)


def load(path):
    path = Path(path)
    info = os.stat(path)
    if info.st_mode & 0o022 or info.st_uid != os.getuid():
        raise CommissioningError('the commissioning file must belong to this user and not be writable by others')
    data = json.loads(path.read_text())
    if not isinstance(data, dict) or data.get('schema') != SCHEMA:
        raise CommissioningError(f'schema must be {SCHEMA}')
    # mechanicalSupport: how the arm is held when torque goes off (Stop, end of run, fault). ownerApprovedBy: the Owner accepted physical runs on this arm.
    for key in ('robotId', 'followerSerial', 'calibrationFile', 'calibrationSha256', 'verifiedBy', 'verifiedAt', 'mechanicalSupport', 'ownerApprovedBy'):
        if not isinstance(data.get(key), str) or not data[key].strip():
            raise CommissioningError(f'{key} is required')
    if data.get('homeVerified') is not True:
        raise CommissioningError('homeVerified must be true: the all-zero home pose has to be checked on this arm')
    limits = data.get('jointLimitsDeg')
    if not isinstance(limits, dict) or set(limits) != set(P.JOINT_LIMITS_DEG):
        raise CommissioningError('jointLimitsDeg must give [min, max] for all five joints')
    for joint, pair in limits.items():
        low, high = P.JOINT_LIMITS_DEG[joint]
        if not (isinstance(pair, list) and len(pair) == 2 and all(isinstance(v, (int, float)) and math.isfinite(v) for v in pair) and low <= pair[0] <= 0 <= pair[1] <= high):
            raise CommissioningError(f'jointLimitsDeg.{joint} must contain 0 and lie within [{low}, {high}]')
    data['maxSpeedDegS'] = _number(data.get('maxSpeedDegS'), 'maxSpeedDegS', 0, P.MAX_SPEED_DEG_S)
    data['maxTrackingErrorDeg'] = _number(data.get('maxTrackingErrorDeg'), 'maxTrackingErrorDeg', 0, MAX_TRACKING_ERROR_DEG)
    return data


def check_plan(plan, profile):
    """The validated plan must also fit what was verified on this arm: joint range and speed."""
    pose = {joint: 0.0 for joint in P.JOINT_LIMITS_DEG}
    for index, step in enumerate(plan['steps']):
        if step['op'] == 'home':
            if any(abs(pose[j]) / P.HOME_S > profile['maxSpeedDegS'] for j in pose):
                raise CommissioningError(f'step {index}: returning home is faster than the commissioned speed')
            pose = {joint: 0.0 for joint in pose}
        elif step['op'] == 'move_joint':
            low, high = profile['jointLimitsDeg'][step['joint']]
            if not low <= step['degrees'] <= high:
                raise CommissioningError(f"step {index}: {step['joint']}={step['degrees']} is outside the commissioned range [{low}, {high}]")
            if not abs(step['degrees'] - pose[step['joint']]) / step['duration_s'] <= profile['maxSpeedDegS']:
                raise CommissioningError(f'step {index}: faster than the commissioned speed')
            pose[step['joint']] = step['degrees']
