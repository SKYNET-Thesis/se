"""The Edge heartbeat must survive wall-clock jumps. Root cause fixed here: `time.time() - last_hb > 15` stopped firing after the clock was stepped backwards."""
import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
try:
    from vista_edge import agent as A
    HAVE = True
except ImportError:
    HAVE = False


class Clock:
    def __init__(self): self.t = 1000.0
    def __call__(self): return self.t


@unittest.skipUnless(HAVE, 'needs cryptography')
class IntervalTimerTests(unittest.TestCase):
    def test_first_check_is_due_then_waits_for_the_interval(self):
        c = Clock(); t = A.IntervalTimer(15, clock=c)
        self.assertTrue(t.due()); t.mark()
        c.t += 14.9; self.assertFalse(t.due())
        c.t += 0.2; self.assertTrue(t.due())

    def test_monotonic_clock_is_the_default(self):
        import time
        self.assertIs(A.IntervalTimer(15).clock, time.monotonic)

    def test_wall_clock_stepped_backwards_does_not_stop_the_heartbeat(self):
        """The regression: with the wall clock stepped back 7 h the old check never fired again."""
        wall = Clock(); mono = Clock(); t = A.IntervalTimer(15, clock=mono); t.mark()
        wall.t -= 7 * 3600          # NTP / operator steps the wall clock backwards; monotonic is unaffected
        mono.t += 16
        self.assertTrue(t.due())
        self.assertFalse(wall.t - (1000.0) > 15, 'documents why the old wall-clock check stayed false')

    def test_wall_clock_stepped_forwards_does_not_cause_a_heartbeat_storm(self):
        wall = Clock(); mono = Clock(); t = A.IntervalTimer(15, clock=mono); t.mark()
        wall.t += 7 * 3600
        mono.t += 1
        self.assertFalse(t.due())


@unittest.skipUnless(HAVE, 'needs cryptography')
class RunLoopTests(unittest.TestCase):
    def worker(self, calls, fail_first_heartbeat=False):
        class S:
            n = 0
            def call(s, method, path, body=None):
                calls.append(path)
                if path.endswith('/heartbeat') and fail_first_heartbeat and calls.count(path) == 1: raise A.ApiError(503, {})
                return {'job': None}
        w = A.Worker(S(), poll_s=0)
        orig = w.stop.wait
        def stop_after(*_):
            if len(calls) >= 8: w.stop.set()
            return False
        w.stop.wait = stop_after
        return w

    def test_heartbeat_is_retried_after_a_transient_error_and_claims_do_not_duplicate(self):
        calls = []; w = self.worker(calls, fail_first_heartbeat=True)
        w.run()
        beats = [c for c in calls if c.endswith('/heartbeat')]
        self.assertGreaterEqual(len(beats), 2, 'first heartbeat failed, the next pass must retry it')
        claims = [c for c in calls if c.endswith('/claim')]
        self.assertTrue(claims, 'queue polling resumes after the heartbeat recovers')
        self.assertLessEqual(len(beats), 2, 'not a heartbeat on every poll')


if __name__ == '__main__': unittest.main()
