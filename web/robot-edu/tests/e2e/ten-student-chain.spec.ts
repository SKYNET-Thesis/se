import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { _electron, expect, test, type Page } from '@playwright/test';
import { apiBase, call, loadFixture, signIn, type Fixture } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * RELEASE-CRITICAL END-TO-END: ten Students -> Instructor -> Operator, on the disposable stack of scripts/defense_demo_local.sh (real PostgreSQL 17, real Education API, real
 * Vite web, the real MuJoCo Simulation Edge). Everything runs on the FAKE follower or MuJoCo: no serial port, no commissioning file, no motor command, physical execution is OFF.
 *
 *   6 submissions approved for execution, 2 rejected, 2 left pending. Grading is separate from approval.
 *   Operator view = the Edge command the Desktop spawns (`robot_execution --list`), plus the packaged/source Desktop window when VISTA_E2E_DESKTOP_APP(_DIR) is set.
 *
 * Needs VISTA_E2E_EDGE_PYTHON (mujoco, numpy, cryptography) and VISTA_E2E_EDGE_IDENTITY. The Student identity of a submission is always read from the database record
 * (learning_submissions.learner_user_id), never from an API projection.
 */
const PYTHON = process.env.VISTA_E2E_EDGE_PYTHON;
const IDENTITY = process.env.VISTA_E2E_EDGE_IDENTITY;
const APP = process.env.VISTA_E2E_DESKTOP_APP;            // packaged executable (extracted .deb / AppImage payload) or the electron binary
const APP_DIR = process.env.VISTA_E2E_DESKTOP_APP_DIR;    // with an electron binary: the Desktop source folder
const shots = process.env.VISTA_E2E_SHOTS;
const AGENT_DIR = path.resolve(process.cwd(), '../../edge/ubuntu-agent');
test.skip(!PYTHON || !IDENTITY, 'no Edge runtime: set VISTA_E2E_EDGE_PYTHON and VISTA_E2E_EDGE_IDENTITY');
test.describe.configure({ mode: 'serial' });
test.setTimeout(600_000);

const shot = async (page: Pick<Page, 'screenshot'>, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };
const evidence: Record<string, unknown> = {};
const saveEvidence = () => { if (shots) { mkdirSync(shots, { recursive: true }); writeFileSync(`${shots}/ten-student-evidence.json`, JSON.stringify(evidence, null, 2)); } };

