import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';
import { blockBox, dragFromFlyout, waitForBlocklyReady } from './helpers/blockly';
import { psql } from './helpers/e2e-database';

/**
 * Independent Coding Studio submission on the disposable stack (real browser -> real API -> real PostgreSQL -> real MuJoCo Edge):
 * a Student writes a Blockly or a Python program WITHOUT any Assignment, simulates it on MuJoCo and sends it for review; the Instructor reads it, scores it,
 * publishes feedback (Gradebook and progression untouched), approves it for a robot as a SEPARATE decision; the Edge command the Desktop starts runs it on the
 * FAKE follower (no robot, no serial port) and the result links back to the request. An old Edge (no `sources`) never sees the item.
 * Needs VISTA_E2E_EDGE_PYTHON (mujoco, numpy, cryptography) and VISTA_E2E_EDGE_IDENTITY (scripts/defense_demo_device.py).
 */
const PYTHON = process.env.VISTA_E2E_EDGE_PYTHON;
const IDENTITY = process.env.VISTA_E2E_EDGE_IDENTITY;
const shots = process.env.VISTA_E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };
test.skip(!PYTHON || !IDENTITY, 'no Edge runtime: set VISTA_E2E_EDGE_PYTHON and VISTA_E2E_EDGE_IDENTITY');
test.describe.configure({ mode: 'serial' });

const edge = (extraEnv: Record<string, string>, ...args: string[]) => new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
  const child = spawn(PYTHON!, ['-m', 'vista_edge.robot_execution', '--identity', IDENTITY!, ...args], { cwd: path.resolve(process.cwd(), '../../edge/ubuntu-agent'), env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...extraEnv } });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
  child.on('error', reject);
  child.on('close', (code) => (code === 0 ? resolve(out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l))) : reject(new Error(`edge exited ${code}: ${err || out}`))));
});

const count = (sql: string) => Number(psql(sql));
const GRADEBOOK = "select (select count(*) from public.learning_submissions)||'|'||(select count(*) from public.learning_assignment_attempts)||'|'||(select count(*) from public.learning_assessments)";
let before = '';
const ids: Record<string, string> = {};
const RUN = Date.now().toString(36).slice(-5);          // titles are unique per run, so the spec is repeatable on one disposable database
const T_BLOCKLY = `Blockly home demo ${RUN}`; const T_PYTHON = `Python shoulder demo ${RUN}`;

