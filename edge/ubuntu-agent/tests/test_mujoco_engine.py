import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
try:
    import mujoco  # noqa: F401
    from vista_edge.mujoco_engine import Engine, SimError
    HAVE = True
except ImportError:
    HAVE = False
S = {'schema': 'vista.so101-plan', 'schemaVersion': '1.0'}
def plan(*steps): return {**S, 'steps': list(steps)}
mv = lambda j, d, t=2: {'op': 'move_joint', 'joint': j, 'degrees': d, 'duration_s': t}

@unittest.skipUnless(HAVE, 'mujoco not installed (run with the edge venv: pip install mujoco)')
class MujocoEngineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls): cls.e = Engine()
    def test_real_model_six_joints_and_pinned_identity(self):
        self.assertEqual(self.e.model.njnt, 6); self.assertEqual(len(self.e.model_sha256), 64)
        self.assertEqual(Engine().model_sha256, self.e.model_sha256)
    def test_real_physics_run_reaches_targets_with_timestamps_and_digest(self):
        r = self.e.simulate(plan({'op': 'home'}, mv('shoulder_pan', 45), mv('elbow_flex', 40), {'op': 'gripper', 'percent': 100, 'duration_s': 1}, {'op': 'wait', 'seconds': 0.5}))
        self.assertTrue(r['ok']); self.assertEqual(r['engine'], 'mujoco'); self.assertGreater(r['mjSteps'], 3000)
        self.assertAlmostEqual(r['finalPose']['shoulder_pan'], 45, delta=3); self.assertAlmostEqual(r['finalPose']['elbow_flex'], 40, delta=3)
        self.assertGreater(r['finalGripperDeg'], 90); self.assertEqual(r['collisions'], [])
        ts = [s['t'] for s in r['trajectory']]; self.assertEqual(ts, sorted(ts)); self.assertGreater(len(ts), 10)
        self.assertAlmostEqual(r['simTime'], r['mjSteps'] * r['timestep'], places=6)
        self.assertEqual(len(r['stepReports']), 4)  # the wait step has no target to track; self.assertEqual(len(r['stateDigest']), 64)
    def test_deterministic_replay(self):
        p = plan(mv('shoulder_lift', 30), mv('wrist_flex', -30))
        self.assertEqual(self.e.simulate(p)['stateDigest'], Engine().simulate(p)['stateDigest'])
    def test_different_plans_have_different_digests(self):
        self.assertNotEqual(self.e.simulate(plan(mv('elbow_flex', 30)))['stateDigest'], self.e.simulate(plan(mv('elbow_flex', 31)))['stateDigest'])
    def test_self_collision_is_detected_and_explicit(self):  # pose found by search on the real model; plan-legal but physically colliding
        p = plan(mv('shoulder_pan', 60, 3), mv('shoulder_lift', 90, 3), mv('elbow_flex', 60, 3))
        with self.assertRaises(SimError) as c: self.e.simulate(p)
        self.assertEqual(c.exception.code, 'COLLISION'); self.assertIn('self-collision', str(c.exception))
    def test_playback_contract_ends_at_the_final_pose_and_covers_failures(self):
        r = self.e.simulate(plan(mv('shoulder_pan', 20, 1)))
        self.assertEqual((r['trajectorySchema'], r['jointOrder'][0], r['jointOrder'][-1]), ('vista.so101.trajectory.v1', 'shoulder_pan', 'gripper'))
        self.assertAlmostEqual(r['trajectory'][-1]['t'], r['duration_s'], places=2)
        self.assertAlmostEqual(r['trajectory'][-1]['jointsDeg'][0], r['finalPose']['shoulder_pan'], places=2)
        with self.assertRaises(SimError) as c: self.e.simulate(plan(mv('shoulder_pan', 60, 3), mv('shoulder_lift', 90, 3), mv('elbow_flex', 60, 3)))
        failed = c.exception.as_dict()
        self.assertGreater(len(failed['trajectory']), 5); self.assertEqual(failed['jointOrder'], r['jointOrder'])
    def test_wall_clock_timeout(self):
        with self.assertRaises(SimError) as c: self.e.simulate(plan(mv('elbow_flex', 30), mv('elbow_flex', 0)), max_wall_s=0.001)
        self.assertEqual(c.exception.code, 'SIM_TIMEOUT')
    def test_engine_never_runs_an_invalid_plan(self):
        from vista_edge.plan import PlanError
        for bad in (plan(mv('elbow_flex', 500)), plan(mv('nose', 5)), plan(mv('elbow_flex', float('nan')))):
            with self.assertRaises(PlanError): self.e.simulate(bad)
    def test_missing_model_is_an_explicit_error_not_a_fallback(self):
        with self.assertRaises(SimError) as c: Engine('/nonexistent/so101')
        self.assertEqual(c.exception.code, 'MODEL_MISSING')
    def test_payload_stays_small_enough_for_the_api(self):
        import json
        r = self.e.simulate(plan(*[mv('elbow_flex', 40 if i % 2 == 0 else 0, 5) for i in range(20)]))
        self.assertLess(len(json.dumps(r)), 90_000)

class TransitPath(unittest.TestCase):
    """The follower's measured resting pose folds the arm on itself; moving from there to the plan's start must be collision free."""
    REST = {'shoulder_pan.pos': -9.5, 'shoulder_lift.pos': -101.2, 'elbow_flex.pos': 96.2, 'wrist_flex.pos': 80.0, 'wrist_roll.pos': 85.5, 'gripper.pos': 1.1}

    @classmethod
    def setUpClass(cls):
        from vista_edge.mujoco_engine import Engine, SimError
        from vista_edge import executor as X
        cls.engine, cls.error, cls.home = Engine(), SimError, X.HOME_POSE

    def test_rest_to_start_and_back_to_zero_from_a_program_pose(self):
        self.engine.check_path(self.REST, self.home)
        self.engine.check_path({**self.home, 'shoulder_lift.pos': 20.0, 'elbow_flex.pos': -20.0}, self.home)

    def test_a_path_into_the_arm_itself_is_refused(self):
        folded = {**self.home, 'shoulder_lift.pos': -90.0, 'elbow_flex.pos': 90.0, 'wrist_flex.pos': 80.0, 'wrist_roll.pos': 85.5, 'shoulder_pan.pos': -9.5}
        with self.assertRaises(self.error) as caught:
            self.engine.check_path(self.home, folded)
        self.assertEqual(caught.exception.code, 'APPROACH_COLLISION')


if __name__ == '__main__': unittest.main()
