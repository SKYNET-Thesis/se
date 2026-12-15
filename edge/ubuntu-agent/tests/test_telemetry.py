import sys, threading, time, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vista_edge import executor as X
from vista_edge.guard import TrackedFollower
from vista_edge.plan import SCHEMA, SCHEMA_VERSION, JOINT_LIMITS_DEG
from vista_edge.robot_execution import FakeFollower
from vista_edge.telemetry import TelemetryEmitter

PLAN = {'schema': SCHEMA, 'schemaVersion': SCHEMA_VERSION, 'steps': [{'op': 'move_joint', 'joint': 'shoulder_pan', 'degrees': 10, 'duration_s': 1}]}


def execute(on_sample=None, stop=None):
    approval = X.Approval('r', X.plan_sha256(PLAN), 'op', start_before=time.monotonic() + 60)
    return X.execute_plan(PLAN, request_id='r', approval=approval, driver=FakeFollower(), stop=stop or threading.Event(), sleep=lambda s: None, on_sample=on_sample)


class ExecutorSamples(unittest.TestCase):
    def test_every_command_yields_a_sample_labelled_with_its_source_and_step(self):
        seen = []
        result = execute(seen.append)
        self.assertEqual((result['state'], len(seen)), ('COMPLETED', result['commands']))
        self.assertEqual({(s['source'], s['phase'], s['step']) for s in seen}, {('fake-follower', 'program', 0)})
        self.assertAlmostEqual(seen[-1]['measured']['shoulder_pan.pos'], 10)

    def test_a_broken_consumer_changes_nothing(self):
        def broken(_): raise RuntimeError('display crashed')
        self.assertEqual(execute(broken), execute())

    def test_no_samples_after_stop(self):
        stop, seen = threading.Event(), []
        def once(sample): seen.append(sample); stop.set()
        self.assertEqual(execute(once, stop)['state'], 'STOPPED'); self.assertEqual(len(seen), 1)

    def test_the_real_arm_guard_exposes_its_own_reading_without_reading_again(self):
        class Counting(FakeFollower):
            reads = 0
            def get_observation(self): Counting.reads += 1; return super().get_observation()
        driver = Counting()
        zero = driver.pose.copy()
        follower = TrackedFollower(driver, lambda: True, {j: list(v) for j, v in JOINT_LIMITS_DEG.items()}, 60, 15, start=zero)
        follower.send_action({**zero, 'shoulder_pan.pos': 1.0}, dt=0.05)
        self.assertEqual(Counting.reads, 1)
        self.assertEqual((follower.measured['shoulder_pan.pos'], follower.expected['shoulder_pan.pos']), (0.0, 0.0))


class Emitter(unittest.TestCase):
    SAMPLE = {'t': 0.1, 'source': 'fake-follower', 'phase': 'program', 'step': 0, 'measured': {'elbow_flex.pos': 1.234, 'gripper.pos': float('nan')}, 'commanded': None}

    def test_offer_never_blocks_even_when_the_reader_is_stuck(self):
        release = threading.Event()
        emitter = TelemetryEmitter(lambda _: release.wait(5), hz=200)
        emitter.offer(self.SAMPLE); time.sleep(0.05)          # the writer thread is now stuck
        started = time.monotonic()
        for _ in range(1000): emitter.offer(self.SAMPLE)
        self.assertLess(time.monotonic() - started, 0.2)
        release.set(); emitter.close()

    def test_message_is_versioned_and_never_invents_a_reading(self):
        out = []
        emitter = TelemetryEmitter(out.append, hz=1)
        emitter.offer(self.SAMPLE); emitter.close()
        self.assertEqual(len(out), 1)
        self.assertEqual((out[0]['schema'], out[0]['measured'], out[0]['commanded']), ('vista.so101.telemetry.v1', {'elbow_flex': 1.23}, {}))

    def test_a_write_error_ends_telemetry_quietly(self):
        def broken(_): raise BrokenPipeError()
        emitter = TelemetryEmitter(broken, hz=100); emitter.offer(self.SAMPLE); emitter.close()


if __name__ == '__main__':
    unittest.main()
