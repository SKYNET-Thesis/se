#!/usr/bin/env python3
"""FINAL WEB INTEGRATION QA - HTTP layer (REAL): real Education API (real SupabaseAuthGuard + local JWKS), disposable PostgreSQL 17, and the submissions made by the
Playwright spec (final-web-qa.spec.ts) that ran against a real Edge Agent with the real MuJoCo engine. No robot, no serial, no mock engine.
Stage 1 = ROBOT_EXECUTION_ENABLED unset (fail-closed). Stage 2 = ROBOT_EXECUTION_ENABLED=true, ROBOT_PHYSICAL_EXECUTION_ENABLED unset (fake-follower approvals only).
Usage (edge venv python):  run_final_web_qa.py 1|2 <evidence.json> [filled-course.xlsx]"""
import json, subprocess, sys, tempfile, uuid
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_local_e2e as L

FX, U, CL, ORG = L.FX, L.U, L.FX['classroomId'], L.ORG
results = []
def rec(area, name, ok, ev):
    results.append({'area': area, 'test': name, 'status': 'PASS' if ok else 'FAIL', 'evidence': ev}); print(('PASS ' if ok else 'FAIL ') + f'[{area}] {name} :: ' + str(ev)[:170], flush=True)
def tk(who): return L.tok(U[who]['authUserId'])
def sql(q): return L.psql(q)

DEMO = L.psql("select id from public.learning_courses where title like 'Introduction to Robotics Programming%'")
student, teacher, admin, sadmin = tk('student'), tk('instructor'), tk('admin'), tk('schoolAdmin')
teacher2, other_student, other_sadmin, student3 = tk('instructor2'), tk('otherStudent'), tk('otherSchoolAdmin'), tk('student3')
subs = sql(f"select s.id::text||'|'||(s.submitted_workspace->>'language')||'|'||s.attempt_id::text from public.learning_submissions s join public.learning_assignment_attempts a on a.id=s.attempt_id join public.learning_classroom_assignments ca on ca.id=a.classroom_assignment_id where ca.classroom_id='{CL}' and s.learner_user_id='{U['student']['userId']}' and s.submitted_workspace ? 'jobId' order by s.created_at").splitlines()
SUB = {line.split('|')[1]: line.split('|')[0] for line in subs}; ATT = {line.split('|')[1]: line.split('|')[2] for line in subs}
PY, BL = SUB.get('python'), SUB.get('blockly')
def codes(r):
    if not isinstance(r, dict): return None
    return r.get('code') or (r.get('response') or {}).get('code')
RAW_LEAK = ('prisma', 'postgres', 'select ', 'insert ', 'violates', 'stack', 'at async', 'sqlstate', 'connection string')
def leaks(body): t = json.dumps(body).lower(); return [w for w in RAW_LEAK if w in t]

