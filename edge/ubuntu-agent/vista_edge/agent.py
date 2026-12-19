"""VISTA Ubuntu Edge Agent: outbound-HTTPS worker for Student Python Lab simulation jobs.

Identity: an Ed25519 device key enrolled with the Education API (existing device provisioning). The private key lives in a 0600 file and is never logged.
Transport: the agent only makes outbound requests (https, or http ONLY to a loopback host for local development). It listens on nothing and has no motor path:
it never opens a serial port; student code runs in the bubblewrap sandbox and is turned into a validated plan that is simulated with the MOCK engine.
Recovery: no local job state. A killed agent simply lets its lease expire; the API requeues the job (bounded attempts).
"""
import argparse, base64, contextlib, fcntl, hashlib, json, uuid, os, stat, sys, threading, time, urllib.error, urllib.request
from pathlib import Path
from urllib.parse import urlparse

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from . import plan as P
from .sandbox import run_python
from .simulate import simulate


def build_engine(name):
    """No silent fallback: the engine is chosen explicitly. `mujoco` fails fast when the model or MuJoCo is missing; `mock` is for tests only."""
    if name == 'mock': return simulate
    from .mujoco_engine import Engine
    return Engine().simulate

try:
    from .mujoco_engine import SimError
    SimErrors = SimError
except ImportError:  # mujoco not installed: only the mock engine can be used
    class SimErrors(Exception):
        def as_dict(self): return {}

LOOPBACK = {'127.0.0.1', 'localhost', '::1'}
b64u = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()


def log(event, **kw):
    kw.pop('token', None); kw.pop('key', None)
    print(json.dumps({'t': round(time.time(), 3), 'event': event, **kw}), flush=True)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None


class ApiError(Exception):
    def __init__(self, status, body, retry_after=None): super().__init__(f'HTTP {status}'); self.status, self.body, self.retry_after = status, body, retry_after


def check_base(base):
    u = urlparse(base)
    if u.scheme == 'https' or (u.scheme == 'http' and u.hostname in LOOPBACK):
        return base.rstrip('/')
    raise SystemExit('API base must be https (http is allowed only for a loopback host)')


class Identity:
    def __init__(self, path):
        self.path = Path(path)
        data = json.loads(self.path.read_text())
        self.api, self.device_id = check_base(data['apiBase']), data['deviceId']
        self.key = serialization.load_pem_private_key(data['privateKeyPem'].encode(), password=None)

    @staticmethod
    def create(path, api_base, device_id):
        key = Ed25519PrivateKey.generate()
        pem = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
        p = Path(path); p.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as f: json.dump({'apiBase': api_base, 'deviceId': device_id, 'privateKeyPem': pem}, f)
        return key

    def public_key_b64u(self):
        return b64u(self.key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo))

    def sign(self, message): return b64u(self.key.sign(message.encode()))

    def fingerprint(self): return hashlib.sha256(self.key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)).hexdigest()


def _retry_after(error):
    try: return max(0, min(int(error.headers.get('Retry-After', '')), 3600))     # seconds form only; anything else is ignored
    except (TypeError, ValueError, AttributeError): return None


def http(method, url, body=None, token=None, timeout=15):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method, headers={'Content-Type': 'application/json', **({'Authorization': f'Bearer {token}'} if token else {})})
    try:
        with urllib.request.build_opener(NoRedirect).open(req, timeout=timeout) as r:
            raw = r.read(1 << 20)
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        try: payload = json.loads(e.read(65536))
        except Exception: payload = {}
        raise ApiError(e.code, payload, _retry_after(e))


def enroll(api_base, code, path):
    """One-time: exchanges an enrollment code (issued by a School Admin) for an enrolled device identity."""
    api = check_base(api_base)
    start = http('POST', f'{api}/devices/enroll/start', {'enrollmentCode': code})
    ident_key = Identity.create(path, api, start['deviceId'])
    ident = Identity(path)
    sig = ident.sign(f"vista-device-enroll:v1:{start['deviceId']}:{start['nonce']}")
    http('POST', f'{api}/devices/enroll/complete', {'deviceId': start['deviceId'], 'nonce': start['nonce'], 'publicKey': ident.public_key_b64u(), 'signature': sig})
    log('enrolled', deviceId=start['deviceId'])


