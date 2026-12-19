import sys, time, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vista_edge import robot_execution as R
from vista_edge.plan import SCHEMA, SCHEMA_VERSION

PLAN = {'schema': SCHEMA, 'schemaVersion': SCHEMA_VERSION, 'steps': [{'op': 'home'}, {'op': 'move_joint', 'joint': 'shoulder_pan', 'degrees': 30, 'duration_s': 2}]}
# sha256 of the API's canonical form of PLAN (computed by RobotExecutionService.planSha256)
API_SHA = '9f8463ae497aee84399efac7383db32cfda1e09487226a8d148a4ca63c99ec48'
EID = 'abcdef12-0000-4000-8000-000000000000'


class Server:
    def __init__(self, plan=PLAN, sha=None, stop_after=None, offline=False):
        self.plan, self.sha, self.calls, self.report, self.beats, self.stop_after, self.offline = plan, sha or API_SHA, [], None, 0, stop_after, offline
    def __call__(self, method, path, body=None):
        self.calls.append((method, path.rsplit('/', 1)[-1]))
        if method == 'GET': return {'executions': [{'id': EID, 'robotId': 'r', 'plan': self.plan, 'planSha256': self.sha}]}
        if path.endswith('/claim'): return {'plan': self.plan}
        if path.endswith('/heartbeat'):
            self.beats += 1
            if self.offline and self.beats > 1: raise OSError('offline')
            return {'stop': self.stop_after is not None and self.beats > self.stop_after}
        self.report = body; return {}


def run(server, answer=EID[:8], **kw):
    kw.setdefault('sleep', lambda s: time.sleep(0.001))
    return R.run_one(server, ask=lambda _: answer, say=lambda *_: None, poll_s=0.002, **kw)


