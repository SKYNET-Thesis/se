"""The commissioning file of ONE real SO-101 follower. It does not exist by default, and without it nothing physical can run.

It binds a Production robot to one USB follower and one pinned calibration, and records who allowed physical runs. Everything the calibration already
states (joint range, and from it the range a program may use) is derived here; speed and tracking limits have defaults and may be tightened.
Write one from the saved leader/follower pair with:
  python -m vista_edge.commissioning --pair <so101-pair.json> --robot-id <uuid> --approved-by "<name>" --out <commissioning.json>
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path

from . import plan as P

SCHEMA = 'vista.so101.commissioning.v1'
MAX_TRACKING_ERROR_DEG = 15.0
DEFAULT_APPROACH_SPEED_DEG_S = 30.0
ENCODER_STEPS = 4095                  # STS3215: LeRobot's degree mode is (position - middle of range) * 360 / 4095
POSE_MARGIN_DEG = 3.0                 # a joint resting on its hard stop may read slightly beyond the recorded range


class CommissioningError(ValueError):
    pass


def _number(value, name, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low < value <= high:
        raise CommissioningError(f'{name} must be a number in ({low}, {high}]')
    return float(value)


def calibration_span(calibration_file, calibration_sha256):
    """{joint: [min, max]} in degrees, from the pinned calibration file itself."""
    try:
        raw = Path(calibration_file).read_bytes()
    except OSError as error:
        raise CommissioningError('the pinned calibration file cannot be read') from error
    if hashlib.sha256(raw).hexdigest() != calibration_sha256:
        raise CommissioningError('the calibration file is not the pinned one')
    try:
        data = json.loads(raw)
        half = {joint: (data[joint]['range_max'] - data[joint]['range_min']) * 180 / ENCODER_STEPS for joint in P.JOINT_LIMITS_DEG}
    except (ValueError, KeyError, TypeError) as error:
        raise CommissioningError('the calibration file does not describe all five joints') from error
    if not all(math.isfinite(v) and 0 < v <= 180 for v in half.values()):
        raise CommissioningError('the calibration ranges are not usable')
    return {joint: [-v, v] for joint, v in half.items()}


def load(path):
    path = Path(path)
    info = os.stat(path)
    if info.st_mode & 0o022 or info.st_uid != os.getuid():
        raise CommissioningError('the commissioning file must belong to this user and not be writable by others')
    data = json.loads(path.read_text())
    if not isinstance(data, dict) or data.get('schema') != SCHEMA:
        raise CommissioningError(f'schema must be {SCHEMA}')
    for key in ('robotId', 'followerSerial', 'calibrationFile', 'calibrationSha256', 'ownerApprovedBy'):
        if not isinstance(data.get(key), str) or not data[key].strip():
            raise CommissioningError(f'{key} is required')
    span = calibration_span(data['calibrationFile'], data['calibrationSha256'])
    widest = {joint: [max(low, span[joint][0]), min(high, span[joint][1])] for joint, (low, high) in P.JOINT_LIMITS_DEG.items()}
    limits = data.get('jointLimitsDeg', widest)           # optional: only to tighten
    if not isinstance(limits, dict) or set(limits) != set(P.JOINT_LIMITS_DEG):
        raise CommissioningError('jointLimitsDeg, when given, must give [min, max] for all five joints')
    for joint, pair in limits.items():
        low, high = widest[joint]
        if not (isinstance(pair, list) and len(pair) == 2 and all(isinstance(v, (int, float)) and math.isfinite(v) for v in pair) and low <= pair[0] <= 0 <= pair[1] <= high):
            raise CommissioningError(f'jointLimitsDeg.{joint} must contain 0 and lie within [{low:.1f}, {high:.1f}]')
    data['jointLimitsDeg'], data['calibrationSpanDeg'] = limits, span
    data['maxSpeedDegS'] = _number(data.get('maxSpeedDegS', P.MAX_SPEED_DEG_S), 'maxSpeedDegS', 0, P.MAX_SPEED_DEG_S)
    data['approachSpeedDegS'] = _number(data.get('approachSpeedDegS', DEFAULT_APPROACH_SPEED_DEG_S), 'approachSpeedDegS', 0, DEFAULT_APPROACH_SPEED_DEG_S)
    data['maxTrackingErrorDeg'] = _number(data.get('maxTrackingErrorDeg', MAX_TRACKING_ERROR_DEG), 'maxTrackingErrorDeg', 0, MAX_TRACKING_ERROR_DEG)
    return data


def check_pose(pose, profile):
    """The pose read from the arm must be a finite pose inside the calibrated range; anything else means the calibration or the reading is wrong."""
    for joint, (low, high) in profile['calibrationSpanDeg'].items():
        value = pose.get(f'{joint}.pos')
        if not (isinstance(value, (int, float)) and low - POSE_MARGIN_DEG <= value <= high + POSE_MARGIN_DEG):
            raise CommissioningError(f'{joint} reads {value}, outside the calibrated range [{low:.1f}, {high:.1f}]')
    gripper = pose.get('gripper.pos')
    if not (isinstance(gripper, (int, float)) and -1 <= gripper <= 101):
        raise CommissioningError(f'gripper reads {gripper}, outside 0..100')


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


def write(pair_file, robot_id, approved_by, out):
    """Builds the file from the saved pair; refuses to overwrite."""
    follower = json.loads(Path(pair_file).read_text())['follower']
    serial = follower['usbSerial']
    name = f'vista_so101_follower_{serial}'
    if name not in follower.get('acceptedConfigNames', []):
        raise CommissioningError(f'the pair file does not accept {name}')
    calibration = os.path.join(follower['calibrationDir'], f'{name}.json')
    data = {'schema': SCHEMA, 'robotId': robot_id, 'followerSerial': serial, 'calibrationFile': calibration,
            'calibrationSha256': hashlib.sha256(Path(calibration).read_bytes()).hexdigest(), 'ownerApprovedBy': approved_by}
    with os.fdopen(os.open(out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as handle:
        json.dump(data, handle, indent=2)
    return load(out)


def main(argv=None):
    ap = argparse.ArgumentParser(prog='vista-edge-commissioning')
    ap.add_argument('--pair', required=True)
    ap.add_argument('--robot-id', required=True)
    ap.add_argument('--approved-by', required=True, help='the person who allows physical runs on this arm')
    ap.add_argument('--out', required=True)
    a = ap.parse_args(argv)
    profile = write(a.pair, a.robot_id, a.approved_by, a.out)
    print(json.dumps({k: profile[k] for k in ('robotId', 'followerSerial', 'jointLimitsDeg', 'calibrationSpanDeg', 'maxSpeedDegS', 'approachSpeedDegS', 'maxTrackingErrorDeg')}, indent=2))


if __name__ == '__main__':
    main()