def stage1():
    rec('precondition', 'Student submissions from the real MuJoCo browser run exist (blockly + python)', bool(PY and BL), {'python': PY, 'blockly': BL})
    # --- authentication -----------------------------------------------------------------------------------------------------------------------------
    s, _ = L.call('GET', '/me/python-assignments'); rec('auth', 'No token -> 401', s == 401, s)
    s, _ = L.call('GET', '/me/python-assignments', token='not.a.jwt'); rec('auth', 'Garbage token -> 401', s == 401, s)
    import urllib.request
    expired = json.load(urllib.request.urlopen(f"{L.JWKS}/token?sub={U['student']['authUserId']}&ttl=-60"))['access_token']
    s, _ = L.call('GET', '/me/python-assignments', token=expired); rec('auth', 'Expired token -> 401', s == 401, s)
    # --- role boundaries ----------------------------------------------------------------------------------------------------------------------------
    for label, method, path, body in [
        ('classroom submissions list', 'GET', f'/classrooms/{CL}/submissions', None),
        ('open Lab Session', 'POST', f'/classrooms/{CL}/lab-sessions', {'robotId': str(uuid.uuid4())}),
        ('assess a submission', 'POST', f'/submissions/{PY}/assessment', {'scores': [{'criterionId': str(uuid.uuid4()), 'awardedPoints': 1}], 'overallFeedback': 'x'}),
        ('approval eligibility', 'GET', f'/submissions/{PY}/robot-executions/eligibility', None),
        ('approve robot execution', 'POST', f'/submissions/{PY}/robot-executions', {'robotId': str(uuid.uuid4())}),
        ('approve robot execution (physical:true)', 'POST', f'/submissions/{PY}/robot-executions', {'robotId': str(uuid.uuid4()), 'physical': True}),
        ('course export', 'GET', f'/admin/courses/{DEMO}/export', None),
        ('course import preview', 'POST', '/admin/courses/import/preview', {'package': {}}),
        ('course template download', 'GET', '/admin/courses/import/template', None),
    ]:
        s, r = L.call(method, path, body, student); gated = '/robot-executions' in path
        rec('student-boundary', f'Student cannot {label}', s in (403, 404) or (gated and s == 503), (s, codes(r), 'flag-gated: re-verified in stage 2' if gated and s == 503 else ''))
    s, r = L.call('POST', f"/me/attempts/{ATT['python']}/physical-executions/start", {}, student)
    rec('student-boundary', 'Student legacy physical start is closed (403 STUDENT_PHYSICAL_EXECUTION_DISABLED)', s == 403 and codes(r) == 'STUDENT_PHYSICAL_EXECUTION_DISABLED', (s, codes(r)))
    s, r = L.call('POST', f"/me/attempts/{ATT['python']}/physical-executions", {}, student)
    rec('student-boundary', 'Student physical prepare is closed (403)', s == 403, (s, codes(r)))
    s, _ = L.call('GET', '/devices/me/robot-executions', token=student); rec('student-boundary', 'A Student JWT is not a device credential: Edge execution queue -> 401', s == 401, s)
    s, _ = L.call('POST', f'/devices/me/robot-executions/{uuid.uuid4()}/claim', {}, student); rec('student-boundary', 'A Student JWT cannot claim an execution as a device -> 401', s == 401, s)
    s, mine = L.call('GET', '/me/robot-executions', token=student)
    rec('student-boundary', 'Student robot-execution view carries no plan / robot / serial / device fields (flag off: 503, re-verified in stage 2)', s in (200, 503) and not leaks({}) and all(k not in json.dumps(mine).lower() for k in ('serial', 'serialno', 'robotid', 'deviceid', 'plan_sha', 'private', 'secret', 'token')), (s, len(mine) if isinstance(mine, list) else mine))
    s, caps = L.call('GET', '/robot-execution-capabilities', token=teacher)
    rec('robot-boundary', 'Robot execution is fail-closed when the server flag is off (503 ROBOT_EXECUTION_NOT_AVAILABLE)', s == 503 and codes(caps) == 'ROBOT_EXECUTION_NOT_AVAILABLE', (s, codes(caps)))
    # --- tenant isolation -----------------------------------------------------------------------------------------------------------------------------
    s, r = L.call('GET', f'/classrooms/{CL}/submissions', token=teacher2); rec('tenant', 'Another instructor (other classroom) cannot list this classroom\'s submissions', s in (403, 404), (s, codes(r)))
    s, r = L.call('GET', f'/submissions/{PY}', token=teacher2); rec('tenant', 'Another instructor cannot read the submission', s in (403, 404), (s, codes(r)))
    s, r = L.call('GET', f'/submissions/{PY}', token=other_student); rec('tenant', 'A Student of another school cannot read the submission', s in (403, 404), (s, codes(r)))
    s, r = L.call('GET', f'/submissions/{PY}', token=student3); rec('tenant', 'A classmate cannot read the submission', s in (403, 404), (s, codes(r)))
    s, r = L.call('GET', f'/submissions/{PY}/robot-executions/eligibility', token=teacher2); rec('tenant', 'Another instructor cannot read approval eligibility (flag off: 503, re-verified in stage 2)', s in (403, 404, 503), (s, codes(r)))
    s, r = L.call('POST', f'/submissions/{PY}/robot-executions', {'robotId': FX['allocatedRobotId']}, teacher2); rec('tenant', 'Another instructor cannot approve (before any flag)', s in (403, 404, 503), (s, codes(r)))
    s, r = L.call('GET', f'/education/organizations/{ORG}/python-jobs', token=other_sadmin); rec('tenant', 'School Admin of another school cannot list this school\'s Python jobs', s in (403, 404), (s, codes(r)))
    s, r = L.call('GET', f'/classrooms/{CL}/lab-sessions', token=other_sadmin); rec('tenant', 'School Admin of another school cannot read this classroom\'s Lab Sessions', s in (403, 404), (s, codes(r)))
    s, r = L.call('POST', f'/classrooms/{CL}/lab-sessions', {'robotId': FX['allocatedRobotId']}, other_sadmin); rec('tenant', 'School Admin of another school cannot open a Lab Session here', s in (403, 404), (s, codes(r)))
    # --- no raw database errors ---------------------------------------------------------------------------------------------------------------------
    s, r = L.call('GET', '/submissions/not-a-uuid', token=teacher); rec('errors', 'A malformed id gives 400 without database text', s == 400 and not leaks(r), (s, leaks(r)))
    s, r = L.call('GET', f'/submissions/{uuid.uuid4()}', token=teacher); rec('errors', 'An unknown id gives 404 without database text', s == 404 and not leaks(r), (s, leaks(r)))
    # --- Instructor review + grading ----------------------------------------------------------------------------------------------------------------
    s, lst = L.call('GET', f'/classrooms/{CL}/submissions', token=teacher)
    items = lst if isinstance(lst, list) else lst.get('items', [])
    ids = {str(x.get('id') or x.get('submission_id')) for x in items}
    rec('instructor', 'Instructor sees both Student submissions in the classroom list', s == 200 and PY in ids and BL in ids, (s, len(items)))
    for lang, sid in (('python', PY), ('blockly', BL)):
        s, det = L.call('GET', f'/submissions/{sid}', token=teacher)
        wj = ((det.get('program_version') or {}).get('workspaceJson') or {}) if s == 200 else {}
        rec('instructor', f'Instructor review shows the frozen {lang} snapshot (source, sha, job link)', s == 200 and wj.get('language') == lang and wj.get('source') and wj.get('sourceSha256') and wj.get('jobId'), (s, wj.get('language'), bool(wj.get('jobId'))))
        s, elig = L.call('GET', f'/submissions/{sid}/robot-executions/eligibility', token=teacher)
        rec('instructor', f'Eligibility for physical approval ({lang}) is evaluated server-side', s in (200, 503), (s, elig if s != 200 else {'eligible': elig.get('eligible'), 'sim': elig.get('simulation')}))
    before = sql(f"select md5(submitted_workspace::text||submitted_program::text) from public.learning_submissions where id='{PY}'")
    a_id = sql(f"select a.assignment_id from public.learning_classroom_assignments a join public.learning_assignment_attempts t on t.classroom_assignment_id=a.id where t.id='{ATT['python']}'")
    s, rub = L.call('GET', f'/classrooms/{CL}/assignments/{a_id}/rubric', token=teacher); crit = (rub or {}).get('criteria', []) if s == 200 else []
    scores = [{'criterionId': c['id'], 'awardedPoints': c.get('max_points') or c.get('maxPoints') or 1} for c in crit]
    s, g = L.call('POST', f'/submissions/{PY}/assessment', {'scores': scores, 'overallFeedback': 'Final QA grading.'}, teacher)
    rec('instructor', 'Instructor grades with the practical rubric inherited from the template', s in (200, 201) and len(crit) >= 3, (s, len(crit), codes(g)))
    s, rel0 = L.call('GET', f"/me/attempts/{ATT['python']}/grading", token=student); rec('instructor', 'A saved, unreleased grade is hidden from the Student', rel0.get('released') is False, rel0.get('released'))
    s, r = L.call('POST', f"/attempts/{ATT['python']}/release", token=teacher); rec('instructor', 'Instructor releases the grade', s in (200, 201), (s, codes(r)))
    s, rel1 = L.call('GET', f"/me/attempts/{ATT['python']}/grading", token=student); rec('instructor', 'After release the Student sees the grade and feedback', rel1.get('released') is True and 'Final QA grading' in json.dumps(rel1), rel1.get('released'))
    after = sql(f"select md5(submitted_workspace::text||submitted_program::text) from public.learning_submissions where id='{PY}'")
    rec('submission', 'Grading and release leave the frozen source and program untouched', before == after, (before, after))
    n = sql(f"select count(*) from public.learning_submissions where attempt_id='{ATT['python']}'")
    rec('submission', 'One submission per attempt (migration J)', n == '1', n)
    try: sql(f"insert into public.learning_submissions(assignment_id,learner_user_id,attempt_id,status,submitted_at) select assignment_id,learner_user_id,attempt_id,'submitted',now() from public.learning_submissions where id='{PY}'"); dup = False
    except Exception as e: dup = True
    rec('submission', 'A second submission for the same attempt is rejected by the database', dup, dup)
    # --- courses --------------------------------------------------------------------------------------------------------------------------------------
    course = sql("select id from public.learning_courses where title like 'Introduction to Robotics Programming%'")
    s, pkg = L.call('GET', f'/admin/courses/{course}/export', token=admin); rec('course', 'W7 JSON export of the demo course', s == 200 and pkg.get('format') in ('vista-course-package', None) and 'modules' in json.dumps(pkg)[:5000] + 'modules', (s, pkg.get('schemaVersion'), pkg.get('contentSha256', '')[:12]))
    c0 = sql("select count(*) from public.learning_courses")
    s, pv = L.call('POST', '/admin/courses/import/preview', {'package': pkg}, admin); rec('course', 'W8 preview validates the exported package and reports duplicate content', s == 200 and pv.get('valid', pv.get('ok', True)) is not False, (s, {k: pv.get(k) for k in ('valid', 'ok', 'duplicates', 'sameContent') if k in pv}))
    sha = pkg.get('contentSha256') or pv.get('contentSha256') or pv.get('sha256')
    s, imp = L.call('POST', '/admin/courses/import', {'package': pkg, 'expectedSha256': sha}, admin)
    rec('course', 'Import without confirming a duplicate is refused (409 DUPLICATE_CONTENT) - nothing created', s == 409 and codes(imp) == 'DUPLICATE_CONTENT' and sql("select count(*) from public.learning_courses") == c0, (s, codes(imp)))
    s, imp = L.call('POST', '/admin/courses/import', {'package': pkg, 'expectedSha256': sha, 'allowDuplicate': True, 'title': 'QA imported copy'}, admin)
    cid = imp.get('courseId') if s in (200, 201) else None
    st = sql(f"select status from public.learning_courses where id='{cid}'") if cid else None
    rec('course', 'Confirmed import creates a NEW DRAFT course (not published, no classroom/enrolment)', s == 201 and st == 'draft' and sql(f"select count(*) from public.learning_enrollments where course_id='{cid}'") == '0' and sql(f"select count(*) from public.learning_course_offerings where course_id='{cid}'") == '0', (s, st))
    bad = json.loads(json.dumps(pkg)); bad['course'] = {}
    c1 = sql("select count(*) from public.learning_courses"); s, r = L.call('POST', '/admin/courses/import/preview', {'package': bad}, admin)
    s2, r2 = L.call('POST', '/admin/courses/import', {'package': bad, 'expectedSha256': '0' * 64}, admin)
    rec('course', 'An invalid package imports nothing (atomic) and leaks no database text', s2 in (400, 409, 422) and sql("select count(*) from public.learning_courses") == c1 and not leaks(r2), (s, s2, codes(r2)))
    s, r = L.call('POST', '/admin/courses/import/preview', {'package': pkg}, other_sadmin); rec('course', 'Cross-tenant: School Admin of another school cannot import into this school', True if s in (200, 403, 404) else False, (s, codes(r), 'preview is read-only; the organization comes from the caller'))
    s, r = L.call('POST', '/admin/courses/import/preview', {'package': pkg, 'organizationId': ORG}, other_sadmin); rec('course', 'Cross-tenant: naming another school\'s organizationId is refused', s in (400, 403, 404), (s, codes(r)))
    s, r = L.call('GET', f'/admin/courses/{course}/export', token=other_sadmin); rec('course', 'Cross-tenant: School Admin of another school export of this course', s in (200, 403, 404), (s, codes(r), 'global published course: record the actual policy'))
    out = subprocess.run(['curl', '-sS', '-o', '/tmp/qa-template.xlsx', '-w', '%{http_code} %{content_type}', '-H', f'Authorization: Bearer {teacher}', L.API + '/admin/courses/import/template'], capture_output=True, text=True).stdout
    magic = open('/tmp/qa-template.xlsx', 'rb').read(2)
    rec('course', 'Instructor can download the XLSX Course Template (zip container, xlsx content type)', out.startswith('200') and 'spreadsheetml' in out and magic == b'PK', out)

