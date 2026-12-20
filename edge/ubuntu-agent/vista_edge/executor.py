"""Steps a validated SO-101 plan: Operator approval, STOP, timeout. A fake follower by default; a real arm only with a commissioning file.

A driver that does not declare `is_fake` is refused unless the caller also passes the commissioning profile (commissioning.py) of that robot.
The real path connects only AFTER the approval is consumed. It never assumes where the arm is: it reads the pose, moves slowly from there to the
plan's start (all zeros), runs the plan, moves back to the pose it started from, and always disconnects (torque off). STOP, a fault or a timeout
turns torque off where the arm is; there is no automatic return then.
Student code never runs here; only the plain-data plan does.
For the fake follower a joint that does not follow ends the run (`SafeFollower`); for a real arm `TrackedFollower` uses the commissioned limits.
"""
import hashlib
import json
import math
import os
import time

from . import commissioning as C
from . import plan as P
from .guard import ActionRefused, SafeFollower, TrackedFollower

DT = 0.05                    # 20 Hz
START_TOLERANCE_DEG = 3.0    # fake follower only: it must be at the plan's start
APPROACH_SPEED_DEG_S = 30.0  # transit between the arm's real pose and the plan's start
GRIPPER_SPEED_PCT_S = 50.0
MIN_TRANSIT_S = 2.0
HOME_POSE = {**{f'{j}.pos': 0.0 for j in P.JOINT_LIMITS_DEG}, 'gripper.pos': 0.0}


def _write_diagnostic(report):
    """One JSON line per refused run (which joint, expected, measured, error, threshold). Best effort: a write problem never changes how the run ends."""
    try:
        import json
        path = os.environ.get('VISTA_EDGE_DIAG_LOG') or os.path.expanduser('~/.local/share/vista-edge/diagnostics/refused-runs.jsonl')
        os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
        with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600), 'a') as handle:
            handle.write(json.dumps(report, sort_keys=True) + '\n')
    except Exception:
        pass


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
    pose = dict(HOME_POSE)
    for index, step in enumerate(plan['steps']):
        end = dict(pose)
        if step['op'] == 'home':
            duration, end = P.HOME_S, dict(HOME_POSE)
        elif step['op'] == 'wait':
            duration = step['seconds']
        else:
            duration = step['duration_s']
            end['gripper.pos' if step['op'] == 'gripper' else f"{step['joint']}.pos"] = step['percent' if step['op'] == 'gripper' else 'degrees']
        ticks = max(1, math.ceil(duration / DT))
        for k in range(1, ticks + 1):
            yield index, {key: pose[key] + (end[key] - pose[key]) * k / ticks for key in pose}
        pose = end


def end_pose(plan):
    """The last commanded target of a validated plan."""
    pose = dict(HOME_POSE)
    for _, pose in _targets(plan):
        pass
    return pose


def transit_seconds(start, goal, speed=APPROACH_SPEED_DEG_S):
    joints = max(abs(goal[f'{j}.pos'] - start[f'{j}.pos']) for j in P.JOINT_LIMITS_DEG)
    return max(MIN_TRANSIT_S, joints / speed, abs(goal['gripper.pos'] - start['gripper.pos']) / GRIPPER_SPEED_PCT_S)


def transit(start, goal, speed=APPROACH_SPEED_DEG_S):
    """Continuous joint-space move from `start` to `goal`, all joints together, no faster than `speed`."""
    ticks = max(1, math.ceil(transit_seconds(start, goal, speed) / DT))
    for k in range(1, ticks + 1):
        yield {key: start[key] + (goal[key] - start[key]) * k / ticks for key in goal}


