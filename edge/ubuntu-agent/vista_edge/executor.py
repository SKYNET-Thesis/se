"""Steps a validated SO-101 plan: Operator approval, STOP, timeout. A fake follower by default; a real arm only with a commissioning file.

A driver that does not declare `is_fake` is refused unless the caller also passes the owner-written commissioning profile (commissioning.py) of that
robot. The real path connects only AFTER the approval is consumed, never "jumps" to a start pose, and always disconnects (torque off) at the end.
Student code never runs here; only the plain-data plan does.
For the fake follower a joint that does not follow ends the run (`SafeFollower`); for a real arm `TrackedFollower` uses the commissioned limits.
"""
import hashlib
import json
import math
import time

from . import commissioning as C
from . import plan as P
from .guard import ActionRefused, SafeFollower, TrackedFollower

DT = 0.05                    # 20 Hz
START_TOLERANCE_DEG = 3.0    # the plan's speed check assumes it starts at home: never "jump" to get there


def plan_sha256(plan):
    return hashlib.sha256(json.dumps(P.validate_plan(plan), sort_keys=True, separators=(',', ':')).encode()).hexdigest()


class Approval:
    """One Operator approval for ONE run of ONE exact plan. The time limit is only the window to START; `revoke()` ends a running execution."""

    def __init__(self, request_id, plan_hash, operator_id, start_before, clock=time.monotonic):
        self.request_id, self.plan_hash, self.operator_id, self.start_before, self._clock = request_id, plan_hash, operator_id, start_before, clock
        self.used = self.revoked = False

    def consume(self, request_id, plan_hash):
        if self.revoked or self.used or request_id != self.request_id or plan_hash != self.plan_hash or not self._clock() < self.start_before:
            raise ActionRefused('NOT_APPROVED', 'no valid, unused Operator approval for exactly this plan')
        self.used = True

    def revoke(self):
        self.revoked = True


def _targets(plan):
    """Yields (step_index, {joint.pos: value}) every DT seconds. Linear interpolation from the previous commanded pose."""
    pose = {f'{j}.pos': 0.0 for j in P.JOINT_LIMITS_DEG}
    pose['gripper.pos'] = 0.0
    for index, step in enumerate(plan['steps']):
        end = dict(pose)
        if step['op'] == 'home':
            duration, end = P.HOME_S, {k: 0.0 for k in pose}
        elif step['op'] == 'wait':
            duration = step['seconds']
        else:
            duration = step['duration_s']
            end['gripper.pos' if step['op'] == 'gripper' else f"{step['joint']}.pos"] = step['percent' if step['op'] == 'gripper' else 'degrees']
        ticks = max(1, math.ceil(duration / DT))
        for k in range(1, ticks + 1):
            yield index, {key: pose[key] + (end[key] - pose[key]) * k / ticks for key in pose}
        pose = end


def execute_plan(plan, *, request_id, approval, driver, stop, clock=time.monotonic, sleep=time.sleep, timeout_s=P.MAX_TOTAL_S + 10, on_status=lambda s: None, commissioning=None):
    """Returns a result dict; never raises for a refused or interrupted run. `stop` is anything with is_set() (threading.Event)."""
    fake = getattr(driver, 'is_fake', False) is True
    result = {'requestId': request_id, 'state': 'FAILED', 'code': None, 'stepsDone': 0, 'commands': 0, 'engine': 'fake-follower' if fake else 'so101-follower', 'physical': not fake}

    def finish(state, code=None):
        result.update(state=state, code=code)
        on_status(dict(result))
        return result

    if not fake and commissioning is None:
        return finish('FAILED', 'PHYSICAL_DRIVER_NOT_COMMISSIONED')
    connected = False
    try:
        valid = P.validate_plan(plan)
        if fake:
            observed = driver.get_observation()
            if any(not abs(observed[f'{j}.pos']) <= START_TOLERANCE_DEG for j in P.JOINT_LIMITS_DEG):
                return finish('FAILED', 'START_POSE_NOT_HOME')
        else:
            C.check_plan(valid, commissioning)
        if stop.is_set():
            return finish('STOPPED', 'STOP_REQUESTED')
        approval.consume(request_id, plan_sha256(valid))
        authorized = lambda: not approval.revoked and not stop.is_set()
        if fake:
            follower = SafeFollower(driver, authorized)
        else:
            # torque comes on here, after the Operator's approval; the driver refuses a start pose away from home BEFORE enabling it
            driver.connect(start_pose_tolerance_deg=START_TOLERANCE_DEG)
            connected = True
            follower = TrackedFollower(driver, authorized, commissioning['jointLimitsDeg'], P.MAX_SPEED_DEG_S, commissioning['maxTrackingErrorDeg'])
        on_status({**result, 'state': 'RUNNING'})
        started = clock()
        for index, action in _targets(valid):
            if stop.is_set() or approval.revoked:
                return finish('STOPPED', 'STOP_REQUESTED')
            if not clock() - started < timeout_s:
                return finish('TIMED_OUT', 'RUN_TIMEOUT')
            follower.send_action(action, dt=DT)
            result['commands'] += 1
            result['stepsDone'] = index
            sleep(DT)
        result['stepsDone'] = len(valid['steps'])
        return finish('COMPLETED')
    except P.PlanError as error:
        return finish('FAILED', error.code)
    except C.CommissioningError:
        return finish('FAILED', 'OUTSIDE_COMMISSIONED_LIMITS')
    except ActionRefused as error:
        return finish('STOPPED' if stop.is_set() else 'FAILED', error.code)
    except Exception as error:  # a driver fault ends the run; it is reported, never hidden
        return finish('FAILED', getattr(error, 'code', None) or f'DRIVER_ERROR:{type(error).__name__}')
    finally:
        if connected:
            driver.disconnect()   # torque off
