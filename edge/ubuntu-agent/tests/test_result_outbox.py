"""PR-REL-1: the durable result outbox and its use by robot_execution.run_one. Unit level (fake API); the real-API proof is the integration run in the report."""
import json, os, stat, sys, tempfile, threading, time, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from vista_edge import result_outbox as O, robot_execution as R
from test_robot_execution import Server, EID, run

DEV, API = '2dada88f-0000-4000-8000-000000000001', 'http://127.0.0.1:3101'
REPORT = {'state': 'COMPLETED', 'code': None, 'stepsDone': 2, 'engine': 'fake-follower', 'physical': False}


class ApiError(Exception):
    def __init__(self, status): super().__init__(f'HTTP {status}'); self.status, self.body = status, {'secret': 'must-not-be-stored'}


def answer(state='COMPLETED', code=None, eid=EID): return {'id': eid, 'state': state, 'resultCode': code, 'stepsDone': 2, 'engine': 'fake-follower', 'physical': False, 'finishedAt': 'x'}


class Api:
    """result endpoint of a fake Education API; `mode` is a list consumed one per call, the last one repeats."""
    def __init__(self, *modes): self.modes, self.posts = list(modes), []
    def __call__(self, method, path, body=None):
        self.posts.append((path, dict(body)))
        mode = self.modes.pop(0) if len(self.modes) > 1 else self.modes[0]
        if isinstance(mode, Exception): raise mode
        return mode(body) if callable(mode) else mode


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.clock = [1000.0]
        self.box = self.make()
    def make(self, device=DEV, api=API, **kw): return O.Outbox(os.path.join(self.tmp.name, 'outbox'), device, api, now=lambda: self.clock[0], **kw)
    def status(self, eid=EID):
        with open(os.path.join(self.box.dir, f'{eid}.json')) as f: return json.load(f)['delivery']['status']
    def flush(self, api): return O.flush(api, self.box)


