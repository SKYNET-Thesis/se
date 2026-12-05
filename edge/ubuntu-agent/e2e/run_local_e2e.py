#!/usr/bin/env python3
"""REAL local end-to-end acceptance: Education API + disposable PostgreSQL + local JWKS signer + real Edge Agent PROCESSES + bubblewrap sandbox.
Nothing here is mocked except the simulation engine ('mock' is reported as such). Never touches Production, hardware or a serial port.
Requires a running disposable stack and its JWKS signer, named explicitly: VISTA_E2E_API_BASE_URL, VISTA_E2E_ADMIN_DATABASE_URL, VISTA_E2E_FIXTURE_FILE,
VISTA_E2E_JWKS_PORT. There are no defaults, so this never lands on another environment by accident.
The API-outage case also needs VISTA_E2E_API_ENV_FILE and restarts only the listener on that API's port.  Run:  python3 e2e/run_local_e2e.py
"""
import json, os, re, signal, subprocess, sys, tempfile, threading, time, urllib.error, urllib.parse, urllib.request, uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vista_edge import agent as A

def required(name):
    value = os.environ.get(name)
    if not value: sys.exit(f'{name} is required (the stack under test)')
    return value


API, JWKS = required('VISTA_E2E_API_BASE_URL'), f"http://127.0.0.1:{required('VISTA_E2E_JWKS_PORT')}"
DATABASE_URL = required('VISTA_E2E_ADMIN_DATABASE_URL')
ORG, OTHER_ORG = 'f2430000-0000-4000-8000-000000000200', None
FX = json.load(open(required('VISTA_E2E_FIXTURE_FILE')))
OTHER_ORG = FX['otherSchoolId']
U = FX['users']
HERE = Path(__file__).resolve().parents[1]
results = []
ENGINE = os.environ.get('VISTA_E2E_ENGINE', 'mock')  # 'mujoco' runs the agents with the real MuJoCo engine (use the edge venv python)


def api_pid():
    """The one process listening on the API port under test; never a pattern match, which would also stop other environments' APIs."""
    port = urllib.parse.urlsplit(API).port
    out = subprocess.run(['ss', '-ltnpH', f'sport = :{port}'], capture_output=True, text=True, check=True).stdout
    pids = set(re.findall(r'pid=(\d+)', out))
    if len(pids) != 1: raise RuntimeError(f'expected one listener on port {port}, found {len(pids)}')
    return int(pids.pop())


