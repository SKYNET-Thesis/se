"""PR-EDGE-AUTH-1: the device access token is shared between the Edge processes of one identity, never across identities, and never hides a revocation."""
import io, json, os, stat, sys, tempfile, threading, time, unittest, contextlib
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vista_edge import agent as A, result_outbox as O

API = 'http://127.0.0.1:3101/api/v1'
DEV = '2dada88f-0000-4000-8000-000000000001'


class FakeServer:
    """Stands for the Education API: counts authentications, can revoke, rate-limit, or expire."""
    def __init__(self): self.auth = 0; self.calls = []; self.valid = set(); self.revoked = False; self.limit = None; self.status = None; self.ttl = 900; self.n = 0
    def __call__(self, method, url, body=None, token=None, timeout=15):
        path = url.split('/api/v1', 1)[1]; self.calls.append((method, path))
        if path == '/devices/auth/challenge': self.auth += 1; return {'nonce': 'n'}
        if path == '/devices/auth/token':
            if self.limit is not None and self.auth > self.limit: raise A.ApiError(429, {}, 17)
            if self.revoked: raise A.ApiError(401, {})
            self.n += 1; tok = f'vd1.token{self.n}.secretpart'; self.valid.add(tok); return {'accessToken': tok, 'expiresIn': self.ttl}
        if self.status: raise A.ApiError(self.status, {})
        if self.revoked or token not in self.valid: raise A.ApiError(401, {})
        return {'ok': True}


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.srv = FakeServer(); real = A.http; A.http = self.srv; self.addCleanup(setattr, A, 'http', real)
        self.ident = self.make('a')
        self.dir = os.path.join(self.tmp.name, 'tokens')
    def make(self, name, api=API, device=DEV):
        p = os.path.join(self.tmp.name, f'{name}.json'); A.Identity.create(p, api, device); return A.Identity(p)
    def session(self, ident=None, store=True, now=time.time):
        ident = ident or self.ident
        return A.Session(ident, A.TokenStore(self.dir, ident, now=now) if store else None)


class Reuse(Base):
    def test_many_processes_one_authentication(self):
        for _ in range(8): self.session().call('GET', '/devices/me/robot-executions')                 # eight `--list` processes in a row
        self.assertEqual(self.srv.auth, 1)

    def test_without_the_store_every_process_authenticates_again(self):
        for _ in range(3): self.session(store=False).call('GET', '/x')
        self.assertEqual(self.srv.auth, 3)

    def test_list_run_flush_sequence_costs_one_authentication(self):
        for _ in range(3): s = self.session(); s.call('GET', '/devices/me/robot-executions'); s.call('POST', '/devices/me/robot-executions/x/result', {})
        self.assertEqual(self.srv.auth, 1)

    def test_expired_token_is_refreshed_and_the_margin_is_respected(self):
        clock = [1000.0]; real = A.time.time; A.time.time = lambda: clock[0]; self.addCleanup(setattr, A.time, 'time', real)
        self.session(now=lambda: clock[0]).call('GET', '/x'); self.assertEqual(self.srv.auth, 1)
        clock[0] += 900 - 61; self.session(now=lambda: clock[0]).call('GET', '/x'); self.assertEqual(self.srv.auth, 1)    # still valid beyond the 60 s margin
        clock[0] += 5; self.session(now=lambda: clock[0]).call('GET', '/x'); self.assertEqual(self.srv.auth, 2)         # inside the margin: renewed
        clock[0] += 5000; self.session(now=lambda: clock[0]).call('GET', '/x'); self.assertEqual(self.srv.auth, 3)

    def test_file_is_private_and_holds_only_the_short_lived_token(self):
        self.session().call('GET', '/x')
        self.assertEqual(stat.S_IMODE(os.stat(self.dir).st_mode), 0o700)
        files = [f for f in os.listdir(self.dir) if f.endswith('.json')]; self.assertEqual(len(files), 1)
        p = os.path.join(self.dir, files[0]); self.assertEqual(stat.S_IMODE(os.stat(p).st_mode), 0o600)
        text = open(p).read(); self.assertNotIn('PRIVATE KEY', text); self.assertNotIn(self.ident.key.private_bytes_raw().hex(), text)
        self.assertEqual(set(json.loads(text)), {'deviceId', 'api', 'fp', 'token', 'exp'})

    def test_concurrent_processes_authenticate_once(self):
        def go(): self.session().call('GET', '/x')
        ts = [threading.Thread(target=go) for _ in range(6)]; [t.start() for t in ts]; [t.join() for t in ts]
        self.assertEqual(self.srv.auth, 1)


class Isolation(Base):
    def test_another_device_api_or_key_never_reuses_the_token(self):
        self.session().call('GET', '/x'); self.assertEqual(self.srv.auth, 1)
        for other in (self.make('b', device='ffffffff-0000-4000-8000-000000000002'), self.make('c', api='http://127.0.0.1:4000/api/v1'), self.make('d')):   # other device, other origin, same device with another key
            self.session(other).call('GET', '/x')
        self.assertEqual(self.srv.auth, 4)

    def test_a_tampered_or_foreign_file_is_ignored(self):
        s = self.session(); s.call('GET', '/x'); st = A.TokenStore(self.dir, self.ident)
        d = json.load(open(st.path)); d['deviceId'] = 'ffffffff-0000-4000-8000-000000000002'; json.dump(d, open(st.path, 'w'))
        self.session().call('GET', '/x'); self.assertEqual(self.srv.auth, 2)
        open(st.path, 'w').write('{"trunc'); self.session().call('GET', '/x'); self.assertEqual(self.srv.auth, 3)
        d = {'deviceId': DEV, 'api': API, 'fp': self.ident.fingerprint(), 'token': 'not-a-device-token', 'exp': time.time() + 900}; json.dump(d, open(st.path, 'w'))
        self.session().call('GET', '/x'); self.assertEqual(self.srv.auth, 4)

    def test_wrong_device_secret_is_refused_and_leaves_no_token(self):
        self.srv.revoked = True                                                                       # the server refuses the signature the same way
        with self.assertRaises(A.ApiError) as c: self.session().call('GET', '/x')
        self.assertEqual(c.exception.status, 401); self.assertEqual(A.TokenStore(self.dir, self.ident).load(), None)


