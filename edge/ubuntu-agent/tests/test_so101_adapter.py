"""SO101Driver on the REAL installed LeRobot SO101Follower with a fake Feetech bus: no serial port, no motor.
Run with a python that has lerobot 0.6.0 (the LeLab venv); skipped otherwise."""
import contextlib
import hashlib
import json
import tempfile
import threading
import time
import types
import unittest
from pathlib import Path
from unittest import mock

from vista_edge import executor as X
from vista_edge import so101_adapter as A
from vista_edge.guard import SafeFollower

try:
    from lerobot.robots.so_follower import so_follower as F
    HAVE_LEROBOT = True
except ImportError:
    HAVE_LEROBOT = False

JOINTS = ('shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll', 'gripper')


class FakeBus:
    instances = []
    calibrated = True
    fail_configure = False

    def __init__(self, port, motors, calibration=None):
        self.motors, self.log, self.is_connected = motors, [], False
        self.present = {n: 0.0 for n in JOINTS}
        self.goal = {n: -60.0 for n in JOINTS}   # a stale goal, as seen on the real arm
        FakeBus.instances.append(self)

    @property
    def is_calibrated(self): return FakeBus.calibrated
    def connect(self, *a, **k): self.is_connected = True
    def disconnect(self, disable_torque=True): self.log.append(('disconnect', disable_torque)); self.is_connected = False
    def configure_motors(self, *a, **k):
        if FakeBus.fail_configure: raise OSError('bus fault')
    def write(self, *a, **k): pass

    @contextlib.contextmanager
    def torque_disabled(self, *a):
        self.log.append(('torque_off',))
        try: yield
        finally: self.log.append(('torque_on', dict(self.goal)))

    def sync_read(self, name, *a, **k): return dict(self.present)
    def sync_write(self, name, values, *a, **k):
        self.log.append(('goal', dict(values))); self.goal.update(values); self.present.update(values)


