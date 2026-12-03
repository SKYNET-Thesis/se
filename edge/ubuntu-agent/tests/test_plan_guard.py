import math, sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vista_edge.plan import PlanError, validate_plan, validate_step, SCHEMA, SCHEMA_VERSION
from vista_edge.guard import ActionRefused, SafeFollower, check_action

def plan(*steps): return {'schema': SCHEMA, 'schemaVersion': SCHEMA_VERSION, 'steps': list(steps)}
mv = lambda j='elbow_flex', d=10, t=2: {'op': 'move_joint', 'joint': j, 'degrees': d, 'duration_s': t}

class PlanTests(unittest.TestCase):
    def code(self, p):
        with self.assertRaises(PlanError) as c: validate_plan(p)
        return c.exception.code
    def test_valid(self):
        out = validate_plan(plan({'op': 'home'}, mv(), {'op': 'gripper', 'percent': 100, 'duration_s': 1}, {'op': 'wait', 'seconds': 1}))
        self.assertEqual(len(out['steps']), 4)
    def test_rejects_nan_inf_500_unknown_and_types(self):
        self.assertEqual(self.code(plan(mv(d=float('nan')))), 'NOT_FINITE')
        self.assertEqual(self.code(plan(mv(d=float('inf')))), 'NOT_FINITE')
        self.assertEqual(self.code(plan(mv(d=-math.inf))), 'NOT_FINITE')
        self.assertEqual(self.code(plan(mv(d=500))), 'OUT_OF_RANGE')
        self.assertEqual(self.code(plan(mv(j='shoulder_pitch'))), 'UNKNOWN_JOINT')
        self.assertEqual(self.code(plan(mv(d='10'))), 'NOT_A_NUMBER')
        self.assertEqual(self.code(plan(mv(d=True))), 'NOT_A_NUMBER')
        self.assertEqual(self.code(plan({'op': 'gripper', 'percent': 101, 'duration_s': 1})), 'OUT_OF_RANGE')
        self.assertEqual(self.code(plan({'op': 'teleport'})), 'UNSUPPORTED_ACTION')
        self.assertEqual(self.code(plan({'op': 'home', 'extra': 1})), 'UNKNOWN_FIELD')
    def test_timing_and_limits(self):
        self.assertEqual(self.code(plan(mv(t=0.1))), 'INVALID_TIMING')
        self.assertEqual(self.code(plan(mv(t=float('nan')))), 'NOT_FINITE')
        self.assertEqual(self.code(plan({'op': 'wait', 'seconds': 0})), 'INVALID_TIMING')
        self.assertEqual(self.code(plan({'op': 'wait', 'seconds': 31})), 'INVALID_TIMING')
        self.assertEqual(self.code(plan(mv(d=80, t=0.5))), 'TOO_FAST')
        self.assertEqual(self.code(plan(*[{'op': 'home'}] * 201)), 'TOO_MANY_STEPS')
        self.assertEqual(self.code(plan(*[{'op': 'wait', 'seconds': 30}] * 5)), 'TOO_LONG')
        self.assertEqual(self.code(plan()), 'EMPTY_PLAN')
    def test_schema_version_is_required(self):
        self.assertEqual(self.code({'schema': 'vista.robot-program', 'schemaVersion': '1.0', 'steps': []}), 'UNSUPPORTED_SCHEMA')
        self.assertEqual(self.code({'schema': SCHEMA, 'schemaVersion': '2.0', 'steps': [{'op': 'home'}]}), 'UNSUPPORTED_SCHEMA')

class FakeLeRobot:
    """Reproduces the LeRobot 0.6.2 behaviour reported by Claude 02: send_action forwards whatever it gets (500°) and has no NaN-safe relative cap."""
    def __init__(self): self.sent, self.obs = [], {f'{j}.pos': 0.0 for j in ('shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll')}; self.obs['gripper.pos'] = 0.0
    def get_observation(self): return dict(self.obs)
    def send_action(self, a): self.sent.append(dict(a)); return a
def good(**kw):
    a = {f'{j}.pos': 0.0 for j in ('shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll')}; a['gripper.pos'] = 50.0; a.update(kw); return a

class GuardTests(unittest.TestCase):
    def test_unguarded_fake_driver_would_forward_500_and_nan(self):  # documents the finding
        d = FakeLeRobot(); d.send_action(good(**{'elbow_flex.pos': 500})); d.send_action(good(**{'elbow_flex.pos': float('nan')}))
        self.assertEqual(len(d.sent), 2)
    def follower(self, ok=True):
        d = FakeLeRobot(); return d, SafeFollower(d, lambda: ok)
    def test_500_nan_inf_never_reach_driver(self):
        d, f = self.follower()
        for v, code in ((500, 'OUT_OF_RANGE'), (float('nan'), 'NOT_FINITE'), (float('inf'), 'NOT_FINITE'), (-500, 'OUT_OF_RANGE'), ('5', 'NOT_A_NUMBER'), (None, 'NOT_A_NUMBER')):
            with self.assertRaises(ActionRefused) as c: f.send_action(good(**{'elbow_flex.pos': v}), dt=1.0)
            self.assertEqual(c.exception.code, code)
        self.assertEqual(d.sent, [])
    def test_relative_cap_is_nan_safe_and_not_clamped(self):
        d, f = self.follower()
        with self.assertRaises(ActionRefused) as c: f.send_action(good(**{'elbow_flex.pos': 80}), dt=0.5)
        self.assertEqual(c.exception.code, 'TOO_FAST')
        for dt in (0, -1, float('nan'), float('inf'), None, True):
            with self.assertRaises(ActionRefused): f.send_action(good(), dt=dt)
        self.assertEqual(d.sent, [])
        f.send_action(good(**{'elbow_flex.pos': 30}), dt=1.0)
        self.assertEqual(d.sent[-1]['elbow_flex.pos'], 30)  # forwarded unchanged
    def test_unknown_or_missing_keys_and_bad_state(self):
        d, f = self.follower()
        a = good(); a.pop('wrist_roll.pos')
        with self.assertRaises(ActionRefused): f.send_action(a, dt=1)
        with self.assertRaises(ActionRefused): f.send_action(dict(good(), **{'x.pos': 1}), dt=1)
        d.obs['elbow_flex.pos'] = float('nan')
        with self.assertRaises(ActionRefused) as c: f.send_action(good(), dt=1)
        self.assertEqual(c.exception.code, 'BAD_STATE'); self.assertEqual(d.sent, [])
    def test_authorization_checked_on_every_action(self):
        d, f = self.follower(ok=False)
        with self.assertRaises(ActionRefused) as c: f.send_action(good(), dt=1)
        self.assertEqual(c.exception.code, 'NOT_AUTHORIZED'); self.assertEqual(d.sent, [])
        state = {'ok': True}; f2 = SafeFollower(d, lambda: state['ok']); f2.send_action(good(), dt=1); state['ok'] = False
        with self.assertRaises(ActionRefused): f2.send_action(good(), dt=1)
        self.assertEqual(len(d.sent), 1)


class GoldenVectors(unittest.TestCase):
    """The same vectors are run by services/education-api (python-plan.spec.ts): the Edge and the API must agree on every case."""
    def test_vectors(self):
        import json
        for case in json.load(open(Path(__file__).with_name('plan_vectors.json'))):
            if case['error'] is None:
                validate_plan(case['plan'])
            else:
                with self.assertRaises(PlanError, msg=case['name']) as c: validate_plan(case['plan'])
                self.assertEqual(c.exception.code, case['error'], case['name'])

if __name__ == '__main__': unittest.main()
