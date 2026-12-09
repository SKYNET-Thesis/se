import json,os,sys,urllib.request
sys.path.insert(0,'edge/ubuntu-agent')
from vista_edge import agent as A
API=os.environ['VISTA_E2E_API_BASE_URL']; FX=json.load(open(os.environ['VISTA_E2E_FIXTURE_FILE']))
t=json.load(urllib.request.urlopen(f"http://127.0.0.1:54323/token?sub={FX['users']['schoolAdmin']['authUserId']}"))['access_token']
name,path=sys.argv[1],sys.argv[2]
r=urllib.request.Request(f"{API}/education-admin/organizations/{FX['organizationId']}/devices",method='POST',data=json.dumps({'name':name,'deviceKind':'edge_runtime'}).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+t})
d=json.load(urllib.request.urlopen(r)); os.makedirs(os.path.dirname(path),exist_ok=True)
A.enroll(API,d['enrollmentCode'],path); os.chmod(path,0o600); print('enrolled',name,{k:v for k,v in d.items() if k in('id','deviceId')})