@unittest.skipUnless(HAVE_LEROBOT, 'run with the LeLab venv python (lerobot 0.6.0)')
class SO101Adapter(unittest.TestCase):
    def setUp(self):
        FakeBus.instances, FakeBus.calibrated, FakeBus.fail_configure = [], True, False
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.cal = Path(self.tmp.name) / 'follower.json'
        self.cal.write_text(json.dumps({n: {'id': i + 1, 'drive_mode': 0, 'homing_offset': 0, 'range_min': 0, 'range_max': 4095} for i, n in enumerate(JOINTS)}))
        self.sha = hashlib.sha256(self.cal.read_bytes()).hexdigest()
        patch = mock.patch.object(F, 'FeetechMotorsBus', FakeBus); patch.start(); self.addCleanup(patch.stop)

    def driver(self, sha=None):
        return A.SO101Driver('FAKE-FOLLOWER', self.cal, sha or self.sha, Path(self.tmp.name) / 'motor.lock')

    def refused(self, driver, code):
        with self.assertRaises(A.AdapterRefused) as caught: driver.connect()
        self.assertEqual(caught.exception.code, code)

    def test_goal_is_synchronised_before_torque_and_torque_is_off_after_disconnect(self):
        with self.driver() as d:
            bus = FakeBus.instances[0]
            torque_on = next(e for e in bus.log if e[0] == 'torque_on')
            self.assertEqual(torque_on[1], bus.present)
            self.assertLess(bus.log.index(('goal', bus.present)), bus.log.index(torque_on))
            self.assertEqual(set(d.get_observation()), {f'{n}.pos' for n in JOINTS})
        self.assertEqual(bus.log[-1], ('disconnect', True))
        d.disconnect()                                        # twice is harmless

    def test_wrong_calibration_never_opens_the_bus(self):
        self.refused(self.driver(sha='0' * 64), 'CALIBRATION_CHANGED')
        self.assertEqual(FakeBus.instances, [])

    def test_uncalibrated_motors_and_bus_faults_release_everything(self):
        FakeBus.calibrated = False
        self.refused(self.driver(), 'NOT_CALIBRATED')
        self.assertFalse(FakeBus.instances[-1].is_connected)
        FakeBus.calibrated, FakeBus.fail_configure = True, True
        with self.assertRaises(OSError): self.driver().connect()
        self.assertFalse(FakeBus.instances[-1].is_connected)
        FakeBus.fail_configure = False
        with self.driver(): pass                              # the lock was released

    def test_only_one_owner(self):
        with self.driver():
            self.refused(self.driver(), 'MOTOR_BUSY')
        with self.driver(): pass

    def test_a_guarded_move_reaches_the_bus_but_the_executor_still_refuses_hardware(self):
        with self.driver() as d:
            action = {**{f'{n}.pos': 0.0 for n in JOINTS}, 'shoulder_pan.pos': 1.0}
            SafeFollower(d, lambda: True).send_action(action, dt=0.05)
            self.assertEqual(FakeBus.instances[0].goal['shoulder_pan'], 1.0)
            writes = len(FakeBus.instances[0].log)
            result = X.execute_plan({'schema': 'vista.so101-plan', 'schemaVersion': '1.0', 'steps': [{'op': 'home'}]},
                                    request_id='r', approval=None, driver=d, stop=threading.Event())
            self.assertEqual((result['state'], result['code']), ('FAILED', 'PHYSICAL_DRIVER_NOT_COMMISSIONED'))
            self.assertEqual(len(FakeBus.instances[0].log), writes)


    def profile(self):
        return {'jointLimitsDeg': {n: [-30, 30] for n in JOINTS if n != 'gripper'}, 'calibrationSpanDeg': {n: [-120, 120] for n in JOINTS if n != 'gripper'},
                'maxSpeedDegS': 30.0, 'approachSpeedDegS': 30.0, 'maxTrackingErrorDeg': 8.0}

    def execute(self, driver):
        plan = {'schema': 'vista.so101-plan', 'schemaVersion': '1.0', 'steps': [{'op': 'move_joint', 'joint': 'shoulder_pan', 'degrees': 10, 'duration_s': 1}, {'op': 'home'}]}
        approval = X.Approval('r', X.plan_sha256(plan), 'operator', start_before=time.monotonic() + 60)
        return X.execute_plan(plan, request_id='r', approval=approval, driver=driver, stop=threading.Event(), sleep=lambda _: None, commissioning=self.profile(), path_check=lambda start, goal: None)

    def test_a_commissioned_plan_runs_end_to_end_on_the_fake_bus_and_ends_with_torque_off(self):
        result = self.execute(self.driver())
        self.assertEqual((result['state'], result['engine']), ('COMPLETED', 'so101-follower'))
        bus = FakeBus.instances[0]
        self.assertEqual(max(e[1]['shoulder_pan'] for e in bus.log if e[0] == 'goal'), 10)
        self.assertEqual(bus.log[-1], ('disconnect', True))

    def test_preflight_only_reads_and_leaves_torque_off(self):
        driver = self.driver()
        self.assertEqual(set(driver.read_pose()), set(JOINTS))
        self.assertEqual(FakeBus.instances[0].log, [('disconnect', True)])   # no goal write, no torque on
        with self.driver(): pass                                             # the lock was released

    def bent(self, **pose):
        original = FakeBus.__init__

        def init(bus, *a, **k):
            original(bus, *a, **k); bus.present.update(pose)

        return mock.patch.object(FakeBus, '__init__', init)

    def test_a_bent_arm_is_moved_from_its_own_pose_and_returned_there(self):
        with self.bent(elbow_flex=97.0, shoulder_lift=-101.0):
            result = self.execute(self.driver())
        self.assertEqual(result['state'], 'COMPLETED', result)
        bus = FakeBus.instances[0]
        goals = [e[1] for e in bus.log if e[0] == 'goal']
        torque_on = next(e for e in bus.log if e[0] == 'torque_on')
        self.assertEqual((torque_on[1]['elbow_flex'], torque_on[1]['shoulder_lift']), (97.0, -101.0))   # goal = real pose when torque comes on
        self.assertLessEqual(max(abs(b['elbow_flex'] - a['elbow_flex']) for a, b in zip(goals, goals[1:])), 30 * X.DT + 1e-6)
        self.assertAlmostEqual(goals[-1]['elbow_flex'], 97.0, places=3)
        self.assertEqual(bus.log[-1], ('disconnect', True))

    def test_a_pose_outside_the_calibration_never_enables_torque(self):
        with self.bent(elbow_flex=150.0):
            result = self.execute(self.driver())
        self.assertEqual((result['state'], result['code']), ('FAILED', 'OUTSIDE_COMMISSIONED_LIMITS'))
        self.assertFalse([e for e in FakeBus.instances[0].log if e[0] in ('torque_on', 'goal')])

    def test_a_port_held_by_another_process_is_refused(self):
        proc = Path(self.tmp.name) / 'proc'; (proc / '999999' / 'fd').mkdir(parents=True)
        port = Path(self.tmp.name) / 'ttyFAKE'; port.write_text('')
        (proc / '999999' / 'fd' / '3').symlink_to(port)
        with self.assertRaises(A.AdapterRefused) as caught: A.assert_port_free(str(port), proc=str(proc))
        self.assertEqual(caught.exception.code, 'MOTOR_BUSY')

if __name__ == '__main__':
    unittest.main()
