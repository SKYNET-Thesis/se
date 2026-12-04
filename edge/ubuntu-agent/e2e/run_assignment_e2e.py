#!/usr/bin/env python3
"""REAL local acceptance: Python Lab -> the EXISTING Assignment / Attempt / Submission / Rubric / Release flow.
Real Education API + disposable PostgreSQL + local IdP stand-in + a real Edge Agent process (engine from VISTA_E2E_ENGINE, default mujoco). No robot, no serial.
Run with the edge venv python after: scripts/local_integration_stack.sh up ; node web/robot-edu/tests/e2e/local-jwks-server.mjs (VISTA_E2E_JWKS_PORT=54323)."""
import json, os, subprocess, sys, tempfile, time, uuid, urllib.request
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import run_local_e2e as L   # reuses tokens, api calls, identity enrolment, agent start/stop

FX = L.FX; U = FX['users']; ORG = L.ORG
CLASSROOM, LESSON = FX['classroomId'], FX['lessonId']
results = []
def rec(name, ok, ev): results.append({'test': name, 'status': 'PASS' if ok else 'FAIL', 'evidence': ev}); print(('PASS ' if ok else 'FAIL ') + name + ' :: ' + str(ev)[:220], flush=True)
teacher, student = L.tok(U['instructor']['authUserId']), L.tok(U['student']['authUserId'])
def create_assignment(title, python=True):
    body = {'lessonId': LESSON, 'title': title, 'instructions': 'Move the arm with Python.'}
    if python: body['language'] = 'python'
    s, b = L.call('POST', f'/classrooms/{CLASSROOM}/assignments', body, teacher); assert s in (200, 201), (s, b); return b
def publish(assignment_id, criteria=True):
    if criteria:
        s, r = L.call('GET', f'/classrooms/{CLASSROOM}/assignments/{assignment_id}/rubric', token=teacher)
        s, r = L.call('PUT', f'/classrooms/{CLASSROOM}/assignments/{assignment_id}/rubric', {'criteria': [{'title': 'Sequence', 'description': 'Correct order of moves', 'maxPoints': 6}, {'title': 'Safety', 'description': 'Stays within limits', 'maxPoints': 4}]}, teacher); assert s in (200, 201), (s, r)
    s, r = L.call('POST', f'/classrooms/{CLASSROOM}/assignments/{assignment_id}/publish', token=teacher); assert s in (200, 201), (s, r)