class TokenStore:
    """Short-lived device ACCESS token kept between the Edge processes of ONE identity (`--list`, `--run`, `--flush` are separate processes), so each of them does not spend two of the
    device's few authentications per minute. One file per (API origin, device id, key fingerprint): another device, API or key can never read it. 0600 in a 0700 directory, atomic
    writes, a file lock so two simultaneous processes authenticate once. It holds the token only until it expires (a server-chosen 15 minutes) and never the private key.
    It also remembers a rate-limit cool-down so repeated calls do not hammer the server while it is saying 429."""
    MARGIN_S = 60

    def __init__(self, directory, ident, now=time.time):
        self.dir, self.now, self.ident = str(directory), now, ident
        key = hashlib.sha256(f'{ident.api}|{ident.device_id}|{ident.fingerprint()}'.encode()).hexdigest()[:24]
        self.path = os.path.join(self.dir, f'{key}.json')

    @contextlib.contextmanager
    def locked(self):
        os.makedirs(self.dir, mode=0o700, exist_ok=True); os.chmod(self.dir, 0o700)
        fd = os.open(os.path.join(self.dir, '.lock'), os.O_CREAT | os.O_RDWR, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX); yield
        finally: os.close(fd)

    def _read(self):
        try:
            with open(self.path, 'rb') as f: data = json.loads(f.read(8192))
        except (OSError, ValueError): return None
        ok = (isinstance(data, dict) and data.get('deviceId') == self.ident.device_id and data.get('api') == self.ident.api and data.get('fp') == self.ident.fingerprint())
        return data if ok else None

    def load(self):
        """(token, exp) while it is valid beyond the margin, else None. Never trusts a file for another device/API/key."""
        d = self._read()
        t, exp = (d or {}).get('token'), (d or {}).get('exp')
        if isinstance(t, str) and t.startswith('vd1.') and isinstance(exp, (int, float)) and exp - self.MARGIN_S > self.now(): return t, exp
        return None

    def blocked_for(self):
        until = (self._read() or {}).get('blockedUntil')
        return max(0, until - self.now()) if isinstance(until, (int, float)) else 0

    def _write(self, data):
        tmp = os.path.join(self.dir, f'.tmp-{os.getpid()}-{uuid.uuid4().hex[:8]}')
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with os.fdopen(fd, 'w') as f: json.dump({'deviceId': self.ident.device_id, 'api': self.ident.api, 'fp': self.ident.fingerprint(), **data}, f); f.flush(); os.fsync(f.fileno())
            os.replace(tmp, self.path)
        except BaseException:
            with contextlib.suppress(OSError): os.unlink(tmp)
            raise

    def save(self, token, exp):
        with contextlib.suppress(OSError): self._write({'token': token, 'exp': exp})        # a cache that cannot be written only costs one more authentication

    def block(self, seconds):
        with contextlib.suppress(OSError): self._write({'blockedUntil': self.now() + seconds})

    def clear(self):
        with contextlib.suppress(OSError): os.unlink(self.path)


COOLDOWN_S = 30     # the server's per-device window is one minute and it sends no Retry-After: wait this long before asking again after a 429


HEARTBEAT_S = 15


class IntervalTimer:
    """'Is it time again?' on the MONOTONIC clock. A wall clock (time.time) can be stepped backwards by NTP or an operator, and `now - last > 15` then stays false
    until the wall clock catches up (hours), so the heartbeat silently stops and the server marks the Edge offline. Wall time is kept for log/business timestamps only."""
    def __init__(self, every_s, clock=time.monotonic): self.every_s, self.clock, self.last = every_s, clock, None
    def due(self): return self.last is None or self.clock() - self.last >= self.every_s
    def mark(self): self.last = self.clock()


class Session:
    """Device access token, renewed 60 s before expiry. Any auth failure drops the token so the next call re-authenticates.
    With a TokenStore the token is shared between processes of the same identity; a 401 on a SHARED token (revoked, rotated, or simply expired early) clears it and
    authenticates ONCE more. 403/429 are never retried here (429 starts a cool-down instead); revocation is still decided by the server on every request."""
    def __init__(self, ident, store=None): self.ident, self.token, self.exp, self.store, self.shared = ident, None, 0, store, False
    def _authenticate(self):
        ch = http('POST', f'{self.ident.api}/devices/auth/challenge', {'deviceId': self.ident.device_id})
        tok = http('POST', f'{self.ident.api}/devices/auth/token', {'deviceId': self.ident.device_id, 'nonce': ch['nonce'], 'signature': self.ident.sign(f"vista-device-auth:v1:{self.ident.device_id}:{ch['nonce']}")})
        self.token, self.exp, self.shared = tok['accessToken'], time.time() + int(tok['expiresIn']), False
    def get(self):
        if self.token is not None and time.time() <= self.exp - 60: return self.token
        if self.store is None: self._authenticate(); return self.token
        with self.store.locked():
            cached = self.store.load()
            if cached: self.token, self.exp, self.shared = cached[0], cached[1], True; return self.token
            wait = self.store.blocked_for()
            if wait > 0: raise ApiError(429, {'code': 'AUTH_COOLDOWN'}, int(wait) + 1)
            try: self._authenticate()
            except ApiError as e:
                if e.status == 429: self.store.block(e.retry_after or COOLDOWN_S)
                raise
            self.store.save(self.token, self.exp)
        return self.token
    def _drop(self):
        self.token = None
        if self.store is not None and self.shared:
            with self.store.locked(): self.store.clear()
    def call(self, method, path, body=None):
        try:
            return http(method, f'{self.ident.api}{path}', body, self.get())
        except ApiError as e:
            if e.status != 401: raise
            was_shared = self.shared; self._drop()
            if not was_shared: raise
        try:
            return http(method, f'{self.ident.api}{path}', body, self.get())     # one more try with a fresh token; a second 401 is final
        except ApiError as e:
            if e.status == 401: self.token = None
            raise


