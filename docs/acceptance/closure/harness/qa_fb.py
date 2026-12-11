"""F-B on the REAL Education API + PostgreSQL: devices (real signed identities) x pending / claim / heartbeat. Every row prints EVIDENCE."""
import json, os, sys, time
sys.path.insert(0, '/home/quangduc/Code/vista/se-closure/edge/ubuntu-agent')
from vista_edge import agent as A
import qa_api as Q
S = os.environ['QA2']; D = S + '/desk'; DEV = json.load(open(S + '/desk_devices.json'))
def sess(path): return A.Session(A.Identity(path))
def dev_call(sx, m, p, b=None):
    try: return 200, sx.call(m, '/devices/me/robot-executions' + p, b)
    except Exception as e: return getattr(e, 'status', getattr(e, 'code', str(e)[:60])), str(e)[:120]
def ev(**k): print('EVIDENCE', json.dumps(k))
ident = {n: D + f'/ident/device-{n}.json' for n in ('A', 'B', 'unbound', 'otherschool')}
sess_ = {n: sess(p) for n, p in ident.items()}
Q.psql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')")
s, b = Q.approve('blockly'); xid = b['id']; ev(step='approved', status=s, id=xid, robot=b['robotId'][:8])
def pending_ids(n):
    st, r = dev_call(sess_[n], 'GET', ''); return (st, [e['id'] for e in r.get('executions', [])] if isinstance(r, dict) else r)
for n, expect in (('A', True), ('B', False), ('unbound', False), ('otherschool', False)):
    st, ids = pending_ids(n); ev(step='F-B pending', device=n, status=st, sees=xid in ids if isinstance(ids, list) else None, expected_sees=expect, ok=(xid in ids if isinstance(ids, list) else False) == expect)
for n in ('B', 'unbound', 'otherschool'):
    st, r = dev_call(sess_[n], 'POST', f'/{xid}/claim'); ev(step='F-B claim DENIED', device=n, status=st, ok=st in (403, 404), detail=str(r)[:80])
    st, r = dev_call(sess_[n], 'POST', f'/{xid}/heartbeat'); ev(step='F-B heartbeat wrong device', device=n, status=st, stop=(r.get('stop') if isinstance(r, dict) else None), detail=str(r)[:80])
# revoked / suspended device A: cannot even authenticate
did = DEV['desktop_A']
for status in ('suspended', 'revoked'):
    Q.psql(f"update robot_devices set status='{status}' where id='{did}'"); sa = sess(ident['A'])
    st, r = dev_call(sa, 'GET', ''); ev(step='F-B device ' + status, status=st, ok=st == 401 or st == 403, detail=str(r)[:80])
Q.psql(f"update robot_devices set status='active' where id='{did}'")
# valid claim by A, then second claim by A and by others
sa = sess(ident['A']); st, r = dev_call(sa, 'POST', f'/{xid}/claim'); ev(step='F-B claim A', status=st, ok=st == 200, state=(r.get('state') if isinstance(r, dict) else None))
st, r = dev_call(sa, 'POST', f'/{xid}/claim'); ev(step='F-B duplicate claim (same device)', status=st, ok=st != 200, detail=str(r)[:80])
st, r = dev_call(sess_['B'], 'POST', f'/{xid}/claim'); ev(step='F-B second device claim', status=st, ok=st in (403, 404, 409), detail=str(r)[:80])
st, r = dev_call(sa, 'POST', f'/{xid}/heartbeat'); ev(step='F-B heartbeat claimant A', status=st, stop=(r.get('stop') if isinstance(r, dict) else None))
st, r = dev_call(sess_['B'], 'POST', f'/{xid}/heartbeat'); ev(step='F-B heartbeat wrong device after claim', status=st, stop=(r.get('stop') if isinstance(r, dict) else None), detail=str(r)[:80])
print('db', Q.psql(f"select state||'|'||device_id from python_robot_executions where id='{xid}'"))
Q.psql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')")