def main():
    L.psql("UPDATE public.memberships SET status='active', starts_at=now()-interval '10 days', ends_at=NULL WHERE user_id='%s'" % U['student']['userId'])
    ident = L.make_identity(U['schoolAdmin']['authUserId'], ORG, 'asg-edge'); agent = L.start_agent(ident, 5, 'asg')
    try:
        py = create_assignment(f'Python lab {uuid.uuid4().hex[:6]}'); blk = create_assignment(f'Blockly-only {uuid.uuid4().hex[:6]}', python=False)
        publish(py['assignment_id']); publish(blk['assignment_id'], criteria=False)
        con = L.psql(f"select constraints::text from public.learning_assignments where id='{py['assignment_id']}'")
        rec("Teacher creates a Python assignment through the EXISTING authoring API (constraints.language='python')", '"language": "python"' in con, con)
        s, bad = L.call('POST', f'/classrooms/{CLASSROOM}/assignments', {'lessonId': LESSON, 'title': 'x', 'language': 'java'}, teacher); rec('Unknown language rejected by DTO validation', s == 400, s)
        s, mine = L.call('GET', '/me/python-assignments', token=student)
        ids = [a['classroomAssignmentId'] for a in mine] if s == 200 else []
        rec('Student sees the Python assignment but NOT the Blockly one', py['id'] in ids and blk['id'] not in ids, {'status': s, 'count': len(ids)})
        s, job = L.submit("print('assignment')\nrobot.home()\nrobot.move_joint('shoulder_pan', 30, 2)\nrobot.open_gripper()\nrobot.close_gripper()")
        job = L.wait(job['id'], {'COMPLETED', 'FAILED'}, 60); rec('Run completes in simulation on the Edge (precondition)', job['state'] == 'COMPLETED', job['state'])
        s, bad = L.submit('x = (', key='asg-fail-' + uuid.uuid4().hex[:6]); failed = L.wait(bad['id'], {'FAILED', 'COMPLETED'}, 60)
        s, r = L.call('POST', f"/me/python-jobs/{failed['id']}/submit", {'classroomAssignmentId': py['id']}, student); rec('A FAILED run cannot be submitted (409 JOB_NOT_COMPLETED)', s == 409 and r.get('code') == 'JOB_NOT_COMPLETED', (s, r.get('code')))
        s, r = L.call('POST', f"/me/python-jobs/{job['id']}/submit", {'classroomAssignmentId': blk['id']}, student); rec('A Blockly assignment does not accept Python (409 NOT_A_PYTHON_ASSIGNMENT)', s == 409 and r.get('code') == 'NOT_A_PYTHON_ASSIGNMENT', (s, r.get('code')))
        s, r = L.call('POST', f"/me/python-jobs/{job['id']}/submit", {'classroomAssignmentId': py['id']}, teacher); rec("Another user cannot submit the student's run (404)", s == 404, s)
        s, sub = L.call('POST', f"/me/python-jobs/{job['id']}/submit", {'classroomAssignmentId': py['id'], 'reflection': 'It moved as planned.'}, student)
        rec('Student submits the COMPLETED run to the assignment', s == 200 and sub.get('submissionId') and sub.get('alreadySubmitted') is False, (s, {k: sub.get(k) for k in ('state', 'alreadySubmitted')}))
        row = L.psql(f"select s.status||'|'||(s.submitted_workspace->>'language')||'|'||(s.submitted_workspace->>'jobId')||'|'||jsonb_array_length(s.submitted_program->'steps')||'|'||a.status||'|'||coalesce(a.score::text,'null') from public.learning_submissions s join public.learning_assignment_attempts a on a.id=s.attempt_id where s.id='{sub['submissionId']}'")
        rec('Submission uses the existing tables: status=submitted, workspace language=python, plan stored, attempt submitted, NO automatic score', row == f"submitted|python|{job['id']}|{len(job['plan']['steps'])}|submitted|null", row)
        s, again = L.call('POST', f"/me/python-jobs/{job['id']}/submit", {'classroomAssignmentId': py['id']}, student)
        n = L.psql(f"select count(*) from public.learning_submissions where assignment_id='{py['assignment_id']}' and learner_user_id='{U['student']['userId']}'")
        rec('Submitting twice is idempotent (one submission row)', s == 200 and again.get('alreadySubmitted') is True and n == '1', (s, n))
        got = L.call('GET', f"/me/python-jobs/{job['id']}", token=student)[1]; rec('The run shows its submission link to the student', (got.get('submission') or {}).get('submissionId') == sub['submissionId'], got.get('submission'))
        # instructor: existing review + rubric + release flow
        s, lst = L.call('GET', f'/classrooms/{CLASSROOM}/submissions', token=teacher); found = [x for x in (lst if isinstance(lst, list) else lst.get('items', [])) if str(x.get('id') or x.get('submission_id')) == sub['submissionId']]
        rec('Instructor sees the submission in the EXISTING classroom submissions list', s == 200 and len(found) == 1, (s, len(found)))
        s, det = L.call('GET', f"/submissions/{sub['submissionId']}", token=teacher)
        wj = ((det.get('program_version') or {}).get('workspaceJson') or {}) if s == 200 else {}
        rec('Instructor detail carries the Python source and the simulated plan', s == 200 and wj.get('language') == 'python' and 'assignment' in wj.get('source', ''), (s, wj.get('language')))
        s, rub = L.call('GET', f"/classrooms/{CLASSROOM}/assignments/{py['assignment_id']}/rubric", token=teacher); crit = rub['criteria']
        s, rel0 = L.call('GET', f"/me/attempts/{sub['attemptId']}/grading", token=student); rec('Before grading nothing is released to the student', rel0.get('released') is False, rel0)
        s, a = L.call('POST', f"/submissions/{sub['submissionId']}/assessment", {'scores': [{'criterionId': crit[0]['id'], 'awardedPoints': 5}, {'criterionId': crit[1]['id'], 'awardedPoints': 4}], 'overallFeedback': 'Good sequence.'}, teacher)
        rec('Instructor grades with the existing rubric (5/6 + 4/4)', s in (200, 201), (s, str(a)[:100]))
        s, rel1 = L.call('GET', f"/me/attempts/{sub['attemptId']}/grading", token=student); rec('A saved but unreleased grade is still hidden from the student', rel1.get('released') is False, rel1)
        s, r = L.call('POST', f"/attempts/{sub['attemptId']}/release", token=teacher); rec('Instructor releases the grade through the existing release flow', s in (200, 201), (s, str(r)[:100]))
        s, rel2 = L.call('GET', f"/me/attempts/{sub['attemptId']}/grading", token=student); rec('After release the student sees the grade and feedback', rel2.get('released') is True and 'Good sequence' in json.dumps(rel2), {k: rel2.get(k) for k in ('released',)})
        # a student whose membership expired cannot start a new attempt
        L.psql("UPDATE public.memberships SET starts_at=now()-interval '10 days', ends_at=now()-interval '1 minute' WHERE user_id='%s'" % U['student']['userId'])
        s, r = L.call('POST', f"/me/python-jobs/{job['id']}/submit", {'classroomAssignmentId': py['id']}, student); rec('Expired membership: even a read of the run/submit is denied by the guard', s in (401, 403), s)
    finally:
        L.stop(agent)
        L.psql("UPDATE public.memberships SET status='active', starts_at=now()-interval '10 days', ends_at=NULL WHERE user_id='%s'" % U['student']['userId'])
    summary = {k: sum(r['status'] == k for r in results) for k in ('PASS', 'FAIL')}
    json.dump({'summary': summary, 'results': results}, open('/tmp/vista-assignment-e2e-evidence.json', 'w'), indent=1); print(summary); return 0 if not summary['FAIL'] else 1

if __name__ == '__main__':
    sys.exit(main())