class Failures(Base):
    def test_revocation_beats_the_cache(self):
        self.session().call('GET', '/x'); self.srv.revoked = True
        with self.assertRaises(A.ApiError) as c: self.session().call('GET', '/x')
        self.assertEqual(c.exception.status, 401); self.assertEqual(self.srv.auth, 2)                 # ONE extra authentication attempt, which the server refused
        self.assertIsNone(A.TokenStore(self.dir, self.ident).load())
        with self.assertRaises(A.ApiError): self.session().call('GET', '/x')                          # still refused afterwards

    def test_a_401_on_a_shared_token_is_retried_once_with_a_fresh_one(self):
        self.session().call('GET', '/x'); self.srv.valid.clear()                                      # e.g. the secret rotated: the cached token is dead but the device is fine
        self.assertEqual(self.session().call('GET', '/x'), {'ok': True}); self.assertEqual(self.srv.auth, 2)

    def test_a_401_on_a_fresh_token_is_not_looped(self):
        s = self.session(store=False); s.get(); self.srv.valid.clear()
        with self.assertRaises(A.ApiError): s.call('GET', '/x')
        self.assertEqual(self.srv.auth, 1)

    def test_403_is_final_and_keeps_the_token(self):
        s = self.session(); s.call('GET', '/x'); self.srv.status = 403
        with self.assertRaises(A.ApiError) as c: self.session().call('GET', '/x')
        self.assertEqual((c.exception.status, self.srv.auth), (403, 1)); self.assertIsNotNone(A.TokenStore(self.dir, self.ident).load())

    def test_suspended_device_cannot_authenticate(self):
        self.srv.revoked = True                                                                       # suspended / revoked: the server answers 401 to the signature
        for _ in range(2):
            with self.assertRaises(A.ApiError): self.session().call('GET', '/x')

    def test_429_starts_a_cooldown_and_the_next_processes_do_not_hit_the_server(self):
        self.srv.limit = 0
        with self.assertRaises(A.ApiError) as c: self.session().call('GET', '/x')
        self.assertEqual((c.exception.status, c.exception.retry_after), (429, 17)); asked = self.srv.auth
        for _ in range(5):
            with self.assertRaises(A.ApiError) as c2: self.session().call('GET', '/x')
            self.assertEqual(c2.exception.status, 429)
        self.assertEqual(self.srv.auth, asked)                                                        # nothing more was asked of the server
        self.srv.limit = None; clock = time.time() + 40
        self.assertEqual(self.session(now=lambda: clock).call('GET', '/x'), {'ok': True})           # after the cool-down it works again

    def test_api_offline_is_a_network_error_not_a_cached_success(self):
        self.session().call('GET', '/x')
        def down(*a, **k): raise OSError('down')
        A.http = down
        with self.assertRaises(OSError): self.session().call('GET', '/x')
        self.assertIsNotNone(A.TokenStore(self.dir, self.ident).load())                              # an outage does not discard a good token

    def test_retry_after_header_is_parsed_and_bounded(self):
        class E:
            def __init__(s, v): s.headers = {'Retry-After': v}
        self.assertEqual(A._retry_after(E('12')), 12); self.assertEqual(A._retry_after(E('99999')), 3600)
        for bad in ('x', '-5', 'Wed, 21 Oct 2026 07:28:00 GMT', ''): self.assertIn(A._retry_after(E(bad)), (None, 0))

    def test_outbox_honours_a_longer_retry_after(self):
        e = A.ApiError(429, {}, 120); self.assertEqual(O.backoff_s(1, e), 120); self.assertEqual(O.backoff_s(1), 5); self.assertEqual(O.backoff_s(1, A.ApiError(500, {})), 5)


class NoLeak(Base):
    def test_log_stdout_stderr_and_outbox_never_carry_the_token(self):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            s = self.session(); s.call('GET', '/x'); A.log('auth', token=s.token, key='k', status=200)
            box = O.Outbox(os.path.join(self.tmp.name, 'outbox'), DEV, API); box.save('abcdef12-0000-4000-8000-000000000000', {'state': 'COMPLETED', 'code': None, 'stepsDone': 1, 'engine': 'fake-follower', 'physical': False})
            O.flush(lambda m, p, b=None: (_ for _ in ()).throw(A.ApiError(429, {'token': s.token}, 30)), box)
        blob = out.getvalue() + err.getvalue() + ''.join(open(os.path.join(box.dir, f)).read() for f in os.listdir(box.dir) if f.endswith('.json'))
        self.assertNotIn('secretpart', blob); self.assertNotIn(s.token, blob); self.assertIn('HTTP 429', blob)


if __name__ == '__main__': unittest.main()