/** The Edge command the Desktop spawns. stdin stays open for its whole life because a closed pipe means "STOP". */
const edgeProcess = (...args: string[]) => {
  const child = spawn(PYTHON!, ['-m', 'vista_edge.robot_execution', '--identity', IDENTITY!, ...args], { cwd: AGENT_DIR, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  const messages: Array<Record<string, unknown>> = []; let err = ''; let buffer = '';
  child.stdout.on('data', (d) => { buffer += d; const lines = buffer.split('\n'); buffer = lines.pop() ?? ''; for (const l of lines) if (l.startsWith('{')) messages.push(JSON.parse(l)); });
  child.stderr.on('data', (d) => { err += d; });
  const done = new Promise<number | null>((resolve, reject) => { child.on('error', reject); child.on('close', (code) => resolve(code)); });
  return { child, messages, done, stderr: () => err };
};
const edge = async (...args: string[]) => { const p = edgeProcess(...args); const code = await p.done; if (code !== 0) throw new Error(`edge exited ${code}: ${p.stderr()}`); return p.messages; };
const listed = async () => (await edge('--list')).find((m) => m.type === 'list')!.executions as Array<Record<string, any>>;

/** One authenticated call as THE DEVICE (same session code as the agent), for what the Desktop UI does not expose: paging, repeated claims, a late result. */
const deviceCall = (method: string, apiPath: string, body?: unknown): { status: number; body: any } => {
  const code = `
import sys, json, os
sys.path.insert(0, ${JSON.stringify(AGENT_DIR)})
from vista_edge.agent import Identity, Session, TokenStore, ApiError
ident = Identity(${JSON.stringify(IDENTITY)})
session = Session(ident, TokenStore(os.path.join(os.path.dirname(os.path.abspath(${JSON.stringify(IDENTITY)})), 'tokens'), ident))
try:
    print(json.dumps({'status': 200, 'body': session.call(${JSON.stringify(method)}, ${JSON.stringify(apiPath)}, json.loads(${JSON.stringify(JSON.stringify(body ?? {}))}) if ${JSON.stringify(method)} != 'GET' else None)}))
except ApiError as e:
    print(json.dumps({'status': e.status, 'body': e.body}))
`;
  return JSON.parse(execFileSync(PYTHON!, ['-I', '-c', code], { encoding: 'utf8' }).trim().split('\n').pop()!);
};

interface Student { n: number; userId: string; authUserId: string; email: string; name: string; code: string; token: string; submissionId: string; attemptId: string; classroomAssignmentId: string }
const students: Student[] = [];
let f: Fixture; let CL = ''; let ROBOT = ''; let ORG = ''; let instructor = ''; let schoolAdmin = ''; let ASSIGNMENT_ID = '';
const APPROVE = [0, 1, 3, 5, 6, 9]; const REJECT = [2, 7]; const PENDING = [4, 8];   // indexes into students (0-based)

const tokenFor = async (page: Page, who: { authUserId: string; email: string }) =>
  (await (await page.request.get(`http://127.0.0.1:${process.env.VISTA_E2E_JWKS_PORT}/token?sub=${who.authUserId}&email=${encodeURIComponent(who.email)}`)).json() as { access_token: string }).access_token;
const browserSignIn = async (page: Page, who: { authUserId: string; email: string }) => {
  const s = await (await page.request.get(`http://127.0.0.1:${process.env.VISTA_E2E_JWKS_PORT}/token?sub=${who.authUserId}&email=${encodeURIComponent(who.email)}`)).json();
  if (page.url() === 'about:blank') await page.goto('/');
  await page.evaluate((v) => localStorage.setItem('sb-127-auth-token', JSON.stringify(v)), s);
  return (s as { access_token: string }).access_token;
};
const stateOf = (id: string) => psql(`select state||'|'||coalesce(result_code,'') from public.python_robot_executions where id='${id}'`);
const execOf = (submissionId: string) => psql(`select id from public.python_robot_executions where submission_id='${submissionId}' order by created_at desc limit 1`);

test('0. setup: ten Students in the Level 2 classroom, the robot allocated, one Lab Session', async ({ page }) => {
  f = await loadFixture(); CL = String(f.classroomId); ROBOT = String(f.allocatedRobotId); ORG = String(f.schoolId);
  // the disposable database may hold work from earlier specs: nothing of it may stay open for this robot
  psql(`update public.python_robot_executions set state='CANCELLED', result_code='E2E_RESET', finished_at=now() where robot_id='${ROBOT}' and state in ('APPROVED','CLAIMED','RUNNING')`);
  const model = psql(`select m.role_id||'|'||e.course_id||'|'||e.offering_id from public.memberships m join public.learning_enrollments e on e.learner_user_id=m.user_id and e.classroom_id='${CL}' where m.user_id='${f.users.student2.userId}' and m.organization_id='${ORG}' limit 1`).split('|');
  const [roleId, courseId, offeringId] = model;
  expect(roleId && courseId && offeringId, 'the Level 2 demo Student exists').toBeTruthy();
  const tag = randomUUID().slice(0, 6);
  for (let n = 1; n <= 10; n += 1) {
    const userId = randomUUID(); const authUserId = randomUUID(); const email = `e2e-ten-${tag}-${n}@vista.demo`; const name = `E2E Student ${String(n).padStart(2, '0')}`; const code = `E2E${tag.toUpperCase()}${String(n).padStart(2, '0')}`;
    psql(`insert into public.users(id, auth_user_id, email, full_name, signup_method, status) values('${userId}','${authUserId}','${email}','${name}','admin_created','active')`);
    const membership = psql(`insert into public.memberships(user_id, organization_id, role_id, status) values('${userId}','${ORG}','${roleId}','active') returning id`).split('\n')[0]!;
    psql(`insert into public.learning_classroom_members(classroom_id, user_id, membership_id, classroom_role, status) values('${CL}','${userId}','${membership}','student','active')`);
    psql(`insert into public.learning_enrollments(course_id, learner_user_id, classroom_id, offering_id, status) values('${courseId}','${userId}','${CL}','${offeringId}','active')`);
    psql(`insert into public.education_school_user_profiles(organization_id, user_id, person_type, student_code, account_state) values('${ORG}','${userId}','student','${code}','active')`);
    students.push({ n, userId, authUserId, email, name, code, token: '', submissionId: '', attemptId: '', classroomAssignmentId: '' });
  }
  schoolAdmin = await signIn(page, f, 'schoolAdmin');
  expect([201, 409]).toContain((await call(page, schoolAdmin, 'POST', `/education-admin/classrooms/${CL}/robot-allocations`, { robotId: ROBOT })).status);
  instructor = await signIn(page, f, 'instructor');
  expect([200, 201, 409]).toContain((await call(page, instructor, 'POST', `/classrooms/${CL}/lab-sessions`, { robotId: ROBOT, durationMinutes: 120 })).status);
  expect(psql(`select count(*) from public.classroom_lab_sessions where classroom_id='${CL}' and robot_id='${ROBOT}' and state='active'`)).toBe('1');
  evidence.students = students.map((s) => ({ n: s.n, name: s.name, userId: s.userId }));
});

const PROGRAM = (n: number) => `robot.home()\nrobot.move_joint("shoulder_pan", 30, 2)\nrobot.move_joint("elbow_flex", -40, 3)\nrobot.wait(${(1 + n / 10).toFixed(1)})\n`;

test('1. Students: sign in, open the Python assignment, run it in Simulation (MuJoCo), submit - student 1 in the real UI, 2-10 through the same API calls', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const s of students) {
    s.token = await tokenFor(page, s);
    const assignments = (await call(page, s.token, 'GET', '/me/python-assignments')).body as Array<{ title: string; classroomAssignmentId: string; organizationId: string }>;
    const py = assignments.find((a) => a.title.startsWith('Python 1'));
    expect(py, `${s.name} sees the Python assignment`).toBeTruthy();
    s.classroomAssignmentId = py!.classroomAssignmentId;
    if (s.n === 1) {
      await browserSignIn(page, s);
      await page.goto(`/python-lab?assignment=${s.classroomAssignmentId}`);
      await page.locator('.cm-content').click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
      await page.keyboard.insertText(PROGRAM(s.n));
      await page.getByRole('button', { name: /Run & Evaluate/ }).click();
      await expect(page.getByTestId('evaluation-card')).toHaveAttribute('data-verdict', 'PASS', { timeout: 120_000 });
      await shot(page, 'ten-01-student-run-evaluate-pass');
      await page.getByRole('button', { name: /Submit to assignment/ }).click();
      await expect(page.getByTestId('submitted-note')).toBeVisible({ timeout: 30_000 });
      await shot(page, 'ten-02-student-submitted');
    } else {
      const created = await call(page, s.token, 'POST', '/me/python-jobs', { organizationId: py!.organizationId, classroomAssignmentId: s.classroomAssignmentId, source: PROGRAM(s.n), idempotencyKey: `ten-${s.userId}` });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      const again = await call(page, s.token, 'POST', '/me/python-jobs', { organizationId: py!.organizationId, classroomAssignmentId: s.classroomAssignmentId, source: PROGRAM(s.n), idempotencyKey: `ten-${s.userId}` });
      expect(again.body.id, 'a repeated request with the same idempotency key is the same job').toBe(created.body.id);
      let job: any = created.body;
      for (let i = 0; i < 90 && !job.finishedAt; i += 1) { await page.waitForTimeout(1000); job = (await call(page, s.token, 'GET', `/me/python-jobs/${created.body.id}`)).body; }
      expect(job.state, `${s.name} job`).toBe('COMPLETED');
      expect(job.result.simulation.engine).toBe('mujoco');
      expect(job.result.evaluation.verdict).toBe('PASS');
      const submit = await call(page, s.token, 'POST', `/me/python-jobs/${job.id}/submit`, { classroomAssignmentId: s.classroomAssignmentId });
      expect(submit.status, JSON.stringify(submit.body)).toBe(200);
    }
    const row = psql(`select s.id||'|'||s.attempt_id||'|'||s.learner_user_id from public.learning_submissions s join public.learning_assignment_attempts a on a.id=s.attempt_id where s.learner_user_id='${s.userId}' and a.classroom_assignment_id='${s.classroomAssignmentId}' and s.status<>'draft'`).split('|');
    expect(row, `${s.name} has exactly one submission in the database`).toHaveLength(3);
    [s.submissionId, s.attemptId] = row as [string, string];
    expect(row[2]).toBe(s.userId);   // identity comes from the submission record
  }
  expect(psql(`select count(*) from public.learning_submissions where learner_user_id in (${students.map((s) => `'${s.userId}'`).join(',')}) and status<>'draft'`)).toBe('10');
  evidence.submissions = students.map((s) => ({ n: s.n, name: s.name, submissionId: s.submissionId, attemptId: s.attemptId }));
});