class Storage(Base):
    def test_file_is_private_atomic_and_holds_no_secret(self):
        self.box.save(EID, REPORT)
        p = os.path.join(self.box.dir, f'{EID}.json')
        self.assertEqual(stat.S_IMODE(os.stat(p).st_mode), 0o600); self.assertEqual(stat.S_IMODE(os.stat(self.box.dir).st_mode), 0o700)
        data = json.load(open(p)); self.assertEqual((data['executionId'], data['deviceId'], data['report']['state'], data['delivery']['status']), (EID, DEV, 'COMPLETED', 'PENDING'))
        self.assertEqual([n for n in os.listdir(self.box.dir) if n.startswith('.tmp')], [])
        text = open(p).read().lower()
        for word in ('token', 'privatekey', 'secret', 'plan'): self.assertNotIn(word, text)

    def test_first_result_stands_and_a_failed_one_never_becomes_completed(self):
        self.box.save(EID, {**REPORT, 'state': 'FAILED', 'code': 'TRACKING_ERROR'})
        again = self.box.save(EID, REPORT)
        self.assertEqual(again['report']['state'], 'FAILED')
        self.assertEqual(json.load(open(os.path.join(self.box.dir, f'{EID}.json')))['report']['state'], 'FAILED')

    def test_bad_ids_are_refused(self):
        for bad in ('../x', 'abc', '', EID + '/..'):
            with self.assertRaises(O.OutboxError): self.box.save(bad, REPORT)

    def test_partial_write_leaves_no_entry(self):
        real = os.fsync
        def boom(fd): raise OSError(28, 'No space left on device')
        O.os.fsync = boom
        try:
            with self.assertRaises(OSError): self.box.save(EID, REPORT)
        finally: O.os.fsync = real
        self.assertEqual([n for n in os.listdir(self.box.dir) if not n.startswith('.lock')], [])

    def test_disk_write_failure_is_reported_as_outbox_error(self):
        real = O.os.link
        def full(*_): raise OSError(28, 'No space left on device')
        O.os.link = full
        try:
            with self.assertRaises(O.OutboxError): self.box.save(EID, REPORT)
        finally: O.os.link = real
        self.assertEqual([n for n in os.listdir(self.box.dir) if n.startswith('.tmp') or n.endswith('.json')], [])

    def test_corrupt_files_are_set_aside_not_sent_not_deleted(self):
        os.makedirs(self.box.dir, mode=0o700)
        for name, raw in ((f'{EID}.json', b'{"trunc'), ('abcdef12-0000-4000-8000-000000000009.json', b'[]'), ('abcdef12-0000-4000-8000-00000000000a.json', b'x' * 9000)):
            open(os.path.join(self.box.dir, name), 'wb').write(raw)
        api = Api(answer()); self.assertEqual(self.flush(api), {}); self.assertEqual(api.posts, [])
        self.assertEqual(len([n for n in os.listdir(self.box.dir) if '.corrupt-' in n]), 3)
        self.box.save(EID, REPORT); self.assertEqual(self.status(), 'PENDING')       # the slot is usable again

    def test_foreign_device_or_environment_is_left_alone(self):
        self.box.save(EID, REPORT); api = Api(answer())
        for other in (self.make(device='ffffffff-0000-4000-8000-000000000002'), self.make(api='https://api.example.org')):
            self.assertEqual(O.flush(api, other), {})
        self.assertEqual(api.posts, []); self.assertEqual(self.status(), 'PENDING')

    def test_growth_is_bounded_but_pending_is_never_pruned(self):
        box = self.make(keep=3)
        for i in range(8):
            eid = f'abcdef12-0000-4000-8000-{i:012d}'; box.save(eid, REPORT)
            if i != 0: box.update(eid, status='DELIVERED')
        names = [n for n in os.listdir(box.dir) if n.endswith('.json')]
        self.assertEqual(len(names), 4); self.assertIn('abcdef12-0000-4000-8000-000000000000.json', names)

    def test_old_or_over_attempted_entries_are_abandoned_and_kept(self):
        self.box.save(EID, REPORT); self.clock[0] += O.MAX_AGE_S + 1
        api = Api(answer()); self.assertEqual(self.flush(api), {}); self.assertEqual(api.posts, []); self.assertEqual(self.status(), 'ABANDONED')

    def test_concurrent_writers_end_with_one_intact_entry(self):
        out = []
        def go(state): out.append(self.make().save(EID, {**REPORT, 'state': state})['report']['state'])
        ts = [threading.Thread(target=go, args=(s,)) for s in ('COMPLETED', 'FAILED', 'STOPPED', 'TIMED_OUT')]
        [t.start() for t in ts]; [t.join() for t in ts]
        self.assertEqual(len(set(out)), 1); self.assertEqual(self.status(), 'PENDING')

    def test_settled_entry_is_never_reopened(self):
        self.box.save(EID, REPORT); self.box.update(EID, status='DELIVERED'); self.box.update(EID, status='PENDING', attempts=0)
        self.assertEqual(self.status(), 'DELIVERED')


