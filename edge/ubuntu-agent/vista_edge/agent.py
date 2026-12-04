"""VISTA Ubuntu Edge Agent: outbound-HTTPS worker for Student Python Lab simulation jobs.

Identity: an Ed25519 device key enrolled with the Education API (existing device provisioning). The private key lives in a 0600 file and is never logged.
Transport: the agent only makes outbound requests (https, or http ONLY to a loopback host for local development). It listens on nothing and has no motor path:
it never opens a serial port; student code runs in the bubblewrap sandbox and is turned into a validated plan that is simulated with the MOCK engine.
Recovery: no local job state. A killed agent simply lets its lease expire; the API requeues the job (bounded attempts).
"""
import argparse, base64, json, os, stat, sys, threading, time, urllib.error, urllib.request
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
    def __init__(self, status, body): super().__init__(f'HTTP {status}'); self.status, self.body = status, body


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
        raise ApiError(e.code, payload)


def enroll(api_base, code, path):
    """One-time: exchanges an enrollment code (issued by a School Admin) for an enrolled device identity."""
    api = check_base(api_base)
    start = http('POST', f'{api}/devices/enroll/start', {'enrollmentCode': code})
    ident_key = Identity.create(path, api, start['deviceId'])
    ident = Identity(path)
    sig = ident.sign(f"vista-device-enroll:v1:{start['deviceId']}:{start['nonce']}")
    http('POST', f'{api}/devices/enroll/complete', {'deviceId': start['deviceId'], 'nonce': start['nonce'], 'publicKey': ident.public_key_b64u(), 'signature': sig})
    log('enrolled', deviceId=start['deviceId'])


class Session:
    """Device access token, renewed 60 s before expiry. Any auth failure drops the token so the next call re-authenticates."""
    def __init__(self, ident): self.ident, self.token, self.exp = ident, None, 0
    def get(self):
        if self.token is None or time.time() > self.exp - 60:
            ch = http('POST', f'{self.ident.api}/devices/auth/challenge', {'deviceId': self.ident.device_id})
            tok = http('POST', f'{self.ident.api}/devices/auth/token', {'deviceId': self.ident.device_id, 'nonce': ch['nonce'], 'signature': self.ident.sign(f"vista-device-auth:v1:{self.ident.device_id}:{ch['nonce']}")})
            self.token, self.exp = tok['accessToken'], time.time() + int(tok['expiresIn'])
        return self.token
    def call(self, method, path, body=None):
        try:
            return http(method, f'{self.ident.api}{path}', body, self.get())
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
        backoff, last_hb = 1.0, 0.0
        while not self.stop.is_set():
            try:
                if time.time() - last_hb > 15:
                    self.s.call('POST', '/devices/me/heartbeat'); last_hb = time.time()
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
