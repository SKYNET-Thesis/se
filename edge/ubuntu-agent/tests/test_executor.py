import sys, threading, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vista_edge import executor as X
from vista_edge.plan import SCHEMA, SCHEMA_VERSION, JOINT_LIMITS_DEG

PLAN = {'schema': SCHEMA, 'schemaVersion': SCHEMA_VERSION, 'steps': [
    {'op': 'home'}, {'op': 'move_joint', 'joint': 'shoulder_pan', 'degrees': 30, 'duration_s': 2},
    {'op': 'gripper', 'percent': 100, 'duration_s': 1}, {'op': 'wait', 'seconds': 0.5}, {'op': 'home'}]}


class Clock:
    t = 0.0
    def __call__(self): return self.t
    def sleep(self, s): self.t += s


class Fake:
    is_fake = True
    def __init__(self, pose=0.0, blocked=()):
        self.pose = {f'{j}.pos': pose for j in JOINT_LIMITS_DEG}; self.pose['gripper.pos'] = 0.0
        self.blocked, self.sent = set(blocked), []
    def get_observation(self): return dict(self.pose)
    def send_action(self, a):
        self.sent.append(dict(a)); self.pose.update({k: v for k, v in a.items() if k.removesuffix('.pos') not in self.blocked})


def run(driver=None, plan=PLAN, approval=None, stop=None, **kw):
    clock, driver, stop = Clock(), driver or Fake(), stop or threading.Event()
    approval = approval or X.Approval('r1', X.plan_sha256(PLAN), 'operator', start_before=60, clock=clock)
    kw.setdefault('sleep', clock.sleep)
    return X.execute_plan(plan, request_id='r1', approval=approval, driver=driver, stop=stop, clock=clock, **kw), driver, clock, approval, stop


class ExecutorTests(unittest.TestCase):
    def test_approved_plan_completes_within_limits(self):
        result, driver, clock, approval, _ = run()
        self.assertEqual((result['state'], result['stepsDone'], result['physical'], result['engine']), ('COMPLETED', 5, False, 'fake-follower'))
        self.assertEqual(max(a['shoulder_pan.pos'] for a in driver.sent), 30)
        self.assertAlmostEqual(driver.pose['shoulder_pan.pos'], 0)
        for a, b in zip(driver.sent, driver.sent[1:]): self.assertLessEqual(abs(b['shoulder_pan.pos'] - a['shoulder_pan.pos']) / X.DT, 60)

    def test_no_command_without_a_valid_single_use_approval_for_exactly_this_plan(self):
        other = {**PLAN, 'steps': PLAN['steps'][:2]}
        for approval, plan in ((X.Approval('r1', X.plan_sha256(other), 'op', 60, Clock()), PLAN), (X.Approval('r2', X.plan_sha256(PLAN), 'op', 60, Clock()), PLAN),
                               (X.Approval('r1', X.plan_sha256(PLAN), 'op', -1, Clock()), PLAN)):
            result, driver, *_ = run(approval=approval, plan=plan)
            self.assertEqual((result['code'], driver.sent), ('NOT_APPROVED', []))
        _, _, _, approval, _ = run()
        again, driver, *_ = run(approval=approval)
        self.assertEqual((again['code'], driver.sent), ('NOT_APPROVED', []))

    def test_the_approval_window_limits_only_the_start_not_the_run(self):
        clock = Clock()
        approval = X.Approval('r1', X.plan_sha256(PLAN), 'op', start_before=1, clock=clock)
        result = X.execute_plan(PLAN, request_id='r1', approval=approval, driver=Fake(), stop=threading.Event(), clock=clock, sleep=clock.sleep)
        self.assertEqual(result['state'], 'COMPLETED'); self.assertGreater(clock.t, 5)

    def test_stop_and_revocation_end_the_run_with_no_further_command(self):
        for how in ('stop', 'revoke'):
            clock, driver, stop = Clock(), Fake(), threading.Event()
            approval = X.Approval('r1', X.plan_sha256(PLAN), 'op', 60, clock)
            def sleep(s):
                clock.sleep(s)
                if len(driver.sent) == 70: stop.set() if how == 'stop' else approval.revoke()
            result = X.execute_plan(PLAN, request_id='r1', approval=approval, driver=driver, stop=stop, clock=clock, sleep=sleep)
            self.assertEqual((result['state'], len(driver.sent)), ('STOPPED', 70), how)

    def test_blocked_joint_stops_the_run(self):
        result, driver, *_ = run(driver=Fake(blocked={'shoulder_pan'}))
        self.assertEqual((result['state'], result['code']), ('FAILED', 'TOO_FAST'))
        self.assertLessEqual(max(a['shoulder_pan.pos'] for a in driver.sent), 3.0)

    def test_timeout(self):
        result, driver, *_ = run(timeout_s=1.0)
        self.assertEqual(result['state'], 'TIMED_OUT'); self.assertLessEqual(len(driver.sent), 21)

    def test_refused_before_any_command(self):
        class Real(Fake): is_fake = False
        for driver, plan, code in ((Real(), PLAN, 'PHYSICAL_DRIVER_NOT_COMMISSIONED'), (Fake(pose=20.0), PLAN, 'START_POSE_NOT_HOME'),
                                   (Fake(), {**PLAN, 'steps': [{'op': 'move_joint', 'joint': 'elbow_flex', 'degrees': 500, 'duration_s': 2}]}, 'OUT_OF_RANGE'),
                                   (Fake(), {**PLAN, 'steps': [{'op': 'exec', 'code': 'import os'}]}, 'UNSUPPORTED_ACTION')):
            result, driver, *_ = run(driver=driver, plan=plan)
            self.assertEqual((result['code'], driver.sent), (code, []))

    def test_driver_fault_is_reported(self):
        class Broken(Fake):
            def send_action(self, a): raise ConnectionError('bus')
        result, *_ = run(driver=Broken())
        self.assertEqual(result['code'], 'DRIVER_ERROR:ConnectionError')


if __name__ == '__main__':
    unittest.main()