class Worker:
    def __init__(self, session, sandbox_timeout=10.0, poll_s=2.0, sim=simulate, runner=run_python):
        self.s, self.timeout, self.poll, self.sim, self.runner = session, sandbox_timeout, poll_s, sim, runner
        self.stop = threading.Event()

    def _report(self, job_id, body):
        for attempt in range(6):  # the result endpoint is idempotent for the claimant, so retrying after a network error is safe
            try:
                return self.s.call('POST', f'/devices/me/python-jobs/{job_id}/result', body)
            except ApiError as e:
                if e.status in (409, 404): log('result_rejected', job=job_id, status=e.status, code=(e.body.get('code') if isinstance(e.body, dict) else None)); return None
                time.sleep(min(2 ** attempt, 10))
            except OSError:
                time.sleep(min(2 ** attempt, 10))
        log('result_undelivered', job=job_id)

    def handle(self, job):
        jid, cancel, lost = job['id'], threading.Event(), threading.Event()
        log('job_claimed', job=jid, attempt=job.get('attempt'))

        def beat():
            while not (cancel.is_set() or lost.is_set() or done.is_set()):
                if done.wait(max(1.0, job.get('leaseSeconds', 30) / 3)): return
                try:
                    r = self.s.call('POST', f'/devices/me/python-jobs/{jid}/heartbeat')
                    if r.get('cancelRequested'): cancel.set()
                except ApiError as e:
                    if e.status in (404, 409): lost.set(); cancel.set(); return
                except OSError: pass  # transient: the lease still holds until it expires
        done = threading.Event(); t = threading.Thread(target=beat, daemon=True); t.start()
        try:
            res = self.runner(job['source'], timeout_s=self.timeout, cancel_event=cancel)
            if lost.is_set():
                log('lease_lost_discarding', job=jid); return
            if cancel.is_set() or res.get('status') == 'cancelled':
                return self._report(jid, {'status': 'cancelled'})
            if res['status'] != 'ok':
                return self._report(jid, {'status': 'failed', 'stdout': res.get('stdout', ''), 'diagnostic': {**res.get('diagnostic', {}), 'sandboxStatus': res['status']}})
            try:
                self.s.call('POST', f'/devices/me/python-jobs/{jid}/progress', {'state': 'SIMULATING'})
                sim = self.sim(res['plan'])
            except (P.PlanError, SimErrors) as e:
                return self._report(jid, {'status': 'failed', 'stdout': res.get('stdout', ''), 'diagnostic': {'kind': 'simulation', **e.as_dict()}})
            except ApiError as e:
                if e.status in (404, 409): log('lease_lost_discarding', job=jid); return
                raise
            return self._report(jid, {'status': 'completed', 'plan': res['plan'], 'stdout': res.get('stdout', ''), 'simulation': sim})
        finally:
            done.set()

    def run_once(self):
        r = self.s.call('POST', '/devices/me/python-jobs/claim')
        job = r.get('job')
        if job: self.handle(job)
        return job is not None

    def run(self):
        backoff, hb = 1.0, IntervalTimer(HEARTBEAT_S)
        while not self.stop.is_set():
            try:
                if hb.due():  # marked only after the call succeeded, so a failed heartbeat is retried on the next pass
                    self.s.call('POST', '/devices/me/heartbeat'); hb.mark()
                if not self.run_once(): self.stop.wait(self.poll)
                backoff = 1.0
            except (ApiError, OSError) as e:  # offline / API down / auth hiccup: back off, then reconnect on its own
                log('offline', error=type(e).__name__, retryInS=backoff); self.stop.wait(backoff); backoff = min(backoff * 2, 60.0)


