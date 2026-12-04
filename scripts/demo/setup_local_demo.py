#!/usr/bin/env python3
"""Prepare the LOCAL demo (disposable stack only): real password logins through the local IdP stand-in for the fixture demo accounts, a published Python assignment, and an
enrolled Edge device. Passwords are generated here and written ONLY to /tmp/vista-demo/accounts.json (mode 0600); they are never printed.
Refuses anything that is not the loopback disposable stack. Needs: scripts/local_integration_stack.sh up  and  VISTA_E2E_JWKS_PORT=54323 node web/robot-edu/tests/e2e/local-jwks-server.mjs"""
import json, os, secrets, subprocess, sys, urllib.request, uuid
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'edge/ubuntu-agent'))
from vista_edge import agent as A

IDP, API = 'http://127.0.0.1:54323', 'http://127.0.0.1:3001/api/v1'
FX = json.load(open('/tmp/vista-phase243-fixture-int.json')); U = FX['users']; ORG = FX['schoolId']
OUT = Path('/tmp/vista-demo'); OUT.mkdir(mode=0o700, exist_ok=True)
ROLES = {'student': 'Student', 'instructor': 'Instructor (robot.control)', 'schoolAdmin': 'School Admin', 'admin': 'System Admin'}

def psql(sql): return subprocess.run(['docker', 'exec', 'vista-int-pg', 'psql', '-U', 'vista_test', '-d', 'vista_test_int', '-Atc', sql], capture_output=True, text=True, check=True).stdout.strip()
def req(method, url, body=None, token=None):
    r = urllib.request.Request(url, data=None if body is None else json.dumps(body).encode(), method=method, headers={'Content-Type': 'application/json', **({'Authorization': f'Bearer {token}'} if token else {})})
    try:
        with urllib.request.urlopen(r, timeout=20) as x: return x.status, json.loads(x.read() or b'{}')
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b'{}')
def mint(sub): return json.load(urllib.request.urlopen(f'{IDP}/token?sub={sub}'))['access_token']

def main():
    accounts = {}
    for role, label in ROLES.items():
        email = U[role]['email']; pw = secrets.token_urlsafe(14)
        s, r = req('POST', f'{IDP}/auth/v1/admin/users', {'email': email, 'password': pw})
        if s == 422:  # already created by a previous run: reset the password instead
            users = req('GET', f'{IDP}/auth/v1/admin/users')[1]['users']; uid = next(u['id'] for u in users if u['email'] == email.lower())
            req('PUT', f'{IDP}/auth/v1/admin/users/{uid}', {'password': pw}); r = {'id': uid}
        psql(f"UPDATE public.users SET auth_user_id='{r['id']}' WHERE id='{U[role]['userId']}'")  # local disposable DB only
        accounts[role] = {'label': label, 'email': email, 'password': pw, 'authUserId': r['id']}
    (OUT / 'accounts.json').write_text(json.dumps(accounts, indent=1)); os.chmod(OUT / 'accounts.json', 0o600)
    teacher = mint(accounts['instructor']['authUserId']); admin = mint(accounts['schoolAdmin']['authUserId'])
    title = 'Python Lab — Demo assignment'
    existing = psql(f"select ca.id from public.learning_classroom_assignments ca join public.learning_assignments a on a.id=ca.assignment_id where a.title='{title}' and ca.classroom_id='{FX['classroomId']}' and ca.status='published' limit 1")
    if not existing:
        s, b = req('POST', f"{API}/classrooms/{FX['classroomId']}/assignments", {'lessonId': FX['lessonId'], 'title': title, 'instructions': 'Write a short Python program that moves the arm, run it in simulation, then submit the completed run.', 'language': 'python'}, teacher); assert s == 201, (s, b)
        s, r = req('PUT', f"{API}/classrooms/{FX['classroomId']}/assignments/{b['assignment_id']}/rubric", {'criteria': [{'title': 'Sequence', 'description': 'Correct order of moves', 'maxPoints': 6}, {'title': 'Safety', 'description': 'Stays within limits', 'maxPoints': 4}]}, teacher); assert s < 300, (s, r)
        s, r = req('POST', f"{API}/classrooms/{FX['classroomId']}/assignments/{b['assignment_id']}/publish", token=teacher); assert s < 300, (s, r)
    s, d = req('POST', f'{API}/education-admin/organizations/{ORG}/devices', {'name': 'demo-edge-' + uuid.uuid4().hex[:6], 'deviceKind': 'edge_runtime'}, admin); assert s in (200, 201), (s, d)
    ident = OUT / 'edge/device.json'
    if ident.exists(): ident.unlink()
    A.enroll(API, d['enrollmentCode'], str(ident))
    print(json.dumps({'accounts_file': str(OUT / 'accounts.json'), 'roles': {r: a['email'] for r, a in accounts.items()}, 'assignment': title, 'edge_identity': str(ident)}, indent=1))

if __name__ == '__main__':
    main()
