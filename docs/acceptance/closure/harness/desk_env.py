import json, os, subprocess, sys, urllib.request, uuid, pathlib
S=pathlib.Path(os.environ['QA2']); DB=os.environ['VISTA_E2E_ADMIN_DATABASE_URL']; JW='http://127.0.0.1:54323'
FX=json.load(open(os.environ['VISTA_E2E_FIXTURE_FILE'])); ORG=FX['organizationId']; OTHER=FX['otherSchoolId']
def psql(q): return subprocess.run(['psql',DB,'-Atq','-v','ON_ERROR_STOP=1','-c',q],capture_output=True,text=True,check=True).stdout.strip()
def post(url,b):
    r=urllib.request.Request(url,method='POST',data=json.dumps(b).encode(),headers={'Content-Type':'application/json'}); return json.load(urllib.request.urlopen(r))
roles={r.split('|')[0]:r.split('|')[1] for r in psql("select code||'|'||id from roles").splitlines()}
PW='qa2-disposable-pass'   # synthetic password of a synthetic account that exists only in this disposable stub + database
accounts={'operator':('school_admin',ORG),'operator_wrong_school':('school_admin',OTHER),'instructor_nocontrol':('instructor',ORG),'student':('student',ORG),'operator_b':('school_admin',ORG)}
out={}
for key,(role,org) in accounts.items():
    email=f'qa2-{key.replace("_","-")}@vista.test'
    u=post(JW+'/auth/v1/admin/users',{'email':email,'password':PW}); uid=str(uuid.uuid4())
    psql(f"insert into users(id,auth_user_id,email,full_name,signup_method,status) values('{uid}','{u['id']}','{email}','QA2 {key}','admin_created','active')")
    psql(f"insert into memberships(user_id,organization_id,role_id,status) values('{uid}','{org}','{roles[role]}','active')")
    out[key]={'email':email,'userId':uid,'authUserId':u['id'],'organizationId':org,'role':role}
# desktop edge device identity (own device, own org, never the Station's)
sys.path.insert(0,'/home/quangduc/Code/vista/se-closure/edge/ubuntu-agent')
out['PW']=PW
json.dump(out,open(S/'desk_accounts.json','w'),indent=1); print(json.dumps({k:(v['email'],v['role']) for k,v in out.items() if k!='PW'}))
