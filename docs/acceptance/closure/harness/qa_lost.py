"""DEVICE_LOST: a claimed execution whose device stops heartbeating is failed by the server sweep; a late result must not become COMPLETED."""
import json, os, sys, time
sys.path.insert(0, '/home/quangduc/Code/vista/se-closure/edge/ubuntu-agent')
from vista_edge import agent as A
import qa_api as Q
S = os.environ['QA2']; sa = A.Session(A.Identity(S + '/desk/ident/device-A.json')); P = '/devices/me/robot-executions'
def ev(**k): print('EVIDENCE', json.dumps(k), flush=True)
Q.psql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')"); Q.open_session()
s, b = Q.approve('python'); i = b['id']; sa.call('POST', f'{P}/{i}/claim'); sa.call('POST', f'{P}/{i}/heartbeat'); ev(step='claimed+1 heartbeat', db=Q.psql(f"select state from python_robot_executions where id='{i}'"))
time.sleep(200); sa.call('GET', P)   # any device read runs the sweep
ev(step='after 200 s of silence', db=Q.psql(f"select state||'|'||coalesce(result_code,'-') from python_robot_executions where id='{i}'"))
try: r = sa.call('POST', f'{P}/{i}/result', {'state': 'COMPLETED', 'stepsDone': 4, 'engine': 'fake-follower', 'physical': False}); ev(step='late COMPLETED', resp=str(r)[:80])
except Exception as e: ev(step='late COMPLETED refused', err=str(e)[:80])
ev(step='final', db=Q.psql(f"select state||'|'||coalesce(result_code,'-') from python_robot_executions where id='{i}'"))
