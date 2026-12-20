"""Gateway in front of a LeRobot-style follower driver.

Claude 02 showed on LeRobot 0.6.2 (fake bus) that `send_action` forwards an absolute 500° command and that the relative step cap lets NaN through.
LeRobot's own limits are therefore NOT a safety layer here. `SafeFollower` validates every action itself and either forwards it unchanged or
refuses; it never clamps or rewrites a value. It does not open hardware: the wrapped driver is injected by the caller.
"""
import math

from .plan import GRIPPER_RANGE, JOINT_LIMITS_DEG, MAX_SPEED_DEG_S


class ActionRefused(ValueError):
    def __init__(self, code, message, detail=None):
        super().__init__(message)
        self.code = code
        self.detail = detail   # diagnostics only (e.g. which joint, expected/measured); never used to decide anything


def check_action(action, current=None, dt=None, limits=None):
    """`action`: {'<joint>.pos': degrees, 'gripper.pos': percent} for ALL joints. `current`/`dt` enable the relative speed check.
    `limits` replaces the plan's joint range (used only for the executor's own transit between the arm's real pose and the plan's start)."""
    expected = {f'{j}.pos' for j in JOINT_LIMITS_DEG} | {'gripper.pos'}
    if not isinstance(action, dict) or set(action) != expected:
        raise ActionRefused('BAD_KEYS', 'action must contain exactly the six SO-101 joint targets')
    for key, value in action.items():
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ActionRefused('NOT_A_NUMBER', f'{key} is not a number')
        if not math.isfinite(value):
            raise ActionRefused('NOT_FINITE', f'{key} is NaN/Infinity')
        lo, hi = GRIPPER_RANGE if key == 'gripper.pos' else (limits or JOINT_LIMITS_DEG)[key[:-4]]
        if not lo <= value <= hi:
            raise ActionRefused('OUT_OF_RANGE', f'{key}={value} outside [{lo}, {hi}]')
    if current is not None:
        if dt is None or isinstance(dt, bool) or not isinstance(dt, (int, float)) or not math.isfinite(dt) or dt <= 0:
            raise ActionRefused('INVALID_TIMING', 'dt must be a positive finite number')
        for key in expected:
            if key == 'gripper.pos':
                continue
            cur = current.get(key)
            if isinstance(cur, bool) or not isinstance(cur, (int, float)) or not math.isfinite(cur):
                raise ActionRefused('BAD_STATE', f'current {key} is not a finite number')
            if not abs(action[key] - cur) / dt <= MAX_SPEED_DEG_S:  # negated <= so NaN can never pass
                raise ActionRefused('TOO_FAST', f'{key} step exceeds {MAX_SPEED_DEG_S} deg/s')


class SafeFollower:
    def __init__(self, driver, authorize):
        self._driver, self._authorize = driver, authorize  # authorize() -> bool: ownership + approval + stop-latch, evaluated on EVERY action

    def send_action(self, action, dt):
        if not self._authorize():
            raise ActionRefused('NOT_AUTHORIZED', 'hardware ownership/approval is not valid')
        check_action(action, current=self._driver.get_observation(), dt=dt)
        return self._driver.send_action(action)


class TrackedFollower:
    """For a real arm. Real servos lag the target, so speed is checked between successive TARGETS and the lag has its own limit.
    `limits`: the range of the student's program {joint: [min, max]}; `span`: the calibrated range, used only for transit moves;
    `start`: the pose read just after torque came on (the first target is compared with it); `max_error`: largest allowed |measured - last target| in degrees."""

    def __init__(self, driver, authorize, limits, max_speed, max_error, span=None, start=None):
        self._driver, self._authorize, self._limits, self._span = driver, authorize, limits, span or limits
        self._max_speed, self._max_error = max_speed, max_error
        self._target = dict(start) if start is not None else None
        self.measured = self.expected = None   # the last reading and the target it was compared with (telemetry only; no extra read)

    def send_action(self, action, dt, transit=False):
        if not self._authorize():
            raise ActionRefused('NOT_AUTHORIZED', 'hardware ownership/approval is not valid')
        measured = self._driver.get_observation()
        if self._target is None:
            self._target = dict(measured)
        self.measured, self.expected = measured, self._target
        bounds = self._span if transit else self._limits
        for joint, (low, high) in bounds.items():
            key = f'{joint}.pos'
            if not abs(measured[key] - self._target[key]) <= self._max_error:   # negated <= so a NaN reading stops the run
                raise ActionRefused('TRACKING_ERROR', f'{joint} is not following its target', {
                    'joint': joint, 'expectedDeg': round(float(self._target[key]), 2), 'measuredDeg': round(float(measured[key]), 2),
                    'trackingErrorDeg': round(abs(float(measured[key]) - float(self._target[key])), 2), 'thresholdDeg': self._max_error, 'transit': bool(transit),
                    'measuredAll': {j: round(float(measured[f'{j}.pos']), 2) for j in bounds}, 'expectedAll': {j: round(float(self._target[f'{j}.pos']), 2) for j in bounds}})
            check_value = action.get(key)
            if not (isinstance(check_value, (int, float)) and low <= check_value <= high):
                raise ActionRefused('OUT_OF_RANGE', f'{joint} target outside the allowed range')
            if not abs(action[key] - self._target[key]) / dt <= self._max_speed + 1e-9:
                raise ActionRefused('TOO_FAST', f'{joint} target faster than the allowed speed')
        check_action(action, limits=bounds)
        sent = self._driver.send_action(action)
        self._target = dict(action)
        return sent