test('2. Instructor: opens the class, reviews all 10, grades with feedback, releases - and grading alone authorizes nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await browserSignIn(page, f.users.instructor as never);
  const list = (await call(page, instructor, 'GET', `/classrooms/${CL}/submissions`)).body as Array<{ id?: string; submissionId?: string }>;
  const ids = list.map((x) => x.id ?? x.submissionId);
  for (const s of students) expect(ids, `${s.name} is listed for the Instructor`).toContain(s.submissionId);
  await page.goto(`/teacher/classes/${CL}/submissions`);
  await page.waitForLoadState('networkidle');
  await shot(page, 'ten-03-instructor-submissions');

  ASSIGNMENT_ID = psql(`select assignment_id from public.learning_submissions where id='${students[0]!.submissionId}'`);
  const rubric = (await call(page, instructor, 'GET', `/classrooms/${CL}/assignments/${ASSIGNMENT_ID}/rubric`)).body as { criteria: Array<{ id: string; max_points?: number; maxPoints?: number }> };
  expect(rubric.criteria.length).toBeGreaterThan(0);
  const grades: Record<number, number> = {};
  for (const s of students) {
    const approved = APPROVE.includes(s.n - 1);
    const scores = rubric.criteria.map((c) => ({ criterionId: c.id, awardedPoints: approved ? (c.max_points ?? c.maxPoints ?? 1) : Math.floor((c.max_points ?? c.maxPoints ?? 2) / 2) }));
    const graded = await call(page, instructor, 'POST', `/submissions/${s.submissionId}/assessment`, { scores, overallFeedback: `Feedback for ${s.name}: ${approved ? 'clean sequence' : 'check the timing'}.` });
    expect([200, 201], JSON.stringify(graded.body)).toContain(graded.status);
    expect([200, 201]).toContain((await call(page, instructor, 'POST', `/attempts/${s.attemptId}/release`, {})).status);
    grades[s.n] = Number(psql(`select sum(sc.awarded_points) from public.learning_assessment_scores sc join public.learning_assessments a on a.id=sc.assessment_id where a.submission_id='${s.submissionId}'`));
    const mine = (await call(page, s.token, 'GET', `/me/attempts/${s.attemptId}/grading`)).body;
    expect(mine.released).toBe(true);                                       // the Student sees the grade and the feedback
    expect(mine.assessment.overallFeedback).toContain(s.name);
  }
  evidence.grades = grades;
  // grading alone must not authorize anything
  expect(psql(`select count(*) from public.python_robot_executions where submission_id in (${students.map((s) => `'${s.submissionId}'`).join(',')})`)).toBe('0');
  expect((await listed()).filter((e) => students.some((s) => s.submissionId === e.submissionId))).toHaveLength(0);
  for (const s of students) expect((await call(page, s.token, 'GET', '/me/robot-executions')).body, 'nothing is queued for a graded Student').toEqual([]);
  const claim = deviceCall('POST', `/devices/me/robot-executions/${randomUUID()}/claim`, {});
  expect(claim.status).toBe(404);   // there is nothing to claim
  await page.goto(`/teacher/classes/${CL}/submissions/${students[2]!.submissionId}`);
  await expect(page.getByTestId('approval-eligibility')).toHaveAttribute('data-eligible', 'true', { timeout: 30_000 });
  await shot(page, 'ten-04-instructor-graded-not-approved');
});

