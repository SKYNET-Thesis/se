"""F-B extra: heartbeat of a CLAIMANT whose binding changed after the claim (fixture: robot_devices.robot_id updated directly, labelled as fixture)."""
import json, os, sys
sys.path.insert(0, '/home/quangduc/Code/vista/se-closure/edge/ubuntu-agent')
from vista_edge import agent as A
import qa_api as Q
S = os.environ['QA2']; DEV = json.load(open(S + '/desk_devices.json')); FX = Q.FX
sa = A.Session(A.Identity(S + '/desk/ident/device-A.json'))
Q.psql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')")
s, b = Q.approve('python'); xid = b['id']
p = '/devices/me/robot-executions'
print('EVIDENCE', json.dumps({'step': 'claim A', 'state': sa.call('POST', f'{p}/{xid}/claim')['state']}))
print('EVIDENCE', json.dumps({'step': 'heartbeat bound', 'resp': sa.call('POST', f'{p}/{xid}/heartbeat')}))
Q.psql(f"update robot_devices set robot_id='{FX['replacementRobotId']}' where id='{DEV['desktop_A']}'")   # FIXTURE: re-bind after claim
try: r = sa.call('POST', f'{p}/{xid}/heartbeat')
except Exception as e: r = str(e)[:100]
print('EVIDENCE', json.dumps({'step': 'heartbeat after device re-bound to another robot (FIXTURE)', 'resp': r}))
Q.psql(f"update robot_devices set robot_id='{FX['allocatedRobotId']}' where id='{DEV['desktop_A']}'")
print('EVIDENCE', json.dumps({'step': 'db', 'row': Q.psql(f"select state from python_robot_executions where id='{xid}'")}))
Q.psql("update python_robot_executions set state='CANCELLED', finished_at=now() where state in ('APPROVED','CLAIMED','RUNNING')")
