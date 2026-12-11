import json, os, subprocess, sys, urllib.request, urllib.error
API=os.environ['VISTA_E2E_API_BASE_URL']; JW='http://127.0.0.1:54323'; DB=os.environ['VISTA_E2E_ADMIN_DATABASE_URL']
FX=json.load(open(os.environ['VISTA_E2E_FIXTURE_FILE'])); U=FX['users']; CL=FX['classroomId']; ROBOT=FX['allocatedRobotId']
def psql(q): return subprocess.run(['psql',DB,'-Atq','-v','ON_ERROR_STOP=1','-c',q],capture_output=True,text=True,check=True).stdout.strip()
def tok(who): return json.load(urllib.request.urlopen(f"{JW}/token?sub={U[who]['authUserId']}"))['access_token']
def call(m,p,b=None,t=None):
    r=urllib.request.Request(API+p,method=m,data=json.dumps(b).encode() if b is not None else None,headers={'Content-Type':'application/json',**({'Authorization':'Bearer '+t} if t else {})})
    try:
        with urllib.request.urlopen(r) as x: return x.status,json.loads(x.read() or b'{}')
    except urllib.error.HTTPError as e:
        try: body=json.loads(e.read() or b'{}')
        except Exception: body={}
        return e.code,body
def sub(lang): return psql(f"select s.id from learning_submissions s join learning_assignment_attempts a on a.id=s.attempt_id join learning_classroom_assignments ca on ca.id=a.classroom_assignment_id where ca.classroom_id='{CL}' and s.submitted_workspace->>'language'='{lang}' order by s.submitted_at desc limit 1")
def open_session(minutes=30): return call('POST',f'/classrooms/{CL}/lab-sessions',{'robotId':ROBOT,'durationMinutes':minutes},tok('instructor'))
def approve(lang): s,b=call('POST',f'/submissions/{sub(lang)}/robot-executions',{'robotId':ROBOT},tok('instructor')); return s,b
def rows(): return psql("select id||'|'||state||'|'||physical||'|'||coalesce(result_code,'')||'|'||coalesce(steps_done::text,'')||'|'||coalesce(device_id::text,'') from python_robot_executions order by created_at")
if __name__=='__main__':
    c=sys.argv[1]
    if c=='session': print(open_session())
    elif c=='approve': print(json.dumps(approve(sys.argv[2])))
    elif c=='rows': print(rows())
    elif c=='stop-web': print(json.dumps(call('POST',f'/robot-executions/{sys.argv[2]}/stop',{},tok('instructor'))))
    elif c=='end-session': print(json.dumps(call('POST',f'/lab-sessions/{sys.argv[2]}/end',{},tok('instructor'))))
    elif c=='sessions': print(json.dumps(call('GET',f'/classrooms/{CL}/lab-sessions',t=tok('instructor'))[1])[:600])
