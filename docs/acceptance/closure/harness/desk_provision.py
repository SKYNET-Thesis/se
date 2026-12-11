"""Builds the disposable Desktop Station profile (userData, HOME) and the fake Edge identities for QA-1 rerun. Fake serials, fake calibration, NO commissioning, no serial port."""
import hashlib, json, os, pathlib, sys, urllib.request
sys.path.insert(0, '/home/quangduc/Code/vista/se-closure/edge/ubuntu-agent')
from vista_edge import agent as A
S = pathlib.Path(os.environ['QA2']); D = S / 'desk'; API = os.environ['VISTA_E2E_API_BASE_URL']
FX = json.load(open(os.environ['VISTA_E2E_FIXTURE_FILE'])); U = FX['users']; ORG = FX['organizationId']; OTHER = FX['otherSchoolId']
def tok(who): return json.load(urllib.request.urlopen(f"http://127.0.0.1:54323/token?sub={U[who]['authUserId']}"))['access_token']
def call(m, p, b=None, t=None):
    r = urllib.request.Request(API + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers={'Content-Type': 'application/json', **({'Authorization': 'Bearer ' + t} if t else {})})
    return json.load(urllib.request.urlopen(r))
def device(name, org, admin, robot, path):
    body = {'name': name, 'deviceKind': 'edge_runtime', **({'robotId': robot} if robot else {})}
    d = call('POST', f'/education-admin/organizations/{org}/devices', body, tok(admin)); path.parent.mkdir(parents=True, exist_ok=True)
    A.enroll(API, d['enrollmentCode'], str(path)); os.chmod(path, 0o600); return json.load(open(path))['deviceId']
ids = {
  'desktop_A': device('qa2-desktop-station-A', ORG, 'schoolAdmin', FX['allocatedRobotId'], D / 'ident' / 'device-A.json'),
  'device_B_other_robot': device('qa2-device-B', ORG, 'schoolAdmin', FX['replacementRobotId'], D / 'ident' / 'device-B.json'),
  'device_unbound': device('qa2-device-unbound', ORG, 'schoolAdmin', None, D / 'ident' / 'device-unbound.json'),
  'device_other_school': device('qa2-device-otherschool', OTHER, 'otherSchoolAdmin', FX['foreignRobotId'], D / 'ident' / 'device-otherschool.json'),
}
ud = D / 'userdata'; (ud).mkdir(parents=True, exist_ok=True); (D / 'home').mkdir(exist_ok=True); (D / 'shots').mkdir(exist_ok=True)
JOINTS = ['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll', 'gripper']
cal = {n: {'id': i + 1, 'drive_mode': 0, 'homing_offset': 10 * i, 'range_min': 800, 'range_max': 3200} for i, n in enumerate(JOINTS)}
def cal_file(side, name):
    p = D / 'calibration' / side / name; p.parent.mkdir(parents=True, exist_ok=True); p.write_text(json.dumps(cal)); return p
fcal, lcal = cal_file('so_follower', 'fake_follower.json'), cal_file('so_leader', 'fake_leader.json')
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
side = lambda serial, f: {'usbSerial': serial, 'acceptedConfigNames': [f.name], 'calibrationDir': str(f.parent), 'calibrationSha256': sha(f)}
agent_dir = '/home/quangduc/Code/vista/se-closure/edge/ubuntu-agent'
(ud / 'execution.json').write_text(json.dumps({'agentDir': agent_dir, 'python': str(S.parent / 'edgevenv' / 'bin' / 'python'), 'identity': str(D / 'ident' / 'device-A.json'), 'boundRobotId': FX['allocatedRobotId']}))
(ud / 'so101-pair.json').write_text(json.dumps({'schema': 'vista.so101.pair.v1', 'pairId': 'so101-pair', 'operatorOrganizationId': ORG, 'leader': side('FAKELEADER0001', lcal), 'follower': side('FAKEFOLLOWER01', fcal)}))
json.dump(ids, open(S / 'desk_devices.json', 'w'), indent=1); print(json.dumps(ids))
