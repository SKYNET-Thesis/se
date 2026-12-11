"""Backend lifecycle on the REAL API/DB with the real device signing: session end before claim, session end while claimed, explicit FAILED result, result delivery, wrong-device result."""
import json, os, sys
sys.path.insert(0, '/home/quangduc/Code/vista/se-closure/edge/ubuntu-agent')
from vista_edge import agent as A
import qa_api as Q
S = os.environ['QA2']; sa = A.Session(A.Identity(S + '/desk/ident/device-A.json')); sb = A.Session(A.Identity(S + '/desk/ident/device-B.json'))
P = '/devices/me/robot-executions'
def ev(**k): print('EVIDENCE', json.dumps(k))
def c(sx, m, p, b=None):
    try: return 200, sx.call(m, P + p, b)
    except Exception as e: return getattr(e, 'status', getattr(e, 'code', '?')), str(e)[:100]
def clear(): Q.psql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')")
def sess_id(): return Q.psql("select id from classroom_lab_sessions where state='active' order by created_at desc limit 1")
def db(i): return Q.psql(f"select state||'|'||coalesce(result_code,'-')||'|'||coalesce(steps_done::text,'-') from python_robot_executions where id='{i}'")
clear(); Q.call('POST', f'/classrooms/{Q.CL}/lab-sessions', {'robotId': Q.ROBOT, 'durationMinutes': 30}, Q.tok('instructor'))
# L1 session ended before claim
s, b = Q.approve('blockly'); i = b['id']; Q.call('POST', f'/lab-sessions/{sess_id()}/end', {}, Q.tok('instructor'))
st, r = c(sa, 'POST', f'/{i}/claim'); ev(step='L1 Lab Session ended before claim -> claim', status=st, resp=str(r)[:100], db=db(i)); clear()
# L2 session ended while claimed/running
Q.open_session(); s, b = Q.approve('python'); i = b['id']; st, r = c(sa, 'POST', f'/{i}/claim'); ev(step='L2 claim', status=st)
Q.call('POST', f'/lab-sessions/{sess_id()}/end', {}, Q.tok('instructor'))
st, r = c(sa, 'POST', f'/{i}/heartbeat'); ev(step='L2 heartbeat after Lab Session ended', status=st, resp=r, db=db(i))
st, r = c(sa, 'POST', f'/{i}/result', {'state': 'STOPPED', 'code': 'STOP_REQUESTED', 'stepsDone': 1, 'engine': 'fake-follower', 'physical': False}); ev(step='L2 result STOPPED', status=st, resp=str(r)[:80], db=db(i)); clear()
# L3 fake execution error reported by the device: FAILED, never COMPLETED
Q.open_session(); s, b = Q.approve('blockly'); i = b['id']; c(sa, 'POST', f'/{i}/claim')
st, r = c(sa, 'POST', f'/{i}/result', {'state': 'FAILED', 'code': 'FAKE_FOLLOWER_FAULT', 'stepsDone': 2, 'engine': 'fake-follower', 'physical': False}); ev(step='L3 fake execution error', status=st, db=db(i))
st, r = c(sa, 'POST', f'/{i}/result', {'state': 'COMPLETED', 'stepsDone': 5, 'engine': 'fake-follower', 'physical': False}); ev(step='L3 late COMPLETED after FAILED (first result wins)', status=st, db=db(i)); clear()
# L4 result from the wrong device is refused and does not change state
Q.open_session(); s, b = Q.approve('blockly'); i = b['id']; c(sa, 'POST', f'/{i}/claim')
st, r = c(sb, 'POST', f'/{i}/result', {'state': 'COMPLETED', 'stepsDone': 5, 'engine': 'fake-follower', 'physical': False}); ev(step='L4 wrong device result', status=st, db=db(i)); clear()
# L5 physical result without commissioning claim: a physical=true result from a fake-approved execution must be refused
Q.open_session(); s, b = Q.approve('blockly'); i = b['id']; c(sa, 'POST', f'/{i}/claim')
st, r = c(sa, 'POST', f'/{i}/result', {'state': 'COMPLETED', 'stepsDone': 5, 'engine': 'so101-follower', 'physical': True}); ev(step='L5 physical=true result on a fake-follower approval', status=st, resp=str(r)[:80], db=db(i)); clear()
