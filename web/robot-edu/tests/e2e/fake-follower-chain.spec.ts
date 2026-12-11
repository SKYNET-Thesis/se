import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * The last half of the robot workflow on the disposable stack, after web-closure.spec.ts submitted programs: the Instructor approves one, then the Edge command the Desktop starts
 * (`vista_edge.robot_execution --list`, then `--run <id>` after the Operator confirmed) runs the approved plan on the FAKE follower, and the Student sees the
 * result. No commissioning file exists, so no real robot can be driven. The Desktop window itself is covered by desktop-electron-demo.spec.ts.
 * Needs VISTA_E2E_EDGE_PYTHON (mujoco, numpy, cryptography) and VISTA_E2E_EDGE_IDENTITY (scripts/defense_demo_device.py).
 */
const PYTHON = process.env.VISTA_E2E_EDGE_PYTHON;
const IDENTITY = process.env.VISTA_E2E_EDGE_IDENTITY;
const shots = process.env.VISTA_E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };
test.skip(!PYTHON || !IDENTITY, 'no Edge runtime: set VISTA_E2E_EDGE_PYTHON and VISTA_E2E_EDGE_IDENTITY');

/** One CLI call; stdin stays open for its whole life because a closed pipe means "STOP". */
const edge = (...args: string[]) => new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
  const child = spawn(PYTHON!, ['-m', 'vista_edge.robot_execution', '--identity', IDENTITY!, ...args], { cwd: path.resolve(process.cwd(), '../../edge/ubuntu-agent'), env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
  child.on('error', reject);
  child.on('close', (code) => (code === 0 ? resolve(out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l))) : reject(new Error(`edge exited ${code}: ${err || out}`))));
});

test('Instructor approval -> Operator run on the fake follower -> result reaches the Student', async ({ page }) => {
  test.setTimeout(240_000);
  const f = await loadFixture();
  const classroom = String(f.classroomId); const robot = String(f.allocatedRobotId);
  // A submitted program of this classroom (the approval DIALOG is covered by web-closure.spec.ts; here it is the same endpoint).
  const submission = psql(`select s.id from public.learning_submissions s join public.learning_assignment_attempts a on a.id=s.attempt_id join public.learning_classroom_assignments ca on ca.id=a.classroom_assignment_id
    where ca.classroom_id='${classroom}' and s.submitted_workspace->>'language'='python' order by s.submitted_at limit 1`);
  expect(submission, 'a submitted Python program exists (run web-closure.spec.ts first)').toBeTruthy();
  psql(`delete from public.python_robot_executions where submission_id='${submission}' and state not in ('APPROVED','CLAIMED','RUNNING')`); // disposable database: repeatable
  const admin = await signIn(page, f, 'schoolAdmin');
  expect([201, 409]).toContain((await call(page, admin, 'POST', `/education-admin/classrooms/${classroom}/robot-allocations`, { robotId: robot })).status);
  const teacher = await signIn(page, f, 'instructor');
  expect([200, 201, 409]).toContain((await call(page, teacher, 'POST', `/classrooms/${classroom}/lab-sessions`, { robotId: robot, durationMinutes: 30 })).status);
  const approval = await call(page, teacher, 'POST', `/submissions/${submission}/robot-executions`, { robotId: robot });
  expect(approval.status, JSON.stringify(approval.body)).toBe(201);
  const { id: execution } = approval.body as { id: string };

  const listed = (await edge('--list')).find((m) => m.type === 'list')!.executions as Array<{ id: string }>;
  expect(listed.map((e) => e.id)).toContain(execution);
  const result = (await edge('--run', execution)).find((m) => m.type === 'result')!;
  expect(result.state).toBe('COMPLETED');
  await expect.poll(() => psql(`select state||'|'||engine||'|'||physical from public.python_robot_executions where id='${execution}'`)).toBe('COMPLETED|fake-follower|false');

  const student = await signIn(page, f, 'student');
  const mine = (await call(page, student, 'GET', '/me/robot-executions')).body as Array<{ id: string; state: string }>;
  expect(mine.find((e) => e.id === execution)?.state).toBe('COMPLETED');
  const assignment = psql(`select a.classroom_assignment_id from public.learning_assignment_attempts a join public.learning_submissions s on s.attempt_id=a.id where s.id='${submission}'`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/my-learning/${assignment}`);
  await expect(page.getByTestId('physical-latest')).toHaveAttribute('data-state', 'COMPLETED', { timeout: 30_000 });
  await page.getByTestId('physical-demonstration').scrollIntoViewIfNeeded();
  await shot(page, 'chain-student-result');

  // What the Instructor sees of the same work: the submitted program in the shared editor theme.
  await signIn(page, f, 'instructor');
  await page.goto(`/teacher/classes/${classroom}/submissions/${submission}`);
  await expect(page.locator('.cm-editor').first()).toContainText('robot.', { timeout: 30_000 });
  expect(await page.locator('.cm-editor').first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(249, 249, 249)');
  await page.locator('.cm-editor').first().scrollIntoViewIfNeeded();
  await shot(page, 'chain-instructor-submission');

  // And the Python starter-code editor the Instructor writes an assignment with.
  await page.goto(`/teacher/assignments/new?classroomId=${classroom}`);
  await page.getByRole('radiogroup', { name: 'Assignment type' }).getByText('Python Programming').click();
  const starter = page.getByRole('group', { name: 'Starter code editor' });
  await expect(starter.locator('.cm-editor')).toBeVisible({ timeout: 30_000 });
  await starter.locator('.cm-content').click();
  await page.keyboard.insertText('robot.home()\nrobot.wait(1)\n');
  await expect(starter.locator('.cm-content')).toContainText('robot.wait(1)');
  await starter.scrollIntoViewIfNeeded();
  await shot(page, 'chain-instructor-authoring');
});