async function sendForReview(page: Page, title: string) {
  await page.getByRole('button', { name: 'Submit for Review' }).click();
  const dialog = page.getByTestId('submit-review-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Simulation evidence/i).first()).toBeVisible();
  await dialog.getByLabel('Title').fill(title);
  await dialog.getByLabel(/What should the Instructor look at/).fill('Please check the motion and the timing.');
  await shot(page, `cs-dialog-${title.includes('Blockly') ? 'blockly' : 'python'}`);
  await page.getByRole('button', { name: 'Send for review' }).click();
  await expect(page.getByText('Sent for review')).toBeVisible({ timeout: 30_000 });
}

test('B. Student Blockly with NO assignment: simulate on MuJoCo, then Submit for Review', async ({ page }) => {
  test.setTimeout(240_000);
  const f = await loadFixture();
  before = psql(GRADEBOOK);
  await signIn(page, f, 'student');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/blockly-lab');
  await waitForBlocklyReady(page);
  await expect(page.getByRole('button', { name: /Submit to assignment/ })).toHaveCount(0);   // no assignment is attached
  await dragFromFlyout(page, 'Program', /when\s*program\s*starts/i, { x: 700, y: 250 });
  const start = await blockBox(page, /when\s*program\s*starts/i);
  await dragFromFlyout(page, 'Movement', /go\s*to\s*home/i, { x: start.x + 20, y: start.y + start.height + 16 });
  await expect(page.getByTestId('generated-python').or(page.getByTestId('generated-python-panel')).first()).toContainText('robot.home()');
  await page.getByRole('button', { name: /Run & Evaluate/ }).click();
  await expect(page.getByTestId('no-automatic-evaluation')).toBeVisible({ timeout: 120_000 });   // free studio: no rubric, so no verdict and no score
  await shot(page, 'cs-blockly-simulated');
  await sendForReview(page, T_BLOCKLY);
  expect(psql(`select language||'|'||(blockly_workspace is not null)||'|'||(select count(*) from public.coding_studio_requests where title='${T_BLOCKLY}') from public.coding_studio_requests where title='${T_BLOCKLY}'`)).toBe('blockly|true|1');
  ids.blockly = psql(`select id from public.coding_studio_requests where title='${T_BLOCKLY}'`);
});

test('A. Student Python with NO assignment: simulate on MuJoCo, then Submit for Review; My Requests shows both', async ({ page }) => {
  test.setTimeout(240_000);
  const f = await loadFixture();
  await signIn(page, f, 'student');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/python-lab');
  await page.locator('.cm-content').click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  await page.keyboard.insertText('robot.home()\nrobot.move_joint("shoulder_pan", 25, 2)\nrobot.wait(1)\n');
  await page.getByRole('button', { name: /Run & Evaluate/ }).click();
  await expect(page.getByTestId('run-phase')).toHaveText('Completed', { timeout: 120_000 });
  await shot(page, 'cs-python-simulated');
  await sendForReview(page, T_PYTHON);
  ids.python = psql(`select id from public.coding_studio_requests where title='${T_PYTHON}'`);
  expect(ids.python).toBeTruthy();
  await page.goto('/coding-requests');
  await expect(page.getByTestId('my-coding-requests')).toBeVisible();
  await expect(page.getByTestId('request-row').filter({ hasText: RUN })).toHaveCount(2);
  await shot(page, 'cs-my-requests');
  const my = await page.evaluate(() => document.body.innerText);
  expect(my).not.toMatch(/undefined|null|\[object/);
  // not in My Learning: nothing was added to a course, assignment or gradebook
  expect(psql(GRADEBOOK)).toBe(before);
});

test('C. Instructor sees both kinds apart from Assignment submissions, scores, gives feedback (Gradebook untouched) and approves the robot separately', async ({ page }) => {
  test.setTimeout(240_000);
  const f = await loadFixture();
  const classroom = String(f.classroomId); const robot = String(f.allocatedRobotId);
  await signIn(page, f, 'instructor');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/teacher/coding-studio');
  await expect(page.getByTestId('teacher-coding-requests')).toBeVisible();
  await expect(page.getByTestId('request-row').filter({ hasText: RUN })).toHaveCount(2);
  const list = await page.getByTestId('teacher-coding-requests').innerText();
  expect(list).toMatch(/Blockly/); expect(list).toMatch(/Python/);
  expect(list).not.toMatch(/undefined|null/);
  await shot(page, 'cs-instructor-list');

  await page.goto(`/teacher/coding-studio/${ids.python}`);
  const detail = page.getByTestId('coding-request-detail');
  await expect(detail).toBeVisible();
  await expect(detail).toContainText(T_PYTHON);
  await expect(detail).toContainText('robot.move_joint');
  await expect(detail).toContainText('Separate from the Gradebook');
  await expect(detail).toContainText(/MuJoCo|mujoco/);
  expect((await detail.innerText())).not.toMatch(/undefined|null/);
  await shot(page, 'cs-instructor-detail-python');
  await detail.getByLabel(/Score/).fill('88');
  await detail.getByLabel('Feedback').fill('Clean and safe. Next time add a closing wait.');
  await detail.getByRole('button', { name: 'Publish Feedback' }).click();
  await expect(detail.getByText('Feedback published to the student.')).toBeVisible();
  // the score never reached the Gradebook, progression or any assignment table, and nothing was approved for a robot by it
  expect(psql(GRADEBOOK)).toBe(before);
  expect(count(`select count(*) from public.python_robot_executions where coding_studio_request_id='${ids.python}'`)).toBe(0);

  await page.goto(`/teacher/coding-studio/${ids.blockly}`);
  await expect(page.getByTestId('coding-request-detail')).toContainText(T_BLOCKLY);
  await expect(page.getByTestId('blockly-readonly')).toBeVisible();
  await shot(page, 'cs-instructor-detail-blockly');

  // physical approval is the Instructor's separate, explicit decision: robot allocation + lab session as for an assignment, then approve this request
  const admin = await signIn(page, f, 'schoolAdmin');
  expect([201, 409]).toContain((await call(page, admin, 'POST', `/education-admin/classrooms/${classroom}/robot-allocations`, { robotId: robot })).status);
  const teacher = await signIn(page, f, 'instructor');
  expect([200, 201, 409]).toContain((await call(page, teacher, 'POST', `/classrooms/${classroom}/lab-sessions`, { robotId: robot, durationMinutes: 30 })).status);
  await page.goto(`/teacher/coding-studio/${ids.python}`);
  await expect(page.getByRole('button', { name: /Review & Approve/ })).toBeVisible();
  const first = await call(page, teacher, 'POST', `/coding-studio/requests/${ids.python}/robot-executions`, { robotId: robot });
  expect(first.status, JSON.stringify(first.body)).toBe(200);   // Coding Studio actions answer 200 (idempotent), unlike the Assignment create (201)
  ids.execution = (first.body as { id: string }).id;
  const again = await call(page, teacher, 'POST', `/coding-studio/requests/${ids.python}/robot-executions`, { robotId: robot });
  expect((again.body as { id: string }).id).toBe(ids.execution);            // double click / retry is idempotent
  await page.reload();
  await shot(page, 'cs-instructor-approved');
});

// VISTA_E2E_KEEP_APPROVED=1 stops after the approval so the approved program stays in the queue for the Desktop spec
test('E. Old Edge does not see the Coding Studio execution; the new Edge does, runs it on the FAKE follower, and the result links back to the request', async ({ page }) => {
  test.skip(process.env.VISTA_E2E_KEEP_APPROVED === '1', 'the approved program is left in the Operator queue');
  test.setTimeout(240_000);
  const f = await loadFixture();
  const old = (await edge({}, '--list')).find((m) => m.type === 'list')!.executions as Array<{ id: string }>;
  expect(old.map((e) => e.id)).not.toContain(ids.execution);                  // an Edge/Desktop that does not ask for sources only gets Assignment items
  const next = (await edge({ VISTA_QUEUE_SOURCES: 'ASSIGNMENT,CODING_STUDIO' }, '--list')).find((m) => m.type === 'list')!.executions as Array<{ id: string; sourceType?: string; codingStudioRequestId?: string }>;
  const item = next.find((e) => e.id === ids.execution)!;
  expect(item.sourceType).toBe('CODING_STUDIO'); expect(item.codingStudioRequestId).toBe(ids.python);
  const result = (await edge({ VISTA_QUEUE_SOURCES: 'ASSIGNMENT,CODING_STUDIO' }, '--run', ids.execution)).find((m) => m.type === 'result')!;
  expect(result.state).toBe('COMPLETED');
  await expect.poll(() => psql(`select state||'|'||engine||'|'||physical||'|'||source_type||'|'||coalesce(submission_id::text,'none') from public.python_robot_executions where id='${ids.execution}'`)).toBe('COMPLETED|fake-follower|false|CODING_STUDIO|none');
  await signIn(page, f, 'student');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/coding-requests');
  await page.getByTestId('request-row').filter({ hasText: T_PYTHON }).getByRole('button', { name: 'Details' }).click();
  await expect(page.getByTestId('request-detail')).toContainText(/COMPLETED/i, { timeout: 30_000 });
  await expect(page.getByTestId('request-detail')).toContainText('Clean and safe');
  await shot(page, 'cs-student-result');
  expect((await page.getByTestId('request-detail').innerText())).not.toMatch(/undefined|null/);
});