test('3. Instructor: approves 6 for the Operator (first one in the real dialog), rejects 2, leaves 2 pending', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await browserSignIn(page, f.users.instructor as never);
  const first = students[APPROVE[0]!]!;
  await page.goto(`/teacher/classes/${CL}/submissions/${first.submissionId}`);
  await expect(page.getByTestId('approval-eligibility')).toHaveAttribute('data-eligible', 'true', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Review & Approve' }).click();
  await expect(page.getByRole('dialog')).toContainText('Fake Follower / Simulation Run');
  await page.getByRole('button', { name: 'Approve for Simulation Run' }).click();
  await expect(page.getByRole('dialog').getByText(/Approved/).first()).toBeVisible({ timeout: 30_000 });
  await shot(page, 'ten-05-instructor-approved-dialog');
  for (const i of APPROVE.slice(1)) {
    const approved = await call(page, instructor, 'POST', `/submissions/${students[i]!.submissionId}/robot-executions`, { robotId: ROBOT });
    expect(approved.status, JSON.stringify(approved.body)).toBe(201);
    expect(approved.body.state).toBe('APPROVED');
  }
  for (const i of REJECT) {
    const rejected = await call(page, instructor, 'POST', `/submissions/${students[i]!.submissionId}/robot-executions/reject`, { robotId: ROBOT });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body).toMatchObject({ state: 'CANCELLED', resultCode: 'REJECTED_BY_INSTRUCTOR' });
  }
  await page.goto(`/teacher/classes/${CL}/submissions/${students[REJECT[0]!]!.submissionId}`); await page.waitForLoadState('networkidle'); await shot(page, 'ten-06-instructor-rejected');
  expect(psql(`select count(*) from public.python_robot_executions where state='APPROVED' and submission_id in (${students.map((s) => `'${s.submissionId}'`).join(',')})`)).toBe('6');
  for (const i of PENDING) expect(psql(`select count(*) from public.python_robot_executions where submission_id='${students[i]!.submissionId}'`)).toBe('0');
  // a second approval of the same submission is refused, the same Student's duplicate never queues
  expect((await call(page, instructor, 'POST', `/submissions/${students[APPROVE[1]!]!.submissionId}/robot-executions`, { robotId: ROBOT })).body.code).toBe('ALREADY_APPROVED');
  // the physical switch is OFF on this stack
  expect((await call(page, instructor, 'POST', `/submissions/${students[PENDING[0]!]!.submissionId}/robot-executions`, { robotId: ROBOT, physical: true })).body.code).toBe('PHYSICAL_EXECUTION_BLOCKED');
  evidence.approvals = APPROVE.map((i) => ({ student: students[i]!.name, submissionId: students[i]!.submissionId, executionId: execOf(students[i]!.submissionId) }));
  evidence.rejected = REJECT.map((i) => ({ student: students[i]!.name, submissionId: students[i]!.submissionId, executionId: execOf(students[i]!.submissionId) }));
  evidence.pending = PENDING.map((i) => ({ student: students[i]!.name, submissionId: students[i]!.submissionId }));
});