def execute_plan(plan, *, request_id, approval, driver, stop, clock=time.monotonic, sleep=time.sleep, timeout_s=P.MAX_TOTAL_S + 10, on_status=lambda s: None, commissioning=None,
                 path_check=None, on_sample=None):
    """Returns a result dict; never raises for a refused or interrupted run. `stop` is anything with is_set() (threading.Event).
    `on_sample` (display only) receives, per command sent, the pose measured just before it and the target that pose was following."""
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
        if not fake and path_check is None:
            return finish('FAILED', 'APPROACH_NOT_CHECKED')
        approval.consume(request_id, plan_sha256(valid))
        authorized = lambda: not approval.revoked and not stop.is_set()
        speed = APPROACH_SPEED_DEG_S
        if fake:
            follower = SafeFollower(driver, authorized)
        else:
            speed = min(commissioning.get('approachSpeedDegS', APPROACH_SPEED_DEG_S), commissioning['maxSpeedDegS'])
            span = commissioning['calibrationSpanDeg']

            def verify(present):
                # before torque: the real pose is inside the calibrated range, and both transit moves are free of new self-collision
                C.check_pose(present, commissioning)
                path_check(present, HOME_POSE)
                path_check(end_pose(valid), HOME_POSE)

            # torque comes on here, after the Operator's approval; the driver runs `verify` on the pose it reads BEFORE enabling it
            driver.connect(verify=verify)
            connected = True
            start = driver.get_observation()
            follower = TrackedFollower(driver, authorized, commissioning['jointLimitsDeg'], commissioning['maxSpeedDegS'], commissioning['maxTrackingErrorDeg'],
                                       span=span, start=start)
            timeout_s += 2 * transit_seconds(start, HOME_POSE, speed) + transit_seconds(end_pose(valid), HOME_POSE, speed)
        on_status({**result, 'state': 'RUNNING'})
        started = clock()

        def halted():
            if stop.is_set() or approval.revoked:
                return finish('STOPPED', 'STOP_REQUESTED')
            if not clock() - started < timeout_s:
                return finish('TIMED_OUT', 'RUN_TIMEOUT')
            return None

        previous = [None]

        def observed(action, phase, step):
            if on_sample is None:
                return
            try:
                if fake:
                    measured, expected = driver.get_observation(), action
                else:
                    measured, expected = follower.measured, follower.expected
                on_sample({'t': clock() - started, 'source': result['engine'], 'phase': phase, 'step': step, 'measured': measured, 'commanded': expected or previous[0]})
                previous[0] = action
            except Exception:
                pass   # a display problem never changes how the run goes

        def move(actions, phase, **kw):
            for action in actions:
                ended = halted()
                if ended:
                    return ended
                follower.send_action(action, dt=DT, **kw)
                result['commands'] += 1
                observed(action, phase, None)
                sleep(DT)
            return None

        if not fake:
            ended = move(transit(start, HOME_POSE, speed), 'approach', transit=True)
            if ended:
                return ended
        for index, action in _targets(valid):
            ended = halted()
            if ended:
                return ended
            follower.send_action(action, dt=DT)
            result['commands'] += 1
            result['stepsDone'] = index
            observed(action, 'program', index)
            sleep(DT)
        result['stepsDone'] = len(valid['steps'])
        if not fake:
            last = end_pose(valid)
            for leg in ((last, HOME_POSE), (HOME_POSE, {key: start[key] for key in HOME_POSE})):
                if leg[0] != leg[1]:
                    ended = move(transit(leg[0], leg[1], speed), 'return', transit=True)
                    if ended:
                        return ended
        return finish('COMPLETED')
    except P.PlanError as error:
        return finish('FAILED', error.code)
    except C.CommissioningError:
        return finish('FAILED', 'OUTSIDE_COMMISSIONED_LIMITS')
    except ActionRefused as error:
        if getattr(error, 'detail', None):
            report = {**error.detail, 'code': error.code, 'requestId': request_id, 'phase': 'approach' if error.detail.get('transit') and not result['stepsDone'] else 'program',
                      'stepsDone': result['stepsDone'], 'commands': result['commands'], 'approachSpeedDegS': (commissioning or {}).get('approachSpeedDegS'), 'at': time.time()}
            result['diagnostic'] = report
            _write_diagnostic(report)
        return finish('STOPPED' if stop.is_set() else 'FAILED', error.code)
    except Exception as error:  # a driver fault ends the run; it is reported, never hidden
        return finish('FAILED', getattr(error, 'code', None) or f'DRIVER_ERROR:{type(error).__name__}')
    finally:
        if connected:
            driver.disconnect()   # torque off