class Policy(Base):
    def setUp(self): super().setUp(); self.box.save(EID, REPORT)

    def test_classification(self):
        for s in (401, 408, 425, 429, 500, 502, 503): self.assertEqual(O.classify(ApiError(s)), 'retry', s)
        for s in (400, 403, 404, 409, 410, 422): self.assertEqual(O.classify(ApiError(s)), 'permanent', s)
        for e in (OSError('x'), TimeoutError(), ConnectionRefusedError()): self.assertEqual(O.classify(e), 'retry')
        self.assertNotIn('secret', O.describe(ApiError(500)))

    def test_online_completed_is_delivered_and_kept_as_audit(self):
        self.assertEqual(self.flush(Api(answer())), {EID: 'DELIVERED'}); self.assertEqual(self.status(), 'DELIVERED')

    def test_offline_then_recovery_resends_once_after_backoff(self):
        api = Api(OSError('down'), OSError('down'), answer())
        self.assertEqual(self.flush(api), {EID: 'PENDING'}); self.assertEqual(self.flush(api), {})      # backoff: not due yet
        self.clock[0] += 5; self.assertEqual(self.flush(api), {EID: 'PENDING'})
        self.clock[0] += 10; self.assertEqual(self.flush(api), {EID: 'DELIVERED'}); self.assertEqual(len(api.posts), 3)
        self.assertEqual(self.flush(api), {}); self.assertEqual(len(api.posts), 3)                       # nothing re-sent after delivery

    def test_offline_for_5s_20s_and_beyond_the_retry_window_keeps_the_result(self):
        for seconds in (5, 20, 3600):
            api = Api(OSError('down')); self.flush(api); self.clock[0] += seconds + 700
            self.assertEqual(self.status(), 'PENDING')
        api = Api(answer()); self.assertEqual(self.flush(api), {EID: 'DELIVERED'})

    def test_duplicate_post_is_idempotent(self):
        self.assertEqual(self.flush(Api(answer())), {EID: 'DELIVERED'})
        self.assertEqual(O.confirm(answer(), EID, REPORT), 'DELIVERED')                                  # a replay of the same answer proves the same thing

    def test_permanent_refusals_stop_for_good_and_keep_evidence(self):
        for status in (403, 404, 409, 400):
            self.setUp(); self.assertEqual(self.flush(Api(ApiError(status))), {EID: 'REJECTED'})
            self.assertEqual(self.status(), 'REJECTED'); d = json.load(open(os.path.join(self.box.dir, f'{EID}.json')))['delivery']
            self.assertEqual(d['lastError'], f'HTTP {status}'); self.assertEqual(O.flush(Api(answer()), self.box), {})

    def test_retryable_http_errors_stay_pending_with_backoff(self):
        for status in (401, 429, 500, 503):
            self.setUp(); self.assertEqual(self.flush(Api(ApiError(status))), {EID: 'PENDING'})
            d = json.load(open(os.path.join(self.box.dir, f'{EID}.json')))['delivery']; self.assertGreater(d['nextAttemptAt'], self.clock[0]); self.assertEqual(d['attempts'], 1)

    def test_network_timeout_is_retryable(self):
        self.assertEqual(self.flush(Api(TimeoutError('timed out'))), {EID: 'PENDING'})

    def test_unclear_answers_are_never_treated_as_delivered(self):
        for odd in ({}, None, 'ok', {'id': EID}, {'id': 'other', 'state': 'COMPLETED'}, {'id': EID, 'state': 'RUNNING'}, {'id': EID, 'state': 'APPROVED'}):
            self.setUp(); self.assertEqual(self.flush(Api(odd)), {EID: 'PENDING'}, odd); self.assertEqual(self.status(), 'PENDING')

    def test_server_state_stopped_or_device_lost_supersedes_and_is_not_overwritten(self):
        for state, code in (('STOPPED', 'INSTRUCTOR_STOP'), ('FAILED', 'DEVICE_LOST'), ('TIMED_OUT', None)):
            self.setUp(); api = Api(answer(state, code)); self.assertEqual(self.flush(api), {EID: 'SUPERSEDED'})
            d = json.load(open(os.path.join(self.box.dir, f'{EID}.json')))['delivery']; self.assertEqual((d['serverState'], d['serverCode']), (state, code))
            self.assertEqual(O.flush(api, self.box), {}); self.assertEqual(len(api.posts), 1)

    def test_a_failed_report_the_server_holds_as_completed_is_not_called_delivered(self):
        self.setUp(); box = self.make(); eid = 'abcdef12-0000-4000-8000-0000000000ff'
        box.save(eid, {**REPORT, 'state': 'FAILED', 'code': 'X'})
        self.assertEqual(O.flush(Api(answer('COMPLETED', None, eid)), box).get(eid), 'SUPERSEDED')

    def test_wrong_execution_in_the_answer_is_unclear(self):
        self.assertEqual(self.flush(Api(answer(eid='abcdef12-0000-4000-8000-0000000000aa'))), {EID: 'PENDING'})

    def test_expired_token_is_reauthenticated_by_the_session_then_sent(self):
        class Expired:
            n = 0
            def __call__(s, m, p, b=None):
                s.n += 1
                if s.n == 1: raise ApiError(401)
                return answer()
        call = Expired(); self.assertEqual(self.flush(call), {EID: 'PENDING'}); self.clock[0] += 5; self.assertEqual(self.flush(call), {EID: 'DELIVERED'})