def tok(auth_user_id): return json.load(urllib.request.urlopen(f'{JWKS}/token?sub={auth_user_id}'))['access_token']
def call(method, path, body=None, token=None):
    req = urllib.request.Request(API + path, data=None if body is None else json.dumps(body).encode(), method=method, headers={'Content-Type': 'application/json', **({'Authorization': f'Bearer {token}'} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=20) as r: return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read() or b'{}')
        except Exception: return e.code, {}
def psql(sql):
    return subprocess.run(['psql', DATABASE_URL, '-Atc', sql], capture_output=True, text=True, check=True).stdout.strip()
def record(name, ok, evidence): results.append({'test': name, 'status': 'PASS' if ok else 'FAIL', 'evidence': evidence}); print(('PASS ' if ok else 'FAIL ') + name + ' :: ' + str(evidence)[:200], flush=True)

student, instructor = tok(U['student']['authUserId']), tok(U['instructor']['authUserId'])
STUDENT_ID = U['student']['userId']
def submit(src, token=None, org=ORG, key=None, **kw): return call('POST', '/me/python-jobs', {'organizationId': org, 'source': src, 'idempotencyKey': key or uuid.uuid4().hex, **kw}, token or student)
def wait(job_id, states, timeout=60, token=None):
    end = time.time() + timeout
    while time.time() < end:
        s, j = call('GET', f'/me/python-jobs/{job_id}', token=token or student)
        if s == 200 and j['state'] in states: return j
        time.sleep(0.5)
    return call('GET', f'/me/python-jobs/{job_id}', token=token or student)[1]

def make_identity(org_admin_auth_id, org, name):
    s, r = call('POST', f'/education-admin/organizations/{org}/devices', {'name': f'{name}-{uuid.uuid4().hex[:6]}', 'deviceKind': 'edge_runtime'}, tok(org_admin_auth_id))
    assert s in (200, 201), (s, r)
    path = tempfile.mkdtemp(prefix='vista-edge-id-') + '/device.json'
    A.enroll(API, r['enrollmentCode'], path); return path
procs = []
def start_agent(identity, timeout=3, label='agent'):
    log = open(f'/tmp/vista-edge-{label}.log', 'w')
    p = subprocess.Popen([sys.executable, '-m', 'vista_edge.agent', 'run', '--identity', identity, '--poll', '1', '--sandbox-timeout', str(timeout), '--engine', ENGINE], cwd=HERE, stdout=log, stderr=subprocess.STDOUT)
    procs.append(p); return p
def stop(p, sig=signal.SIGTERM):
    p.send_signal(sig); p.wait(timeout=15)

def main():
    # clean slate for this disposable DB
    psql("DELETE FROM public.python_lab_job_events; DELETE FROM public.python_lab_jobs;")
    ident = make_identity(U['schoolAdmin']['authUserId'], ORG, 'e2e-edge')
    other_ident = make_identity(U['otherSchoolAdmin']['authUserId'], OTHER_ORG, 'e2e-other-edge')
    # ---- unauthorized / wrong organisation / physical (no agent needed)
    s, _ = call('POST', '/me/python-jobs', {'organizationId': ORG, 'source': 'robot.home()', 'idempotencyKey': 'x' * 10}); record('Unauthorized caller (no token) is rejected', s == 401, s)
    s, b = submit('robot.home()', org=OTHER_ORG); record('Student of org A cannot submit into org B', s == 403 and b.get('code') == 'PYTHON_LAB_FORBIDDEN', (s, b.get('code')))
    s, b = submit('robot.home()', mode='physical'); record('Physical execution is blocked (fail closed)', s == 403 and b.get('code') == 'PHYSICAL_EXECUTION_BLOCKED', (s, b.get('code')))
    s, b = submit('x' * 40000); record('Oversized source rejected', s in (400, 422), (s, b.get('code')))
    s, b = call('GET', f'/education/organizations/{ORG}/python-jobs', token=student); record('A student cannot list the organisation jobs', s == 403, s)
    # ---- membership windows (job creation)
    def membership(sql): psql(f"UPDATE public.memberships SET {sql} WHERE user_id='{STUDENT_ID}' AND organization_id='{ORG}'")
    orig = psql(f"SELECT status||'|'||starts_at||'|'||coalesce(ends_at::text,'') FROM public.memberships WHERE user_id='{STUDENT_ID}' AND organization_id='{ORG}'")
    try:
        membership("starts_at = now() - interval '10 days', ends_at = now() - interval '1 minute'"); s, b = submit('robot.home()'); record('Expired membership denied', s == 403, (s, b.get('code')))
        membership("ends_at = NULL, starts_at = now() + interval '1 day'"); s, b = submit('robot.home()'); record('Future membership denied', s == 403, (s, b.get('code')))
        membership("starts_at = now() - interval '1 day', status = 'revoked'"); s, b = submit('robot.home()'); record('Revoked membership denied', s == 403, (s, b.get('code')))
        membership("status = 'active', starts_at = now() - interval '1 day', ends_at = NULL"); s, b = submit('robot.home()', key='ok-after-restore'); record('Restored membership accepted (positive control)', s in (200, 201), s)
        if s in (200, 201): call('POST', f'/me/python-jobs/{b["id"]}/cancel', token=student)
        # created, then membership expires BEFORE any edge claims it -> job must be cancelled, never executed
        s, b = submit('robot.home()', key='pre-expiry-' + uuid.uuid4().hex[:6]); jid = b['id']
        membership("starts_at = now() - interval '10 days', ends_at = now() - interval '1 second'")
    finally: pass
    a1 = start_agent(ident, 3, 'a1')  # claim triggers the reaper
    time.sleep(6)
    row = psql(f"SELECT state||'|'||coalesce(diagnostic->>'code','') FROM public.python_lab_jobs WHERE id='{jid}'")
    record('Membership expired after submit -> job cancelled, not executed', row == 'CANCELLED|MEMBERSHIP_INVALID', row)
    psql(f"UPDATE public.memberships SET status='active', starts_at=now()-interval '1 day', ends_at=NULL WHERE user_id='{STUDENT_ID}' AND organization_id='{ORG}'")
    # ---- functional + negative programs through the REAL agent/sandbox
    cases = [
        ('Valid Python -> COMPLETED', "print('hello')\nrobot.home()\nrobot.move_joint('elbow_flex', 30, 2)\nrobot.open_gripper()\nrobot.wait(1)", 'COMPLETED', None),
        ('Syntax error -> FAILED (syntax)', 'x = (', 'FAILED', 'syntax'),
        ('Runtime error -> FAILED (runtime)', 'robot.home()\n1/0', 'FAILED', 'runtime'),
        ('NaN -> rejected', "robot.move_joint('elbow_flex', float('nan'))", 'FAILED', 'NOT_FINITE'),
        ('Infinity -> rejected', "robot.move_joint('elbow_flex', float('inf'))", 'FAILED', 'NOT_FINITE'),
        ('500 degrees -> rejected', "robot.move_joint('elbow_flex', 500)", 'FAILED', 'OUT_OF_RANGE'),
        ('Unknown joint -> rejected', "robot.move_joint('nose', 5)", 'FAILED', 'UNKNOWN_JOINT'),
        ('Unsupported robot API -> rejected', 'robot.fly()', 'FAILED', 'runtime'),
        *([('MuJoCo: self-colliding but plan-legal pose -> FAILED (COLLISION)', "robot.move_joint('shoulder_pan', 60, 3)\nrobot.move_joint('shoulder_lift', 90, 3)\nrobot.move_joint('elbow_flex', 60, 3)", 'FAILED', 'COLLISION')] if ENGINE == 'mujoco' else []),
        ('Infinite loop -> timeout', 'while True: pass', 'FAILED', 'timeout'),
        ('Sandbox: network blocked', "import socket\ntry:\n    socket.create_connection(('1.1.1.1', 53), 2); print('OPEN')\nexcept OSError: print('BLOCKED')\nrobot.home()", 'COMPLETED', None),
        ('Output flood is capped', "for _ in range(100000): print('x' * 100)\nrobot.home()", 'COMPLETED', None),
    ]
    for name, src, state, code in cases:
        s, b = submit(src); assert s in (200, 201), (name, s, b)
        j = wait(b['id'], {'COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'}, 40)
        d = j.get('diagnostic') or {}
        ok = j['state'] == state and (code is None or code in (d.get('kind'), d.get('code'), d.get('sandboxStatus')))
        extra = ''
        if name.startswith('Valid') and ENGINE == 'mujoco': ok = ok and j['result']['simulation']['collisions'] == [] and len(j['result']['simulation']['modelSha256']) == 64 and j['result']['simulation']['mjSteps'] > 1000
        if name.startswith('Valid'): ok = ok and j['plan']['steps'][1]['joint'] == 'elbow_flex' and j['result']['simulation']['engine'] == ENGINE and j['stdout'] == 'hello\n'; extra = j['result']['simulation']
        if 'network' in name: ok = ok and j['stdout'].strip() == 'BLOCKED'
        if 'flood' in name: ok = ok and len(j['stdout']) <= 8192
        record(name, ok, {'state': j['state'], 'diag': {k: d.get(k) for k in ('kind', 'code', 'sandboxStatus')}, 'sim': extra})
    # ---- student sees the result; instructor reads it; audit trail
    s, mine = call('GET', '/me/python-jobs', token=student); record('Student sees own history', s == 200 and len(mine) >= 10, len(mine))
    s, org_jobs = call('GET', f'/education/organizations/{ORG}/python-jobs', token=instructor); record('Instructor reads org jobs incl. results', s == 200 and any(j['state'] == 'COMPLETED' and j['plan'] for j in org_jobs), (s, len(org_jobs) if isinstance(org_jobs, list) else org_jobs))
    ev = psql("SELECT count(*) FROM public.python_lab_job_events"); record('Audit events persisted', int(ev) >= 20, ev)
    s, other = call('GET', f'/me/python-jobs/{mine[0]["id"]}', token=instructor); record("Another user cannot read a student's job via /me", s == 404, s)
    # ---- duplicate / idempotency (concurrent)
    key = 'dup-' + uuid.uuid4().hex; out = []
    def go(): out.append(submit('robot.home()', key=key))
    ts = [threading.Thread(target=go) for _ in range(10)]; [t.start() for t in ts]; [t.join() for t in ts]
    ids = {b.get('id') for s, b in out if s in (200, 201)}; n = psql(f"SELECT count(*) FROM public.python_lab_jobs WHERE idempotency_key='{key}'")
    record('Duplicate job (10 concurrent identical submits) -> exactly one row', len(ids) == 1 and n == '1', {'ids': len(ids), 'rows': n, 'statuses': sorted(s for s, _ in out)})
    s, b = submit('robot.wait(1)', key=key); record('Same idempotency key + different program -> 409', s == 409, (s, b.get('code')))
    # ---- claim exclusivity with two agents
    a2 = start_agent(ident, 3, 'a2')
    jobs = []
    for _batch in range(2):  # the API caps a learner at 5 active jobs, so submit in two batches of 4
        batch = [submit('robot.home()')[1]['id'] for _ in range(4)]
        for jid2 in batch: wait(jid2, {'COMPLETED', 'FAILED'}, 40)
        jobs += batch
    bad = psql("SELECT count(*) FROM (SELECT job_id FROM public.python_lab_job_events WHERE to_state='VALIDATING' GROUP BY job_id HAVING count(*)>1) x")
    done = psql(f"SELECT count(*) FROM public.python_lab_jobs WHERE id IN ({','.join(repr(j) for j in jobs)}) AND state='COMPLETED' AND attempts=1")
    record('Two agents, 8 jobs: each executed exactly once (attempts=1, one VALIDATING event)', bad == '0' and done == '8', {'multi_claim_jobs': bad, 'completed_once': done})
    stop(a2); stop(a1)  # no agent may stay alive past this point: later scenarios need a controlled set of workers
    # ---- result replay protection (using the real device identity)
    sess = A.Session(A.Identity(ident)); jid = jobs[0]
    s_, j = call('GET', f'/me/python-jobs/{jid}', token=student)
    rep = lambda body: (lambda: (A.http('POST', f'{API}/devices/me/python-jobs/{jid}/result', body, sess.get())))
    try: A.http('POST', f'{API}/devices/me/python-jobs/{jid}/result', {'status': 'completed', 'plan': {'schema': 'vista.so101-plan', 'schemaVersion': '1.0', 'steps': [{'op': 'home'}]}, 'stdout': '', 'simulation': {'engine': 'mock', 'ok': True}}, sess.get()); replay_code = 'accepted'
    except A.ApiError as e: replay_code = e.status
    record('Replayed/forged result for a finished job is refused (409)', replay_code == 409, replay_code)
    # forged plan on a fresh job: device reports an out-of-range plan -> server revalidation fails it
    s, b = submit('robot.home()'); fid = b['id']
    claimed = None
    for _ in range(20):
        r = A.http('POST', f'{API}/devices/me/python-jobs/claim', None, sess.get())
        if r.get('job') and r['job']['id'] == fid: claimed = r['job']; break
        if r.get('job'): A.http('POST', f'{API}/devices/me/python-jobs/{r["job"]["id"]}/result', {'status': 'failed'}, sess.get())
        time.sleep(0.3)
    A.http('POST', f'{API}/devices/me/python-jobs/{fid}/progress', {'state': 'SIMULATING'}, sess.get())
    forged = {'status': 'completed', 'plan': {'schema': 'vista.so101-plan', 'schemaVersion': '1.0', 'steps': [{'op': 'move_joint', 'joint': 'elbow_flex', 'degrees': 500, 'duration_s': 2}]}, 'simulation': {'engine': 'mock', 'ok': True}}
    r = A.http('POST', f'{API}/devices/me/python-jobs/{fid}/result', forged, sess.get())
    record('Server re-validates the device plan (forged 500 deg result -> FAILED)', r['state'] == 'FAILED' and (r['diagnostic'] or {}).get('code') == 'OUT_OF_RANGE', (r['state'], (r['diagnostic'] or {}).get('code')))
    # ---- organisation isolation for devices
    s, b = submit('robot.home()', key='iso-' + uuid.uuid4().hex[:8]); iid = b['id']
    osess = A.Session(A.Identity(other_ident)); r = A.http('POST', f'{API}/devices/me/python-jobs/claim', None, osess.get())
    record('Device of another organisation cannot claim this job', r.get('job') is None or r['job']['id'] != iid, r)
    try: A.http('POST', f'{API}/devices/me/python-jobs/{iid}/heartbeat', {}, osess.get()); hb = 'accepted'
    except A.ApiError as e: hb = e.status
    record('Device of another organisation cannot touch the job (404)', hb == 404, hb)
    call('POST', f'/me/python-jobs/{iid}/cancel', token=student)
    # ---- edge offline / reconnect, API outage
    a3 = start_agent(ident, 3, 'a3'); time.sleep(3); stop(a3)  # agent offline
    s, b = submit("robot.home()", key='offline-' + uuid.uuid4().hex[:8]); oid = b['id']; time.sleep(3)
    st = call('GET', f'/me/python-jobs/{oid}', token=student)[1]['state']
    a4 = start_agent(ident, 3, 'a4'); j = wait(oid, {'COMPLETED'}, 30)
    record('Edge offline: job waits CREATED; on reconnect it completes', st == 'CREATED' and j['state'] == 'COMPLETED', {'while_offline': st, 'after': j['state']})
    # ---- cancel in flight (agent needs a long sandbox timeout)
    stop(a4); a5 = start_agent(ident, 40, 'a5')
    s, b = submit('while True: pass'); cid = b['id']; wait(cid, {'VALIDATING', 'SIMULATING'}, 15)
    t0 = time.time(); call('POST', f'/me/python-jobs/{cid}/cancel', token=student); j = wait(cid, {'CANCELLED', 'COMPLETED', 'FAILED'}, 40)
    record('Cancel while running -> CANCELLED (sandbox killed)', j['state'] == 'CANCELLED', {'state': j['state'], 'seconds': round(time.time() - t0, 1)})
    s, b = submit('robot.home()', key='cancel-queued-' + uuid.uuid4().hex[:6]); stop(a5)
    s2, b2 = submit('robot.home()', key='cancel-queued2-' + uuid.uuid4().hex[:6]); c = call('POST', f'/me/python-jobs/{b2["id"]}/cancel', token=student)[1]
    record('Cancel before claim -> CANCELLED immediately', c['state'] == 'CANCELLED', c['state'])
    # ---- worker crash: SIGKILL mid-job; lease expiry requeues; a fresh agent finishes it (attempts=2)
    long_prog = "import time\ntime.sleep(12)  # wall time, not CPU: a busy loop would (correctly) hit the 5 s RLIMIT_CPU\nrobot.home()"
    a6 = start_agent(ident, 40, 'a6'); s, b = submit(long_prog, key='crash-' + uuid.uuid4().hex[:6]); kid = b['id']; wait(kid, {'VALIDATING'}, 15); time.sleep(3)
    stop(a6, signal.SIGKILL)
    a7 = start_agent(ident, 40, 'a7'); j = wait(kid, {'COMPLETED', 'FAILED'}, 90)
    record('Worker crash (SIGKILL) -> lease expires -> requeued -> completed by another worker', j['state'] == 'COMPLETED' and j['attempts'] == 2, {'state': j['state'], 'attempts': j['attempts']})
    # ---- API outage: agent logs offline, reconnects by itself
    env_file = os.environ.get('VISTA_E2E_API_ENV_FILE')  # env of the stack under test; without it the outage is not exercised
    if env_file:
        stop(a7); a8 = start_agent(ident, 3, 'a8'); time.sleep(3)
        os.kill(api_pid(), signal.SIGTERM); time.sleep(4)
        envf = open(env_file).read()
        env = dict(os.environ, **dict(l.split('=', 1) for l in envf.splitlines() if '=' in l and not l.startswith('#')))
        subprocess.Popen(['node', 'dist/main.js'], cwd=HERE.parents[1] / 'services/education-api', env=env, stdout=open(env_file + '.restart.log', 'a'), stderr=subprocess.STDOUT)
        for _ in range(40):
            try: urllib.request.urlopen(f'{API}/health', timeout=2); break
            except Exception: time.sleep(1)
        s, b = submit('robot.home()', key='after-outage-' + uuid.uuid4().hex[:6]); j = wait(b['id'], {'COMPLETED'}, 40)
        offline_logged = 'offline' in open('/tmp/vista-edge-a8.log').read()
        record('API outage: agent backs off ("offline") and reconnects on its own', offline_logged and j['state'] == 'COMPLETED', {'offline_logged': offline_logged, 'after': j['state']})
        stop(a8)
    else:
        results.append({'test': 'API outage: agent reconnects', 'status': 'NOT_RUN', 'evidence': 'VISTA_E2E_API_ENV_FILE not set'})
    # ---- no secret leakage
    logs = ''.join(open(f'/tmp/vista-edge-{n}.log').read() for n in ('a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7') + (('a8',) if env_file else ()))
    pem = json.load(open(ident))['privateKeyPem'].split('\n')[1]
    record('No secrets in agent logs (private key, bearer tokens)', pem not in logs and 'vd1.' not in logs and 'Bearer' not in logs, f'checked {8 if env_file else 7} agent logs')
    # ---- not exercised
    results.append({'test': 'Hardware ownership conflict', 'status': 'BLOCKED', 'evidence': 'no physical path exists: mode=physical is rejected by the API and by a DB CHECK; hardware UNAVAILABLE'})
    results.append({'test': 'Expired approval / revoked approver', 'status': 'NOT_RUN', 'evidence': 'approval states are reserved for the physical path (not implemented)'})
    summary = {s: sum(r['status'] == s for r in results) for s in ('PASS', 'FAIL', 'BLOCKED', 'NOT_RUN')}
    json.dump({'at': time.strftime('%FT%TZ', time.gmtime()), 'summary': summary, 'results': results}, open(f'/tmp/vista-python-lab-e2e-evidence-{ENGINE}.json', 'w'), indent=1)
    print(summary); return 0 if summary['FAIL'] == 0 else 1


if __name__ == '__main__':
    try: rc = main()
    finally:
        for p in procs:
            if p.poll() is None: p.kill()
    sys.exit(rc)
