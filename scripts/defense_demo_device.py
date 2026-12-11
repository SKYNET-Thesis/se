#!/usr/bin/env python3
"""Defense demo: provision the Edge station of the demo school THROUGH the official device API, bound to the demo robot at registration
(POST /education-admin/organizations/:org/devices {robotId}), then enrol it with the Edge enrolment protocol. Idempotent: an existing,
non-revoked station is reused and nothing is duplicated. Test identities only; the identity file stays outside Git (0600).
Run with:  uv run --python 3.12 --with cryptography --with numpy python scripts/defense_demo_device.py <dataset.json> <identity.json> [--verify]
Disposable local stack only: the API must be loopback."""
import json, os, stat, subprocess, sys, urllib.error, urllib.request, uuid
from pathlib import Path

API = os.environ.get('VISTA_E2E_API_BASE_URL', 'http://127.0.0.1:3101/api/v1')
AUTH = f"http://127.0.0.1:{os.environ.get('VISTA_E2E_JWKS_PORT', '54323')}"
NAME = 'Demo Edge Station'
if '127.0.0.1' not in API: sys.exit('refusing: the API must be loopback')
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'edge/ubuntu-agent'))

def token(sub): return json.load(urllib.request.urlopen(f'{AUTH}/token?sub={sub}'))['access_token']
def call(method, path, body=None, tok=None):
    req = urllib.request.Request(API + path, method=method, data=None if body is None else json.dumps(body).encode(), headers={'Authorization': f'Bearer {tok}', 'Content-Type': 'application/json'})
    try:
        r = urllib.request.urlopen(req); return r.status, json.loads(r.read() or b'null')
    except urllib.error.HTTPError as e:
        try: return e.code, json.loads(e.read())
        except Exception: return e.code, None

def enroll(code, path):
    from vista_edge import agent as A
    Path(path).parent.mkdir(parents=True, exist_ok=True); A.enroll(API, code, path); os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)

def main():
    data = json.load(open(sys.argv[1])); identity = sys.argv[2]; verify = '--verify' in sys.argv
    org, robot, acc = data['identities']['school'], data['identities']['robotId'], data['identities']['accounts']
    sa = token(acc['schoolAdmin']['authUserId']); base = f'/education-admin/organizations/{org}/devices'
    s, devices = call('GET', base, tok=sa); assert s == 200, (s, devices)
    mine = [d for d in devices if d['name'] == NAME and d.get('status') != 'revoked']
    if mine:
        d = mine[0]; print('station exists', d['id'], 'robot bound:', d.get('robotId') == robot)
        assert d.get('robotId') == robot, 'existing station is bound to another robot'
        if not Path(identity).exists():
            s, r = call('POST', f"{base}/{d['id']}/rotate-credential", tok=sa); assert s in (200, 201), (s, r); enroll(r['enrollmentCode'], identity); print('re-enrolled (credential rotated)')
    else:
        s, r = call('POST', base, {'name': NAME, 'deviceKind': 'edge_runtime', 'robotId': robot}, sa); assert s in (200, 201), (s, r)
        enroll(r['enrollmentCode'], identity); print('station registered bound to the demo robot and enrolled', r['device']['id'])
    s, devices = call('GET', base, tok=sa); assert len([d for d in devices if d['name'] == NAME and d.get('status') != 'revoked']) == 1, 'duplicate station'
    print('PASS one non-revoked station, bound to robot', robot)
    if not verify: return
    ins, stu = token(acc['instructor']['authUserId']), token(acc['student1']['authUserId'])
    checks = []
    def chk(name, ok, ev): checks.append((name, ok)); print(('PASS ' if ok else 'FAIL ') + name, ev)
    s, r = call('POST', base, {'name': 'x-' + uuid.uuid4().hex[:5], 'deviceKind': 'edge_runtime', 'robotId': str(uuid.uuid4())}, sa); chk('wrong robot (not entitled to the school) refused', s == 404, s)
    other = subprocess.run(['psql', os.environ['VISTA_E2E_ADMIN_DATABASE_URL'], '-Atqc', "insert into robots(serial_no,name) values('OTHER-'||substr(gen_random_uuid()::text,1,6),'Unentitled rig') returning id"], capture_output=True, text=True).stdout.strip().split('\n')[0]
    s, r = call('POST', base, {'name': 'y-' + uuid.uuid4().hex[:5], 'deviceKind': 'edge_runtime', 'robotId': other}, sa); chk('a real robot the school is not entitled to is refused', s == 404, s)
    for who, t in (('instructor', ins), ('student', stu)):
        s, r = call('POST', base, {'name': 'z-' + uuid.uuid4().hex[:5], 'deviceKind': 'edge_runtime', 'robotId': robot}, t); chk(f'{who} cannot register a device', s in (403, 404), s)
    s, r = call('GET', f'/education-admin/organizations/{uuid.uuid4()}/devices', tok=sa); chk('school admin cannot list another school', s in (403, 404), s)
    s, r = call('POST', base, {'name': 'tmp-' + uuid.uuid4().hex[:5], 'deviceKind': 'edge_runtime', 'robotId': robot}, sa); tmp = r['device']['id']; tmpid = '/tmp/vista-demo-revoked-device.json'; enroll(r['enrollmentCode'], tmpid)
    s, r = call('POST', f'{base}/{tmp}/revoke', {'reason': 'verification'}, sa); chk('device revoked', s == 200, s)
    out = subprocess.run([sys.executable, '-m', 'vista_edge.robot_execution', '--identity', tmpid, '--list'], capture_output=True, text=True, cwd=str(Path(__file__).resolve().parents[1] / 'edge/ubuntu-agent'))
    chk('a revoked device sees no executions and cannot authenticate', '"executions": [{' not in out.stdout and (out.returncode != 0 or '"executions": []' in out.stdout), (out.returncode, out.stdout[:120], out.stderr[-120:]))
    os.remove(tmpid)
    sys.exit(0 if all(ok for _, ok in checks) else 1)

main()