class RunOne(unittest.TestCase):
    """run_one stores the result first and never loses it."""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.box = O.Outbox(os.path.join(self.tmp.name, 'outbox'), DEV, API)
    def entry(self): return json.load(open(os.path.join(self.box.dir, f'{EID}.json')))

    def go(self, server, **kw): return run(server, simulate=lambda p: {'engine': 'mock', 'ok': True}, outbox=self.box, retry_sleep=lambda _: None, **kw)

    def test_online_run_is_delivered_and_stored(self):
        class Echo(Server):
            def __call__(s, m, p, b=None):
                if p.endswith('/result'): s.report = b; return answer()
                return super().__call__(m, p, b)
        report = self.go(Echo()); self.assertEqual(report['delivery'], 'DELIVERED'); self.assertEqual(self.entry()['delivery']['status'], 'DELIVERED')

    def test_api_down_for_the_whole_retry_window_keeps_the_result_then_flush_delivers(self):
        class Down(Server):
            down = True
            def __call__(s, m, p, b=None):
                if p.endswith('/result') and s.down: raise OSError('api down')
                if p.endswith('/result'): s.report = b; return answer()
                return super().__call__(m, p, b)
        s = Down(); report = self.go(s)
        self.assertEqual((report['state'], report['delivery']), ('COMPLETED', 'PENDING')); self.assertEqual(self.entry()['delivery']['status'], 'PENDING')
        s.down = False; self.assertEqual(O.flush(s, self.box, ), {})    # backoff not elapsed
        self.assertEqual(O.flush(s, self.box.__class__(self.box.dir, DEV, API, now=lambda: time.time() + 60)), {EID: 'DELIVERED'})

    def test_restart_with_an_unsent_outbox_sends_it_without_a_new_execution(self):
        self.box.save(EID, REPORT); s = Server(); api = Api(answer())
        fresh = O.Outbox(self.box.dir, DEV, API)           # a new process
        self.assertEqual(O.flush(api, fresh), {EID: 'DELIVERED'}); self.assertEqual([p for p, _ in api.posts], [f'/devices/me/robot-executions/{EID}/result'])
        self.assertEqual(s.calls, [])

    def test_disk_failure_falls_back_to_the_direct_send(self):
        class Broken:
            now = staticmethod(time.time)
            def save(s, *_): raise O.OutboxError('write_failed:OSError')
        s = Server(); report = run(s, simulate=lambda p: {'engine': 'mock', 'ok': True}, outbox=Broken(), retry_sleep=lambda _: None)
        self.assertEqual((report['state'], report['delivery']), ('COMPLETED', 'UNSAVED')); self.assertEqual(s.report['state'], 'COMPLETED')

    def test_refusal_is_recorded_not_retried(self):
        class Refuse(Server):
            n = 0
            def __call__(s, m, p, b=None):
                if p.endswith('/result'): s.n += 1; raise ApiError(403)
                return super().__call__(m, p, b)
        s = Refuse(); report = self.go(s); self.assertEqual((report['delivery'], s.n), ('REJECTED', 1)); self.assertEqual(self.entry()['delivery']['status'], 'REJECTED')

    def test_stop_is_not_delayed_by_an_unreachable_api(self):
        class Down(Server):
            def __call__(s, m, p, b=None):
                if p.endswith('/result'): raise OSError('down')
                return super().__call__(m, p, b)
        stop = threading.Event(); stop.set(); t = time.time(); report = self.go(Down(), stop_requested=stop)
        self.assertEqual(report['state'], 'STOPPED'); self.assertLess(time.time() - t, 3); self.assertEqual(self.entry()['report']['state'], 'STOPPED')


if __name__ == '__main__': unittest.main()