test('4. Operator queue (what the Desktop lists): exactly the 6 approved, complete, no duplicates, correct fields, stable across repeated fetches', async () => {
  const mine = new Set(students.map((s) => s.submissionId));
  const fetchOnce = async () => (await listed()).filter((e) => mine.has(e.submissionId));
  const first = await fetchOnce();
  expect(first).toHaveLength(6);
  const approvedIds = APPROVE.map((i) => students[i]!.submissionId).sort();
  expect(first.map((e) => e.submissionId).sort()).toEqual(approvedIds);
  for (const i of [...REJECT, ...PENDING]) expect(first.map((e) => e.submissionId)).not.toContain(students[i]!.submissionId);
  for (const e of first) {
    const s = students.find((x) => x.submissionId === e.submissionId)!;
    expect(e.state).toBe('APPROVED'); expect(e.physical).toBe(false); expect(e.valid).toBe(true);
    expect(e.context).toMatchObject({ studentName: s.name, studentCode: s.code, classroomName: expect.stringContaining('Level 2'), assignmentTitle: expect.stringMatching(/^Python 1/),
      grade: { score: (evidence.grades as Record<number, number>)[s.n], released: true }, attemptNumber: 1, simulation: { ok: true, engine: 'mujoco' } });
    expect(e.context.versionNumber, 'the submission version').toBeTruthy();
    expect(e.context.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(e.context.approvedBy).toBeTruthy();
    // the Student identity is the one of the authoritative submission record
    expect(psql(`select learner_user_id from public.learning_submissions where id='${e.submissionId}'`)).toBe(s.userId);
    expect(psql(`select student_user_id from public.python_robot_executions where id='${e.id}'`)).toBe(s.userId);
  }
  // repeated fetches create nothing and change nothing
  const before = psql(`select count(*) from public.python_robot_executions`);
  for (let i = 0; i < 3; i += 1) expect((await fetchOnce()).map((e) => e.id).sort()).toEqual(first.map((e) => e.id).sort());
  expect(psql(`select count(*) from public.python_robot_executions`)).toBe(before);
  // keyset paging with a page size of 4: 4 + 2, nothing lost, nothing repeated
  const page1 = deviceCall('GET', '/devices/me/robot-executions?limit=4');
  expect(page1.body.executions).toHaveLength(4); expect(page1.body.nextCursor).toBeTruthy();
  const page2 = deviceCall('GET', `/devices/me/robot-executions?limit=4&cursor=${page1.body.nextCursor}`);
  expect(page2.body.nextCursor).toBeNull();
  const paged = [...page1.body.executions, ...page2.body.executions].map((e: any) => e.id).filter((id: string) => first.some((x) => x.id === id));
  expect(new Set(paged).size).toBe(paged.length); expect([...paged].sort()).toEqual(first.map((e) => e.id).sort());
  evidence.queue = first.map((e) => ({ executionId: e.id, submissionId: e.submissionId, student: e.context.studentName, grade: e.context.grade, version: e.context.versionNumber, state: e.state }));
});

test('5. Desktop Operator window: signs in, sees the 6 approved programs with the right facts, none of the rejected or pending', async ({ page }) => {
  test.skip(!APP, 'VISTA_E2E_DESKTOP_APP is not set');
  const app = await launchDesktop(page);
  try {
    const win = await app.firstWindow(); await win.waitForLoadState('domcontentloaded');
    await shot(win, 'ten-07-desktop-login-hero');
    await operatorSignIn(win);
    await win.locator('button[data-k="programs"]').click();
    await expect(win.locator('article.program-card')).toHaveCount(6, { timeout: 60_000 });
    for (const i of APPROVE) {
      const s = students[i]!; const card = win.locator(`article.program-card[data-submission-id="${s.submissionId}"]`);
      await expect(card).toBeVisible();
      await expect(card).toContainText(s.name); await expect(card).toContainText(s.code); await expect(card).toContainText('Level 2');
      await expect(card).toContainText('ĐÃ DUYỆT'); await expect(card).toContainText(s.submissionId.slice(0, 8));
      await expect(card).toContainText(new RegExp(`Điểm\\s*${String((evidence.grades as Record<number, number>)[s.n]).replace('.', '\\.')}`));
      await expect(card).toContainText(/v\d+ · lần nộp 1/);
    }
    for (const i of [...REJECT, ...PENDING]) await expect(win.locator(`article.program-card[data-submission-id="${students[i]!.submissionId}"]`)).toHaveCount(0);
    await shot(win, 'ten-08-desktop-approved-programs-6');
  } finally { await app.close(); }
});

test('6. Approval safety: revoked, student removed, changed plan hash, newer version, Lab Session ended - none of them ever runs, none is re-queued', async ({ page }) => {
  const exec = (i: number) => execOf(students[i]!.submissionId);
  const [revoked, removed, tampered, superseded] = [APPROVE[0]!, APPROVE[1]!, APPROVE[2]!, APPROVE[3]!];
  // (a) the Instructor revokes before execution
  expect((await call(page, instructor, 'POST', `/robot-executions/${exec(revoked)}/stop`, {})).status).toBe(200);
  expect(stateOf(exec(revoked))).toBe('CANCELLED|');
  expect(deviceCall('POST', `/devices/me/robot-executions/${exec(revoked)}/claim`, {}).body.code).toBe('NOT_CLAIMABLE');
  // (b) the Student is removed from the class
  psql(`update public.learning_classroom_members set status='removed' where classroom_id='${CL}' and user_id='${students[removed]!.userId}'`);
  // through the real `edge --run` the Desktop starts: the refusal comes back as a code the Operator screen explains, not as a crash
  const refusedRun = await edge('--run', exec(removed));
  expect(refusedRun.find((m) => m.type === 'result')).toMatchObject({ state: 'NOT_STARTED', code: 'STUDENT_NOT_ACTIVE' });
  expect(stateOf(exec(removed))).toBe('CANCELLED|STUDENT_NOT_ACTIVE');
  // (c) the submission itself can never be edited after submit (database trigger); a plan hash that no longer matches cancels the approval
  expect(() => psql(`update public.learning_submissions set submitted_program='{}'::jsonb where id='${students[tampered]!.submissionId}'`)).toThrow(/immutable/);
  psql(`update public.python_robot_executions set plan_sha256=repeat('0',64) where id='${exec(tampered)}'`);
  expect(deviceCall('POST', `/devices/me/robot-executions/${exec(tampered)}/claim`, {}).body.code).toBe('SUBMISSION_CHANGED');
  expect(stateOf(exec(tampered))).toBe('CANCELLED|SUBMISSION_CHANGED');
  // (d) the Student submits a newer version (second attempt): the approved older version no longer runs and leaves the queue
  const s = students[superseded]!; const old = exec(superseded);
  const second = await call(page, s.token, 'POST', '/me/python-jobs', { organizationId: ORG, classroomAssignmentId: s.classroomAssignmentId, source: PROGRAM(s.n + 20), idempotencyKey: `ten-v2-${s.userId}` });
  expect(second.status, JSON.stringify(second.body)).toBe(201);
  let job: any = second.body;
  for (let i = 0; i < 90 && !job.finishedAt; i += 1) { await page.waitForTimeout(1000); job = (await call(page, s.token, 'GET', `/me/python-jobs/${second.body.id}`)).body; }
  expect(job.result.evaluation.verdict).toBe('PASS');
  const resubmitted = await call(page, s.token, 'POST', `/me/python-jobs/${job.id}/submit`, { classroomAssignmentId: s.classroomAssignmentId });
  expect(resubmitted.status, JSON.stringify(resubmitted.body)).toBe(200);
  expect((await listed()).map((e) => e.id)).not.toContain(old);
  expect(deviceCall('POST', `/devices/me/robot-executions/${old}/claim`, {}).body.code).toBe('SUBMISSION_SUPERSEDED');
  expect(stateOf(old)).toBe('CANCELLED|SUBMISSION_SUPERSEDED');
  expect(psql(`select count(*) from public.python_robot_executions where submission_id='${resubmitted.body.submissionId}'`)).toBe('0');   // the new version is NOT approved
  // what is still queued: exactly the two untouched approvals
  const left = (await listed()).filter((e) => students.some((x) => x.submissionId === e.submissionId));
  expect(left.map((e) => e.submissionId).sort()).toEqual([APPROVE[4]!, APPROVE[5]!].map((i) => students[i]!.submissionId).sort());
  evidence.invariants = { revoked: stateOf(exec(revoked)), studentRemoved: stateOf(exec(removed)), planHashChanged: stateOf(exec(tampered)), newerVersion: stateOf(old) };
});

test('7. Execution on the fake follower: duplicate claim, one program at a time, COMPLETED reaches the Student; a late report never rewrites it', async ({ page }) => {
  const [a, b] = [APPROVE[4]!, APPROVE[5]!].map((i) => ({ student: students[i]!, id: execOf(students[i]!.submissionId) }));
  const claim = deviceCall('POST', `/devices/me/robot-executions/${a.id}/claim`, {});
  expect(claim.status).toBe(200); expect(claim.body.state).toBe('CLAIMED');
  expect(deviceCall('POST', `/devices/me/robot-executions/${a.id}/claim`, {}).body.state).toBe('CLAIMED');   // the same device repeats the claim: idempotent
  const busy = deviceCall('POST', `/devices/me/robot-executions/${b.id}/claim`, {});
  expect(busy.status).toBe(409); expect(busy.body.code).toBe('ROBOT_BUSY');                                 // one program per robot; the other stays queued
  expect(stateOf(b.id)).toBe('APPROVED|');
  expect((await listed()).map((e) => e.id)).toContain(b.id);
  // the claimant reports: heartbeat keeps it RUNNING, the final report is COMPLETED; the same Student sees it
  expect(deviceCall('POST', `/devices/me/robot-executions/${a.id}/heartbeat`, {}).body).toEqual({ stop: false });
  expect(stateOf(a.id)).toBe('RUNNING|');
  expect(deviceCall('POST', `/devices/me/robot-executions/${a.id}/result`, { state: 'COMPLETED', code: null, stepsDone: 4, engine: 'fake-follower', physical: false }).body.state).toBe('COMPLETED');
  expect(stateOf(a.id)).toBe('COMPLETED|');
  const mine = (await call(page, a.student.token, 'GET', '/me/robot-executions')).body as Array<{ id: string; state: string }>;
  expect(mine.find((e) => e.id === a.id)?.state).toBe('COMPLETED');
  // a late FAILED report (a second report of the same execution) cannot rewrite the terminal state
  const late = deviceCall('POST', `/devices/me/robot-executions/${a.id}/result`, { state: 'FAILED', code: 'LATE', stepsDone: 0, engine: 'fake-follower', physical: false });
  expect(late.body.state).toBe('COMPLETED');
  expect(stateOf(a.id)).toBe('COMPLETED|');
  // the robot is free again: the next program runs through the REAL Edge command the Desktop spawns (MuJoCo-checked plan, fake follower)
  const c = { student: students[PENDING[1]!]!, id: '' };
  const approvedC = await call(page, instructor, 'POST', `/submissions/${c.student.submissionId}/robot-executions`, { robotId: ROBOT });
  expect(approvedC.status, JSON.stringify(approvedC.body)).toBe(201); c.id = approvedC.body.id;
  const run = edgeProcess('--run', c.id);
  const result = await (async () => { for (let i = 0; i < 240; i += 1) { const r = run.messages.find((m) => m.type === 'result'); if (r) return r; await new Promise((x) => setTimeout(x, 500)); } throw new Error(`no result: ${run.stderr()}`); })();
  run.child.stdin.end(); await run.done;
  expect(result.state).toBe('COMPLETED');
  await expect.poll(() => stateOf(c.id), { timeout: 30_000 }).toBe('COMPLETED|');
  expect(psql(`select engine||'|'||physical from public.python_robot_executions where id='${c.id}'`)).toBe('fake-follower|false');
  expect(((await call(page, c.student.token, 'GET', '/me/robot-executions')).body as Array<{ id: string; state: string }>).find((e) => e.id === c.id)?.state).toBe('COMPLETED');
  evidence.edgeRun = { executionId: c.id, student: c.student.name, state: 'COMPLETED' };
  evidence.completed = { executionId: a.id, student: a.student.name, state: 'COMPLETED' };
  await browserSignIn(page, a.student);
  await page.goto(`/my-learning/${a.student.classroomAssignmentId}`);
  await expect(page.getByTestId('physical-latest')).toHaveAttribute('data-state', 'COMPLETED', { timeout: 30_000 });
  await shot(page, 'ten-09-student-completed');
});

test('8. Stop synchronization: Operator presses Stop in the Desktop -> STOPPED at the Edge, in the Desktop, on the Web LMS and for the Student; a delayed COMPLETED cannot overwrite it', async ({ page }) => {
  test.skip(!APP, 'VISTA_E2E_DESKTOP_APP is not set');
  const target = students[APPROVE[5]!]!; const id = execOf(target.submissionId);
  expect(stateOf(id)).toBe('APPROVED|');
  const app = await launchDesktop(page);
  try {
    const win = await app.firstWindow(); await win.waitForLoadState('domcontentloaded');
    await operatorSignIn(win);
    await win.locator('button[data-k="programs"]').click();
    const card = win.locator(`article.program-card[data-submission-id="${target.submissionId}"]`);
    await expect(card).toBeVisible({ timeout: 60_000 });
    await win.evaluate(() => { window.confirm = () => true; });
    await card.getByRole('button', { name: 'Start Execution' }).click();
    const stop = win.locator('button.execution-stop').first();
    await stop.waitFor({ state: 'visible', timeout: 60_000 });          // the Desktop shows STOP while the approved program runs
    await expect.poll(() => stateOf(id), { timeout: 30_000 }).toMatch(/^(CLAIMED|RUNNING)/);
    await shot(win, 'ten-10-desktop-running');
    await stop.click();                                                  // the Operator presses STOP in the Desktop
    await expect.poll(() => stateOf(id), { timeout: 60_000 }).toMatch(/^STOPPED/);
    await expect(win.locator('body')).toContainText(/STOPPED|Đã dừng|đã dừng/i, { timeout: 30_000 });
    await shot(win, 'ten-11-desktop-stopped');
    evidence.desktopStop = { executionId: id, finalState: stateOf(id) };
  } finally { await app.close(); }
});

test('9. After Stop: the delayed completion is refused, the Web LMS and the Student show the same final state; the Lab Session ending removes what still waits', async ({ page }) => {
  const target = students[APPROVE[5]!]!; const id = execOf(target.submissionId);
  const final = stateOf(id);
  expect(final, 'the Operator STOP in the Desktop ended the run').toMatch(/^STOPPED/);
  const late = deviceCall('POST', `/devices/me/robot-executions/${id}/result`, { state: 'COMPLETED', code: null, stepsDone: 99, engine: 'fake-follower', physical: false });
  expect(late.body.state).toBe('STOPPED');
  expect(stateOf(id)).toBe(final);
  const forInstructor = (await call(page, instructor, 'GET', `/submissions/${target.submissionId}/robot-executions`)).body as Array<{ id: string; state: string }>;
  expect(forInstructor.find((e) => e.id === id)?.state).toBe('STOPPED');
  const mine = (await call(page, target.token, 'GET', '/me/robot-executions')).body as Array<{ id: string; state: string }>;
  expect(mine.find((e) => e.id === id)?.state).toBe('STOPPED');
  await browserSignIn(page, target);
  await page.goto(`/my-learning/${target.classroomAssignmentId}`);
  await expect(page.getByTestId('physical-latest')).toHaveAttribute('data-state', 'STOPPED', { timeout: 30_000 });
  await shot(page, 'ten-12-student-stopped');
  evidence.stopSync = { executionId: id, edge: 'STOPPED', desktop: 'STOPPED', webLms: 'STOPPED', student: 'STOPPED', lateCompletionRefused: true };
  // the Lab Session ends: an approval that still waits can no longer be listed or claimed
  const waiting = students[APPROVE[0]!]!;   // already cancelled; use a fresh approval of a pending student to prove the session rule
  const extra = await call(page, instructor, 'POST', `/submissions/${students[PENDING[0]!]!.submissionId}/robot-executions`, { robotId: ROBOT });
  expect(extra.status, JSON.stringify(extra.body)).toBe(201);
  expect(waiting).toBeTruthy();
  psql(`update public.classroom_lab_sessions set state='released', ended_at=now(), ended_by_role='instructor' where classroom_id='${CL}' and robot_id='${ROBOT}' and state='active'`);
  expect((await listed()).map((e) => e.id)).not.toContain(extra.body.id);
  expect(deviceCall('POST', `/devices/me/robot-executions/${extra.body.id}/claim`, {}).body.code).toBe('LAB_SESSION_REQUIRED');
  evidence.sessionEnded = { executionId: extra.body.id, claim: 'LAB_SESSION_REQUIRED' };
  saveEvidence();
});

test.afterAll(() => saveEvidence());

async function launchDesktop(page: Page) {
  const userData = process.env.VISTA_E2E_DESKTOP_USERDATA!;
  expect(userData, 'VISTA_E2E_DESKTOP_USERDATA (scripts/defense_desktop_station_fixture.py)').toBeTruthy();
  return _electron.launch({ executablePath: APP!, args: ['--no-sandbox', ...(APP_DIR ? [APP_DIR] : [])], timeout: 60_000, env: { ...process.env as Record<string, string>, NODE_ENV: 'test', VISTA_ELECTRON_DISABLE_GPU: '1',
    VISTA_DESKTOP_TEST_USER_DATA: userData, VISTA_EDUCATION_API: apiBase, VISTA_SUPABASE_URL: `http://127.0.0.1:${process.env.VISTA_E2E_JWKS_PORT}`, VISTA_SUPABASE_ANON_KEY: 'local-demo-anon-key-not-a-secret' } });
}
async function operatorSignIn(win: Page) {
  // 0.3.10 opens straight on the Operator login (Operator-only Desktop); an older build shows an entry button first
  const entry = win.getByRole('button', { name: /Đăng nhập người vận hành/ });
  if (await entry.isVisible({ timeout: 3000 }).catch(() => false)) await entry.click();
  await win.locator('input[type="email"]').fill(process.env.VISTA_E2E_OPERATOR_EMAIL!);
  await win.locator('input[type="password"]').fill(process.env.VISTA_E2E_OPERATOR_PASSWORD!);
  await win.getByRole('button', { name: 'Đăng nhập Operator' }).click();
  await expect(win.getByText('Operator mode').first()).toBeVisible({ timeout: 30_000 });
}