class RobotExecutionTests(unittest.TestCase):
    def test_hash_matches_the_api(self):
        self.assertEqual(R.wire_sha256(PLAN), API_SHA)

    def test_operator_confirms_then_the_fake_follower_runs_and_the_result_is_reported(self):
        s = Server(); report = run(s, simulate=lambda p: {'engine': 'mock', 'ok': True})
        self.assertEqual((report['state'], report['physical'], report['engine']), ('COMPLETED', False, 'fake-follower'))
        self.assertEqual(s.report, report); self.assertIn(('POST', 'claim'), s.calls)

    def test_nothing_is_claimed_without_the_operator_or_with_a_bad_plan_or_failed_simulation(self):
        for server, kw in ((Server(), {'answer': 'no'}), (Server(sha='0' * 64), {}), (Server(), {'simulate': lambda p: {'engine': 'mock', 'ok': False}})):
            self.assertIsNone(run(server, **kw)); self.assertEqual([c for c in server.calls if c[1] == 'claim'], [])

    def test_claim_and_result_survive_a_lost_response_but_a_server_refusal_is_not_retried(self):
        class Flaky(Server):
            fails = {'claim': 2, 'result': 2}
            def __call__(self, method, path, body=None):
                name = path.rsplit('/', 1)[-1]
                if method == 'POST' and self.fails.get(name):
                    self.fails = {**self.fails, name: self.fails[name] - 1}; raise OSError('network')
                return super().__call__(method, path, body)
        s = Flaky(); report = run(s, retry_sleep=lambda _: None)
        self.assertEqual((report['state'], s.report['state']), ('COMPLETED', 'COMPLETED'))
        class Refused(Server):
            tries = 0
            def __call__(self, method, path, body=None):
                if path.endswith('/claim'):
                    Refused.tries += 1; error = RuntimeError('409'); error.status = 409; raise error
                return super().__call__(method, path, body)
        with self.assertRaises(RuntimeError): run(Refused(), retry_sleep=lambda _: None)
        self.assertEqual(Refused.tries, 1)

    def test_listing_follows_every_page_of_the_queue_and_never_shows_a_partial_one(self):
        plan = {'schema': 'vista.so101-plan', 'schemaVersion': '1.0', 'steps': [{'op': 'home'}]}
        sha = R.wire_sha256(plan)
        rows = [{'id': f'e{i:03d}', 'submissionId': f's{i}', 'robotId': 'r', 'state': 'APPROVED', 'plan': plan, 'planSha256': sha, 'physical': False} for i in range(7)]
        calls = []
        def server(fail_on=None):
            def call(method, path, body=None):
                calls.append(path)
                cursor = path.split('cursor=')[1] if 'cursor=' in path else None
                if fail_on is not None and cursor == fail_on: raise OSError('network')
                start = int(cursor) if cursor else 0
                chunk = rows[start:start + 3]
                nxt = str(start + 3) if start + 3 < len(rows) else None
                return {'executions': chunk + (rows[start:start + 1] if start else []), 'nextCursor': nxt}   # a repeated row must not be listed twice
            return call
        listed = R.pending(server())
        self.assertEqual([e['id'] for e in listed], [r['id'] for r in rows])
        self.assertEqual([e['submissionId'] for e in listed], [r['submissionId'] for r in rows])
        self.assertEqual(len(calls), 3)
        with self.assertRaises(OSError): R.pending(server(fail_on='3'))

    def test_a_station_asks_for_coding_studio_programs_only_when_told_to_and_the_kind_is_listed(self):
        plan = {'schema': 'vista.so101-plan', 'schemaVersion': '1.0', 'steps': [{'op': 'home'}]}
        sha = R.wire_sha256(plan)
        rows = [{'id': 'e1', 'submissionId': 's1', 'robotId': 'r', 'state': 'APPROVED', 'plan': plan, 'planSha256': sha, 'physical': False},
                {'id': 'e2', 'sourceType': 'CODING_STUDIO', 'codingStudioRequestId': 'q1', 'submissionId': None, 'robotId': 'r', 'state': 'APPROVED', 'plan': plan, 'planSha256': sha, 'physical': False}]
        seen = []
        def call(method, path, body=None):
            seen.append(path); return {'executions': rows, 'nextCursor': None}
        import os
        before = os.environ.pop('VISTA_QUEUE_SOURCES', None)
        try:
            R.pending(call)
            self.assertNotIn('sources=', seen[-1])                          # default: nothing extra asked, the server sends assignments only
            os.environ['VISTA_QUEUE_SOURCES'] = 'assignment, coding_studio, nonsense'
            listed = R.pending(call)
            self.assertIn('sources=ASSIGNMENT,CODING_STUDIO', seen[-1])
            self.assertEqual([(e['sourceType'], e['codingStudioRequestId'], e['submissionId']) for e in listed], [('ASSIGNMENT', None, 's1'), ('CODING_STUDIO', 'q1', None)])
        finally:
            os.environ.pop('VISTA_QUEUE_SOURCES', None)
            if before is not None: os.environ['VISTA_QUEUE_SOURCES'] = before
        self.assertEqual(R.queue_sources({'VISTA_QUEUE_SOURCES': 'x'}), '')

    def test_a_refused_claim_is_reported_by_code_not_as_a_crash(self):
        from vista_edge.agent import ApiError
        def raises(status, body):
            def run(): raise ApiError(status, body)
            return run
        for code in ('SUBMISSION_CHANGED', 'STUDENT_NOT_ACTIVE', 'SUBMISSION_SUPERSEDED', 'ROBOT_BUSY'):
            self.assertEqual(R.refused(raises(409, {'code': code, 'message': 'x'}), ApiError), {'state': 'NOT_STARTED', 'code': code})
        self.assertEqual(R.refused(raises(409, {}), ApiError)['code'], 'CLAIM_REFUSED')
        with self.assertRaises(ApiError): R.refused(raises(500, {}), ApiError)

    def test_desktop_listing_selection_and_stop_input(self):
        import io, threading
        self.assertEqual([(e['id'], e['valid'], len(e['steps'])) for e in R.pending(Server())], [(EID, True, 2)])
        self.assertFalse(R.pending(Server(sha='0' * 64))[0]['valid'])
        s = Server(); self.assertIsNone(run(s, execution_id='another')); self.assertNotIn(('POST', 'claim'), s.calls)
        for text in ('STOP\n', ''):                                  # explicit STOP, or the Desktop pipe closing
            stop = threading.Event(); R.stop_on_input(io.StringIO(text), stop); self.assertTrue(stop.wait(2))

    def test_a_local_stop_request_ends_the_run(self):
        import threading
        stop = threading.Event(); stop.set()
        self.assertEqual(run(Server(), stop_requested=stop)['state'], 'STOPPED')

    def test_instructor_stop_and_lost_server_both_stop_the_run(self):
        self.assertEqual(run(Server(stop_after=0))['state'], 'STOPPED')
        self.assertEqual(run(Server(stop_after=3))['state'], 'STOPPED')
        ticks = iter(range(0, 10_000_000))
        self.assertEqual(run(Server(offline=True), clock=lambda: next(ticks) * 0.05)['state'], 'STOPPED')


if __name__ == '__main__':
    unittest.main()
