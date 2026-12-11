import json, os, subprocess, sys, urllib.request, uuid
API=os.environ['VISTA_E2E_API_BASE_URL']; JW='http://127.0.0.1:54323'; DB=os.environ['VISTA_E2E_ADMIN_DATABASE_URL']
FX=json.load(open(os.environ['VISTA_E2E_FIXTURE_FILE'])); U=FX['users']; CL=FX['classroomId']
def psql(q): return subprocess.run(['psql',DB,'-Atq','-v','ON_ERROR_STOP=1','-c',q],capture_output=True,text=True,check=True).stdout.strip()
def tok(who): return json.load(urllib.request.urlopen(f"{JW}/token?sub={U[who]['authUserId']}"))['access_token']
def call(m,p,b=None,t=None):
    r=urllib.request.Request(API+p,method=m,data=json.dumps(b).encode() if b is not None else None,headers={'Content-Type':'application/json',**({'Authorization':'Bearer '+t} if t else {})})
    try:
        with urllib.request.urlopen(r) as x: return x.status,json.loads(x.read() or b'{}')
    except urllib.error.HTTPError as e: return e.code,json.loads(e.read() or b'{}')
env={**os.environ,'VISTA_TEST_DATABASE_NAME':'vista_test_qa1','VISTA_TEST_DATABASE_PORT':'55631','VISTA_DATABASE_PROJECT_REF':'qa1-local','SUPABASE_URL':'http://127.0.0.1:54323',
 'VISTA_SEED_ADMIN_USER_ID':U['admin']['userId'],'VISTA_SEED_DELIVER_CLASSROOM_ID':CL,'LEARNING_MEDIA_S3_ENDPOINT':'http://127.0.0.1:59631','LEARNING_MEDIA_BUCKET':'vista-wf03-e2e-qa1','AWS_REGION':'us-east-1'}
for k in ('DATABASE_URL',): env.pop(k,None)
for i in (1,2):
    out=subprocess.run(['node','dist/scripts/seed-practical-demo.js'],cwd='services/education-api',env=env,capture_output=True,text=True); print('seed',i,out.returncode,out.stdout[-200:].strip().replace('\n',' '),out.stderr[-200:])
demo=psql("select id from learning_courses where title like 'Introduction to Robotics Programming%'"); print('demo course',demo)
psql(f"""with o as (insert into learning_course_offerings(course_id,organization_id,code,title,status,created_by) select '{demo}',organization_id,'QA1-DEMO-OFFERING','QA1 SO-101 Demo Offering','active',created_by from learning_course_offerings where id=(select offering_id from learning_classrooms where id='{CL}') returning id)
update learning_classrooms set offering_id=(select id from o) where id='{CL}';
insert into learning_enrollments(course_id,learner_user_id,status,offering_id,classroom_id) select o.course_id,'{U['student']['userId']}','active',o.id,'{CL}' from learning_course_offerings o where code='QA1-DEMO-OFFERING';""")
t=tok('instructor')
rows=psql(f"select ca.assignment_id||'|'||a.title from learning_classroom_assignments ca join learning_assignments a on a.id=ca.assignment_id where ca.classroom_id='{CL}' and ca.status<>'published' and a.title ~ '^(Blockly|Python) '").splitlines()
for r in rows:
    aid,title=r.split('|',1); s,b=call('POST',f'/classrooms/{CL}/assignments/{aid}/publish',{},t); print('publish',title[:40],s)
# Operator permission: robot.control is NOT seeded by the repo; this disposable DB grants it to school_admin ONLY (instructor stays without it = negative case).
psql("insert into permissions(code) values('robot.control') on conflict(code) do nothing")
psql("insert into role_permissions(role_id,permission_id) select r.id,p.id from roles r, permissions p where r.code='school_admin' and p.code='robot.control' on conflict do nothing")
print('robot.control ->', psql("select string_agg(r.code,',') from role_permissions rp join roles r on r.id=rp.role_id join permissions p on p.id=rp.permission_id where p.code='robot.control'"))
