"""The gates in front of a real arm, with a stand-in driver (no lerobot, no serial). The LeRobot driver itself: test_so101_adapter.py."""
import hashlib
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vista_edge import commissioning as C
from vista_edge import executor as X
from vista_edge import plan as P
from vista_edge import robot_execution as R

PLAN = {'schema': P.SCHEMA, 'schemaVersion': P.SCHEMA_VERSION, 'steps': [{'op': 'home'}, {'op': 'move_joint', 'joint': 'shoulder_pan', 'degrees': 20, 'duration_s': 2}, {'op': 'home'}]}
EID = 'abcdef12-0000-4000-8000-000000000000'
# a calibration shaped like the real follower's (half spans: 122.7, 107.1, 99.4, 105.2, 170.4 degrees)
CALIBRATION = {name: {'id': i + 1, 'drive_mode': 0, 'homing_offset': 0, 'range_min': low, 'range_max': high} for i, (name, low, high) in enumerate(
    (('shoulder_pan', 645, 3436), ('shoulder_lift', 829, 3266), ('elbow_flex', 901, 3162), ('wrist_flex', 747, 3140), ('wrist_roll', 118, 3994), ('gripper', 1287, 2795)))}
_TMP = tempfile.TemporaryDirectory()
CAL_FILE = Path(_TMP.name) / 'vista_so101_follower_SERIAL1.json'
CAL_FILE.write_text(json.dumps(CALIBRATION))
CAL_SHA = hashlib.sha256(CAL_FILE.read_bytes()).hexdigest()
MINIMAL = {'schema': C.SCHEMA, 'robotId': 'robot-1', 'followerSerial': 'SERIAL1', 'calibrationFile': str(CAL_FILE), 'calibrationSha256': CAL_SHA, 'ownerApprovedBy': 'nobody (test)'}
SPAN = C.calibration_span(CAL_FILE, CAL_SHA)
PROFILE = {**MINIMAL, 'jointLimitsDeg': {j: [-30, 30] for j in P.JOINT_LIMITS_DEG}, 'calibrationSpanDeg': SPAN, 'maxSpeedDegS': 60.0, 'approachSpeedDegS': 30.0, 'maxTrackingErrorDeg': 8.0}
# the follower's measured resting pose: folded, shoulder beyond the program range of +-90
REST = {'shoulder_pan.pos': -9.5, 'shoulder_lift.pos': -101.2, 'elbow_flex.pos': 96.2, 'wrist_flex.pos': 80.0, 'wrist_roll.pos': 85.5, 'gripper.pos': 1.1}
NO_COLLISION = lambda start, goal: None
SIM = lambda plan: {'engine': 'mujoco', 'ok': True}


class Arm:
    is_fake = False

    def __init__(self, stuck=False, pose=None):
        self.pose = dict(pose) if pose else {f'{j}.pos': 0.0 for j in P.JOINT_LIMITS_DEG} | {'gripper.pos': 0.0}
        self.stuck, self.events, self.commands, self.sent = stuck, [], 0, []

    def connect(self, verify=None):
        if verify:
            verify(dict(self.pose))       # as the driver does: on the pose read with torque off
        self.events.append(('connect',))

    def disconnect(self): self.events.append(('disconnect',))
    def get_observation(self): return dict(self.pose)
    def send_action(self, action):
        self.commands += 1
        self.sent.append(dict(action))
        if not self.stuck: self.pose.update(action)
        return action


def execute(arm, profile=PROFILE, plan=PLAN, stop=None, approval=None, path_check=NO_COLLISION):
    approval = approval or X.Approval(EID, X.plan_sha256(plan), 'operator', start_before=time.monotonic() + 60)
    return X.execute_plan(plan, request_id=EID, approval=approval, driver=arm, stop=stop or threading.Event(), sleep=lambda _: None, commissioning=profile, path_check=path_check)


