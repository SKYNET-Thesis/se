import json, os, sys, urllib.request
sys.path.insert(0, '/home/quangduc/Code/vista/se-rel1/edge/ubuntu-agent')
from vista_edge import agent as A
API = 'http://127.0.0.1:3101/api/v1'; PROXY = 'http://127.0.0.1:3102/api/v1'; FX = json.load(open('/tmp/vista-phase243-fixture-qa2.json'))
t = json.load(urllib.request.urlopen(f"http://127.0.0.1:54323/token?sub={FX['users']['schoolAdmin']['authUserId']}"))['access_token']
name, path, base = sys.argv[1], sys.argv[2], sys.argv[3]
r = urllib.request.Request(f"{API}/education-admin/organizations/{FX['organizationId']}/devices", method='POST', data=json.dumps({'name': name, 'deviceKind': 'edge_runtime'}).encode(), headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + t})
d = json.load(urllib.request.urlopen(r)); os.makedirs(os.path.dirname(path), exist_ok=True)
A.enroll(PROXY if base == 'proxy' else API, d['enrollmentCode'], path); os.chmod(path, 0o600); print('enrolled', name, d.get('id') or d.get('deviceId'))
