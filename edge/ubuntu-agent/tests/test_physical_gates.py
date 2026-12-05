"""The gates in front of a real arm, with a stand-in driver (no lerobot, no serial). The LeRobot driver itself: test_so101_adapter.py."""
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
PROFILE = {'schema': C.SCHEMA, 'robotId': 'robot-1', 'followerSerial': 'SERIAL1', 'calibrationFile': '/nonexistent.json', 'calibrationSha256': '0' * 64,
           'verifiedBy': 'test', 'verifiedAt': 'never', 'mechanicalSupport': 'stand', 'ownerApprovedBy': 'nobody (test)', 'homeVerified': True, 'jointLimitsDeg': {j: [-30, 30] for j in P.JOINT_LIMITS_DEG},
           'maxSpeedDegS': 30.0, 'maxTrackingErrorDeg': 8.0}
SIM = lambda plan: {'engine': 'mujoco', 'ok': True}


class Arm:
    is_fake = False

    def __init__(self, stuck=False):
        self.pose = {f'{j}.pos': 0.0 for j in P.JOINT_LIMITS_DEG} | {'gripper.pos': 0.0}
        self.stuck, self.events, self.commands = stuck, [], 0

    def connect(self, start_pose_tolerance_deg=None): self.events.append(('connect', start_pose_tolerance_deg))
    def disconnect(self): self.events.append(('disconnect',))
    def get_observation(self): return dict(self.pose)
    def send_action(self, action):
        self.commands += 1
        if not self.stuck: self.pose.update(action)
        return action


def execute(arm, profile=PROFILE, plan=PLAN, stop=None, approval=None):
    approval = approval or X.Approval(EID, X.plan_sha256(plan), 'operator', start_before=time.monotonic() + 60)
    return X.execute_plan(plan, request_id=EID, approval=approval, driver=arm, stop=stop or threading.Event(), sleep=lambda _: None, commissioning=profile)


class Executor(unittest.TestCase):
    def test_commissioned_run_connects_after_approval_and_always_disconnects(self):
        arm = Arm(); result = execute(arm)
        self.assertEqual((result['state'], result['engine'], result['physical']), ('COMPLETED', 'so101-follower', True))
        self.assertEqual(arm.events, [('connect', X.START_TOLERANCE_DEG), ('disconnect',)])

    def test_no_connection_without_commissioning_approval_or_with_stop_pressed(self):
        stop = threading.Event(); stop.set()
        wrong = X.Approval('other', X.plan_sha256(PLAN), 'operator', start_before=time.monotonic() + 60)
        for kwargs, code in (({'profile': None}, 'PHYSICAL_DRIVER_NOT_COMMISSIONED'), ({'approval': wrong}, 'NOT_APPROVED'), ({'stop': stop}, 'STOP_REQUESTED')):
            arm = Arm(); self.assertEqual(execute(arm, **kwargs)['code'], code); self.assertEqual(arm.events, [])

    def test_a_joint_that_does_not_follow_ends_the_run_with_torque_off(self):
        arm = Arm(stuck=True); result = execute(arm)
        self.assertEqual((result['state'], result['code']), ('FAILED', 'TRACKING_ERROR'))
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


class EdgeClient(unittest.TestCase):
    def run_one(self, *, physical=True, profile=PROFILE, answer=f'ROBOT {EID[:8]}', robot='robot-1', simulate=SIM):
        arm, calls, reports = Arm(), [], []

        def call(method, path, body=None):
            calls.append(path.rsplit('/', 1)[-1])
            if method == 'GET': return {'executions': [{'id': EID, 'robotId': robot, 'physical': physical, 'plan': PLAN, 'planSha256': R.wire_sha256(PLAN)}]}
            if path.endswith('/claim'): return {'plan': PLAN}
            if path.endswith('/heartbeat'): return {'stop': False}
            reports.append(body); return {}

        report = R.run_one(call, ask=lambda _: answer, say=lambda *_: None, sleep=lambda _: None, poll_s=0.002, simulate=simulate, commissioning=profile, physical_driver=lambda _: arm)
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
    def test_reports_which_joints_are_away_from_home(self):
        class Reader:
            def __init__(self, pose): self.pose = pose
            def read_pose(self): return self.pose
        self.assertTrue(R.preflight(Reader({'shoulder_pan': 1.0, 'gripper': 0.5}))['ok'])
        report = R.preflight(Reader({'shoulder_lift': -102.0, 'elbow_flex': 97.0, 'gripper': 0.0, 'wrist_roll': float('nan')}))
        self.assertFalse(report['ok'])
        self.assertEqual(set(report['away']), {'shoulder_lift', 'elbow_flex', 'wrist_roll'})


class CommissioningFile(unittest.TestCase):
    def load(self, data, mode=0o600):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'c.json'; path.write_text(json.dumps(data)); os.chmod(path, mode)
            return C.load(path)

    def test_strict_loading(self):
        self.assertEqual(self.load(PROFILE)['maxSpeedDegS'], 30.0)
        for bad in ({**PROFILE, 'homeVerified': False}, {**PROFILE, 'maxSpeedDegS': 500}, {**PROFILE, 'maxTrackingErrorDeg': float('nan')},
                    {**PROFILE, 'jointLimitsDeg': {j: [-180, 180] for j in P.JOINT_LIMITS_DEG}}, {k: v for k, v in PROFILE.items() if k != 'calibrationSha256'},
                    {k: v for k, v in PROFILE.items() if k != 'mechanicalSupport'}, {k: v for k, v in PROFILE.items() if k != 'ownerApprovedBy'}):
            with self.assertRaises(C.CommissioningError): self.load(bad)
        with self.assertRaises(C.CommissioningError): self.load(PROFILE, mode=0o666)
        with self.assertRaises(FileNotFoundError): C.load('/nonexistent/commissioning.json')


if __name__ == '__main__':
    unittest.main()