class Executor(unittest.TestCase):
    def test_commissioned_run_connects_after_approval_and_always_disconnects(self):
        arm = Arm(); result = execute(arm)
        self.assertEqual((result['state'], result['engine'], result['physical']), ('COMPLETED', 'so101-follower', True))
        self.assertEqual(arm.events, [('connect',), ('disconnect',)])

    def test_no_connection_without_commissioning_approval_or_with_stop_pressed(self):
        stop = threading.Event(); stop.set()
        wrong = X.Approval('other', X.plan_sha256(PLAN), 'operator', start_before=time.monotonic() + 60)
        for kwargs, code in (({'profile': None}, 'PHYSICAL_DRIVER_NOT_COMMISSIONED'), ({'approval': wrong}, 'NOT_APPROVED'), ({'stop': stop}, 'STOP_REQUESTED')):
            arm = Arm(); self.assertEqual(execute(arm, **kwargs)['code'], code); self.assertEqual(arm.events, [])

    def test_a_joint_that_does_not_follow_ends_the_run_with_torque_off(self):
        arm = Arm(stuck=True); result = execute(arm)
        self.assertEqual((result['state'], result['code']), ('FAILED', 'TRACKING_ERROR'))
        # Diagnostics only: the refusal names the joint with expected/measured angles and is written to the local log; it decides nothing.
        diagnostic = result['diagnostic']
        self.assertEqual(diagnostic['code'], 'TRACKING_ERROR')
        self.assertIn(diagnostic['joint'], diagnostic['measuredAll'])
        self.assertGreater(diagnostic['trackingErrorDeg'], diagnostic['thresholdDeg'])
        self.assertEqual(arm.events[-1], ('disconnect',))

    def test_stop_during_the_run_disconnects(self):
        arm, stop = Arm(), threading.Event()
        original = arm.send_action
        arm.send_action = lambda a: (original(a), stop.set() if arm.commands == 5 else None)[0]
        self.assertEqual(execute(arm, stop=stop)['state'], 'STOPPED')
        self.assertEqual(arm.events[-1], ('disconnect',))

    def test_plan_outside_the_commissioned_range_or_speed_never_connects(self):
        for profile in ({**PROFILE, 'jointLimitsDeg': {j: [-10, 10] for j in P.JOINT_LIMITS_DEG}}, {**PROFILE, 'maxSpeedDegS': 5.0}):
            arm = Arm(); self.assertEqual(execute(arm, profile=profile)['code'], 'OUTSIDE_COMMISSIONED_LIMITS'); self.assertEqual(arm.events, [])


class FromTheRealPose(unittest.TestCase):
    """The arm is wherever it is: the run reads that pose, moves continuously from it, and comes back to it."""

    def biggest_step(self, arm, start):
        previous, worst = start, 0.0
        for action in arm.sent:
            worst = max(worst, max(abs(action[f'{j}.pos'] - previous[f'{j}.pos']) for j in P.JOINT_LIMITS_DEG))
            previous = action
        return worst

    def test_a_run_from_rest_is_continuous_and_returns_to_rest(self):
        arm = Arm(pose=REST); result = execute(arm)
        self.assertEqual((result['state'], result['stepsDone']), ('COMPLETED', 3))
        for key, value in REST.items():
            self.assertAlmostEqual(arm.sent[-1][key], value, places=6, msg=key)
        self.assertLess(abs(arm.sent[0]['shoulder_lift.pos'] - REST['shoulder_lift.pos']), 30 * X.DT + 1e-9)   # no jump on the first command
        self.assertLessEqual(self.biggest_step(arm, REST), 60 * X.DT + 1e-9)
        first_zero = next(i for i, a in enumerate(arm.sent) if all(abs(a[f'{j}.pos']) < 1e-9 for j in P.JOINT_LIMITS_DEG))
        self.assertLessEqual(self.biggest_step(type('A', (), {'sent': arm.sent[:first_zero + 1]})(), REST), 30 * X.DT + 1e-9)     # approach at the transit speed
        self.assertGreater(first_zero * X.DT, 101.2 / 30 - X.DT)
        self.assertEqual(arm.events, [('connect',), ('disconnect',)])

    def test_stop_during_the_approach_turns_torque_off_where_it_is(self):
        arm, stop = Arm(pose=REST), threading.Event()
        original = arm.send_action
        arm.send_action = lambda a: (original(a), stop.set() if arm.commands == 20 else None)[0]
        result = execute(arm, stop=stop)
        self.assertEqual((result['state'], arm.commands, result['stepsDone']), ('STOPPED', 20, 0))
        self.assertEqual(arm.events[-1], ('disconnect',))

    def test_a_pose_outside_the_calibration_or_a_colliding_approach_never_enables_torque(self):
        def collides(start, goal):
            raise RuntimeError('APPROACH_COLLISION')
        for arm, kwargs, code in ((Arm(pose={**REST, 'elbow_flex.pos': 130.0}), {}, 'OUTSIDE_COMMISSIONED_LIMITS'),
                                  (Arm(pose={**REST, 'wrist_roll.pos': float('nan')}), {}, 'OUTSIDE_COMMISSIONED_LIMITS'),
                                  (Arm(pose=REST), {'path_check': collides}, 'DRIVER_ERROR:RuntimeError'),
                                  (Arm(pose=REST), {'path_check': None}, 'APPROACH_NOT_CHECKED')):
            result = execute(arm, **kwargs)
            self.assertEqual((result['code'], arm.events, arm.sent), (code, [], []))