def status(identity_path, engine_name='mujoco', service_pid=None, local_only=False):
    """Self-check used by operators and by `systemctl` health probes. Exit code 0 only when EVERY gate passes. Never opens a serial port and never prints a secret."""
    out = {'checks': {}, 'physical': 'BLOCKED (this agent has no serial/motor path; mode physical is rejected by the API and the database)'}
    def gate(name, fn):
        try: out['checks'][name] = {'ok': True, **(fn() or {})}
        except SystemExit as e: out['checks'][name] = {'ok': False, 'error': str(e)}
        except Exception as e: out['checks'][name] = {'ok': False, 'error': f'{type(e).__name__}: {str(e)[:160]}'}
    box = {}
    def ident_gate():
        if stat.S_IMODE(os.stat(identity_path).st_mode) & 0o077: raise SystemExit('identity file is readable by others (chmod 600)')
        box['ident'] = Identity(identity_path); return {'deviceId': box['ident'].device_id, 'api': box['ident'].api, 'transport': urlparse(box['ident'].api).scheme}
    def sandbox_gate():
        r = run_python('robot.home()\nprint("sandbox-ok")', timeout_s=10)
        if r.get('status') != 'ok': raise SystemExit(f"sandbox failed: {r.get('status')} {r.get('diagnostic', {}).get('message', '')}")
        return {'isolation': 'bubblewrap (no network, no /home, no devices)'}
    def engine_gate():
        sim = build_engine(engine_name)
        r = sim({'schema': P.SCHEMA, 'schemaVersion': P.SCHEMA_VERSION, 'steps': [{'op': 'home'}, {'op': 'move_joint', 'joint': 'elbow_flex', 'degrees': 10, 'duration_s': 1}]})
        if r.get('engine') != engine_name: raise SystemExit(f"engine reported {r.get('engine')}")
        return {'engine': r['engine'], **({'engineVersion': r['engineVersion'], 'modelSha256': r['modelSha256'], 'mjSteps': r['mjSteps']} if engine_name == 'mujoco' else {})}
    def api_gate():
        sess = Session(box['ident']); t0 = time.time(); hb = sess.call('POST', '/devices/me/heartbeat')
        return {'heartbeat': hb.get('status'), 'serverTime': hb.get('serverTime'), 'authenticated': True, 'latencyMs': round((time.time() - t0) * 1000)}
    def serial_gate():
        if service_pid is None: return {'note': 'pass --pid <service main pid> to inspect open descriptors'}
        held = [os.readlink(f'/proc/{service_pid}/fd/{fd}') for fd in os.listdir(f'/proc/{service_pid}/fd') if os.path.islink(f'/proc/{service_pid}/fd/{fd}')]
        bad = [h for h in held if h.startswith('/dev/tty') or h.startswith('/dev/serial')]
        if bad: raise SystemExit(f'the service holds serial/tty descriptors: {bad}')
        return {'serialDescriptorsHeld': 0}
    gate('identity', ident_gate); gate('sandbox', sandbox_gate); gate('engine', engine_gate)
    if out['checks']['identity']['ok'] and not local_only: gate('api_auth_and_heartbeat', api_gate)
    gate('no_serial_access', serial_gate)
    out['ok'] = all(c['ok'] for c in out['checks'].values())
    print(json.dumps(out, indent=1)); return 0 if out['ok'] else 1


def main(argv=None):
    ap = argparse.ArgumentParser(prog='vista-edge-agent')
    sub = ap.add_subparsers(dest='cmd', required=True)
    e = sub.add_parser('enroll'); e.add_argument('--api', required=True); e.add_argument('--code', required=True); e.add_argument('--identity', default=os.path.expanduser('~/.config/vista-edge/device.json'))
    r = sub.add_parser('run'); r.add_argument('--identity', default=os.path.expanduser('~/.config/vista-edge/device.json')); r.add_argument('--poll', type=float, default=2.0); r.add_argument('--sandbox-timeout', type=float, default=10.0); r.add_argument('--engine', choices=['mujoco', 'mock'], default='mujoco')
    st = sub.add_parser('status'); st.add_argument('--identity', default=os.path.expanduser('~/.config/vista-edge/device.json')); st.add_argument('--engine', choices=['mujoco', 'mock'], default='mujoco'); st.add_argument('--pid', type=int); st.add_argument('--local-only', action='store_true', help='skip the API check (used before service start so a network outage cannot block the boot)')
    a = ap.parse_args(argv)
    if a.cmd == 'status': return status(a.identity, a.engine, a.pid, a.local_only)
    if a.cmd == 'enroll': return enroll(a.api, a.code, a.identity)
    ident = Identity(a.identity)
    if stat.S_IMODE(os.stat(a.identity).st_mode) & 0o077: raise SystemExit('identity file must be readable only by its owner (chmod 600)')
    sim = build_engine(a.engine)
    log('agent_start', deviceId=ident.device_id, api=ident.api, engine=a.engine)
    w = Worker(Session(ident), sandbox_timeout=a.sandbox_timeout, poll_s=a.poll, sim=sim)
    try: w.run()
    except KeyboardInterrupt: log('agent_stop')


if __name__ == '__main__':
    sys.exit(main())