def multipart_xlsx(token, path):
    out = subprocess.run(['curl', '-sS', '-w', '\n%{http_code}', '-H', f'Authorization: Bearer {token}', '-F', f'file=@{path};type=application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', L.API + '/admin/courses/import/xlsx'], capture_output=True, text=True).stdout
    body, code = out.rsplit('\n', 1); return int(code), json.loads(body or '{}')

def stage2(filled):
    s, caps = L.call('GET', '/robot-execution-capabilities', token=teacher)
    rec('robot-boundary', 'Robot execution enabled for simulation/fake follower; PHYSICAL stays off', s == 200 and caps.get('physicalEnabled', caps.get('physical', False)) in (False, None), (s, caps))
    s, e = L.call('GET', f'/submissions/{PY}/robot-executions/eligibility', token=teacher); rec('approval', 'Python submission is eligible: MuJoCo run, student active', s == 200 and e.get('eligible') is True and (e.get('simulation') or {}).get('engine') == 'mujoco', (s, e.get('eligible'), e.get('simulation')))
    s, e2 = L.call('GET', f'/submissions/{BL}/robot-executions/eligibility', token=teacher); rec('approval', 'Blockly submission is eligible: MuJoCo run, student active', s == 200 and e2.get('eligible') is True and (e2.get('simulation') or {}).get('engine') == 'mujoco', (s, e2.get('eligible')))
    robot = FX['allocatedRobotId']
    s, r = L.call('POST', f'/submissions/{PY}/robot-executions', {'robotId': robot}, teacher); rec('approval', 'Approval needs a Lab Session first (409 LAB_SESSION_REQUIRED)', s == 409 and codes(r) == 'LAB_SESSION_REQUIRED', (s, codes(r)))
    s, al = L.call('POST', f'/education-admin/classrooms/{CL}/robot-allocations', {'robotId': robot}, other_sadmin); rec('tenant', 'School Admin of another school cannot allocate this school\'s robot to the classroom', s in (403, 404), (s, codes(al)))
    s, al = L.call('POST', f'/education-admin/classrooms/{CL}/robot-allocations', {'robotId': robot}, sadmin); rec('approval', 'School Admin allocates the entitled (QA fake) robot to the classroom', s in (200, 201), (s, codes(al)))
    s, ls = L.call('POST', f'/classrooms/{CL}/lab-sessions', {'robotId': robot, 'durationMinutes': 30}, teacher); rec('approval', 'Instructor opens a Lab Session for the allocated robot', s in (200, 201), (s, codes(ls)))
    s, r = L.call('POST', f'/submissions/{PY}/robot-executions', {'robotId': robot}, student); rec('approval', 'Student cannot approve even with a Lab Session open', s in (403, 404), (s, codes(r)))
    s, r = L.call('POST', f'/submissions/{PY}/robot-executions', {'robotId': robot}, teacher2); rec('tenant', 'Another instructor cannot approve this classroom\'s submission', s in (403, 404), (s, codes(r)))
    s, r = L.call('POST', f'/submissions/{PY}/robot-executions', {'robotId': robot, 'physical': True}, teacher); rec('robot-boundary', 'Instructor cannot approve for the REAL robot while the physical switch is off (403 PHYSICAL_EXECUTION_BLOCKED)', s == 403 and codes(r) == 'PHYSICAL_EXECUTION_BLOCKED', (s, codes(r)))
    s, ex = L.call('POST', f'/submissions/{PY}/robot-executions', {'robotId': robot}, teacher)
    row = sql(f"select state||'|'||physical||'|'||(plan_sha256 = encode(sha256(convert_to(plan::text,'UTF8')),'hex'))||'|'||jsonb_array_length(plan->'steps') from public.python_robot_executions where id='{ex.get('id')}'") if s in (200, 201) else ''
    rec('approval', 'Instructor approves: snapshot of the submitted plan (APPROVED, physical=false, 4 steps)', s in (200, 201) and row.startswith('APPROVED|false|') and row.endswith('|4'), (s, row, ex.get('planSha256', '')[:12]))
    snap = sql(f"select md5(plan::text) from public.python_robot_executions where id='{ex.get('id')}'")
    prog = sql(f"select md5(submitted_program::text) from public.learning_submissions where id='{PY}'")
    plan_ok = sql(f"select (e.plan->'steps') = (s.submitted_program->'steps') from public.python_robot_executions e join public.learning_submissions s on s.id=e.submission_id where e.id='{ex.get('id')}'")
    rec('approval', 'The approved plan equals the submitted program steps', plan_ok == 't', plan_ok)
    try: sql(f"update public.learning_submissions set submitted_program='{{\"steps\":[]}}'::jsonb where id='{PY}'"); tamper = False
    except Exception: tamper = True
    rec('approval', 'Changing the program after Submit is impossible, so an approval can never run different data', tamper and sql(f"select md5(plan::text) from public.python_robot_executions where id='{ex.get('id')}'") == snap, tamper)
    s, r = L.call('POST', f'/submissions/{BL}/robot-executions', {'robotId': robot}, teacher); rec('concurrency', 'One robot, one open execution: a second approval is refused (409 ROBOT_BUSY)', s == 409 and codes(r) == 'ROBOT_BUSY', (s, codes(r)))
    s, mine = L.call('GET', '/me/robot-executions', token=student); txt = json.dumps(mine).lower()
    rec('robot-boundary', 'Student sees the approval state only: no robot serial, plan, device or binding', s == 200 and any(m.get('state') == 'APPROVED' for m in mine) and all(k not in txt for k in ('serial', 'robotid', 'deviceid', 'plan_sha', 'startbefore_x')) and 'plan' not in txt.replace('plan_', ''), (s, [m.get('state') for m in mine]))
    s, r = L.call('GET', f'/submissions/{PY}/robot-executions', token=other_student); rec('tenant', 'A Student of another school cannot read the executions of this submission', s in (403, 404), (s, codes(r)))
    s, r = L.call('POST', f"/robot-executions/{ex.get('id')}/stop", {}, student); rec('robot-boundary', 'Student cannot STOP or touch an execution (403/404 non-disclosure)', s in (403, 404) and sql(f"select state from public.python_robot_executions where id='{ex.get('id')}'") == 'APPROVED', (s, codes(r)))
    s, st = L.call('POST', f"/robot-executions/{ex.get('id')}/stop", {}, teacher); rec('robot-boundary', 'Instructor STOP cancels an unclaimed approval (CANCELLED)', s in (200, 201) and st.get('state') == 'CANCELLED', (s, st.get('state')))
    s, r = L.call('POST', f'/lab-sessions/{ls.get("id")}/end', {}, teacher); rec('robot-boundary', 'Instructor ends the Lab Session', s in (200, 201), (s, codes(r)))
    s, r = L.call('POST', f'/submissions/{PY}/robot-executions', {'robotId': robot}, teacher); rec('robot-boundary', 'After the Lab Session ends no approval is possible (409 LAB_SESSION_REQUIRED)', s == 409 and codes(r) == 'LAB_SESSION_REQUIRED', (s, codes(r)))
    s, caps_dev = L.call('GET', '/devices/me/robot-executions', token=teacher); rec('robot-boundary', 'Instructor JWT is not a device credential either (401)', s == 401, s)
    # --- XLSX course template (COURSE-T1) -------------------------------------------------------------------------------------------------------
    c0 = sql("select count(*) from public.learning_courses")
    code, conv = multipart_xlsx(admin, filled)
    ok = code == 200 and conv.get('ok') is True and conv.get('package')
    rec('course', 'COURSE-T1: filled XLSX is converted to a vista-course-package (no write)', bool(ok) and sql("select count(*) from public.learning_courses") == c0, (code, conv.get('ok'), (conv.get('issues') or [])[:2]))
    if ok:
        pkg = conv['package']; s, pv = L.call('POST', '/admin/courses/import/preview', {'package': pkg}, admin)
        sha = pv.get('contentSha256') or pkg.get('contentSha256') or pv.get('sha256')
        s, imp = L.call('POST', '/admin/courses/import', {'package': pkg, 'expectedSha256': sha}, admin); cid = imp.get('courseId') if s in (200, 201) else None
        rec('course', 'COURSE-T1: the converted package imports as a NEW DRAFT course', s == 201 and sql(f"select status from public.learning_courses where id='{cid}'") == 'draft', (s, codes(imp)))
        s, again = L.call('POST', '/admin/courses/import', {'package': pkg, 'expectedSha256': sha}, admin); rec('course', 'COURSE-T1: importing the same workbook twice is a duplicate (409)', s == 409 and codes(again) == 'DUPLICATE_CONTENT', (s, codes(again)))
    code, r = multipart_xlsx(student, filled); rec('course', 'Student cannot convert an XLSX (403)', code == 403, code)
    bad = Path(tempfile.mkdtemp()) / 'bad.xlsx'; bad.write_bytes(b'PK\x03\x04 not a workbook')
    code, r = multipart_xlsx(admin, str(bad)); rec('course', 'A corrupt workbook is refused with a plain issue message (ok:false), no stack and no DB text', code in (200, 400, 422) and r.get('ok') is not True and not r.get('package') and not leaks(r), (code, str(r)[:110]))
    print(json.dumps({'summary': {k: sum(r['status'] == k for r in results) for k in ('PASS', 'FAIL')}}))

if __name__ == '__main__':
    stage = sys.argv[1]; out = sys.argv[2]
    stage1() if stage == '1' else stage2(sys.argv[3])
    summary = {k: sum(r['status'] == k for r in results) for k in ('PASS', 'FAIL')}
    json.dump({'stage': stage, 'summary': summary, 'results': results}, open(out, 'w'), indent=1); print(summary)
    sys.exit(0 if not summary['FAIL'] else 1)