class EdgeClient(unittest.TestCase):
    def run_one(self, *, physical=True, profile=PROFILE, answer=f'ROBOT {EID[:8]}', robot='robot-1', simulate=SIM):
        arm, calls, reports = Arm(), [], []

        def call(method, path, body=None):
            calls.append(path.rsplit('/', 1)[-1])
            if method == 'GET': return {'executions': [{'id': EID, 'robotId': robot, 'physical': physical, 'plan': PLAN, 'planSha256': R.wire_sha256(PLAN)}]}
            if path.endswith('/claim'): return {'plan': PLAN}
            if path.endswith('/heartbeat'): return {'stop': False}
            reports.append(body); return {}

        report = R.run_one(call, ask=lambda _: answer, say=lambda *_: None, sleep=lambda _: None, poll_s=0.002, simulate=simulate, commissioning=profile, physical_driver=lambda _: arm, path_check=NO_COLLISION)
        return report, arm, calls

    def test_real_run_needs_commissioning_for_that_robot_a_simulation_and_the_robot_confirmation(self):
        for kwargs in ({'profile': None}, {'robot': 'robot-2'}, {'answer': EID[:8]}, {'simulate': None}, {'simulate': lambda p: {'engine': 'mock', 'ok': True}}):
            report, arm, calls = self.run_one(**kwargs)
            self.assertIsNone(report, kwargs); self.assertNotIn('claim', calls); self.assertEqual(arm.events, [])

    def test_confirmed_real_run_reports_the_real_engine(self):
        report, arm, _ = self.run_one()
        self.assertEqual((report['state'], report['engine'], report['physical']), ('COMPLETED', 'so101-follower', True))
        self.assertEqual(arm.events[-1], ('disconnect',))

    def test_a_fake_follower_approval_never_touches_the_real_driver(self):
        report, arm, _ = self.run_one(physical=False, answer=EID[:8])
        self.assertEqual((report['physical'], report['engine']), (False, 'fake-follower'))
        self.assertEqual(arm.events, [])


class Preflight(unittest.TestCase):
    def preflight(self, pose, path_check=NO_COLLISION):
        class Reader:
            def read_pose(self): return {key[:-4]: value for key, value in pose.items()}
        return R.preflight(Reader(), PROFILE, path_check)

    def test_the_resting_pose_is_a_valid_start(self):
        report = self.preflight(REST)
        self.assertTrue(report['ok'], report)
        self.assertEqual(report['pose']['shoulder_lift'], -101.2)

    def test_reports_why_a_run_cannot_start(self):
        def collides(start, goal):
            raise RuntimeError('upper_arm and gripper collide')
        self.assertIn('calibrated range', str(self.preflight({**REST, 'elbow_flex.pos': 140.0})['away']))
        self.assertIn('collide', str(self.preflight(REST, collides)['away']))
        self.assertIsNone(R.path_check_of(lambda plan: None))


class CommissioningFile(unittest.TestCase):
    def load(self, data, mode=0o600):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'c.json'; path.write_text(json.dumps(data)); os.chmod(path, mode)
            return C.load(path)

    def test_everything_the_calibration_states_is_derived(self):
        profile = self.load(MINIMAL)
        self.assertEqual((profile['maxSpeedDegS'], profile['approachSpeedDegS'], profile['maxTrackingErrorDeg']), (60.0, 30.0, 15.0))
        self.assertAlmostEqual(profile['calibrationSpanDeg']['shoulder_lift'][1], 107.1, places=1)
        self.assertEqual(profile['jointLimitsDeg']['shoulder_lift'], [-90.0, 90.0])
        self.assertEqual(profile['jointLimitsDeg']['wrist_roll'], [-150.0, 150.0])

    def test_strict_loading(self):
        self.assertEqual(self.load({**MINIMAL, 'maxSpeedDegS': 20})['maxSpeedDegS'], 20.0)
        for bad in ({**MINIMAL, 'maxSpeedDegS': 500}, {**MINIMAL, 'approachSpeedDegS': 90}, {**MINIMAL, 'maxTrackingErrorDeg': float('nan')},
                    {**MINIMAL, 'jointLimitsDeg': {j: [-180, 180] for j in P.JOINT_LIMITS_DEG}}, {**MINIMAL, 'calibrationSha256': '0' * 64},
                    {k: v for k, v in MINIMAL.items() if k != 'calibrationSha256'}, {k: v for k, v in MINIMAL.items() if k != 'ownerApprovedBy'}):
            with self.assertRaises(C.CommissioningError): self.load(bad)
        with self.assertRaises(C.CommissioningError): self.load(MINIMAL, mode=0o666)
        with self.assertRaises(FileNotFoundError): C.load('/nonexistent/commissioning.json')

    def test_the_file_is_built_from_the_saved_pair_and_never_overwritten(self):
        with tempfile.TemporaryDirectory() as folder:
            pair = Path(folder) / 'pair.json'
            pair.write_text(json.dumps({'follower': {'usbSerial': 'SERIAL1', 'acceptedConfigNames': [CAL_FILE.stem], 'calibrationDir': str(CAL_FILE.parent)}}))
            out = Path(folder) / 'commissioning.json'
            profile = C.write(pair, 'robot-1', 'Owner (test)', out)
            self.assertEqual((profile['followerSerial'], profile['calibrationSha256'], out.stat().st_mode & 0o777), ('SERIAL1', CAL_SHA, 0o600))
            with self.assertRaises(FileExistsError): C.write(pair, 'robot-1', 'Owner (test)', out)


if __name__ == '__main__':
    unittest.main()
