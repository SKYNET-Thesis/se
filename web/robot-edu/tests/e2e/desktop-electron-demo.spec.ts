import { mkdirSync } from 'node:fs';
import { _electron, expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * FINAL DEFENSE E2E with the PACKAGED Desktop (VISTA_E2E_DESKTOP_APP = the installed-layout executable of 0.3.7, extracted from the .deb into a temp folder, never installed):
 * Instructor approves in the UI5 dialog (real Chrome) -> grade and release -> the Desktop Operator signs in (Electron), sees that execution under Approved Programs, confirms and starts it on
 * the FAKE follower -> the result reaches the server -> the Student sees it on the Web. Needs the stack of scripts/defense_demo_local.sh, a submitted Blockly work (web-closure.spec.ts),
 * a station provisioned by scripts/defense_demo_device.py and scripts/defense_desktop_station_fixture.py. No robot, no serial, no commissioning file.
 * Skipped only when the Desktop executable is not provided (CI has no packaged Desktop).
 */
const APP = process.env.VISTA_E2E_DESKTOP_APP;
const shots = process.env.VISTA_E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };
test.skip(!APP, 'VISTA_E2E_DESKTOP_APP (packaged Desktop executable) is not set');

test('Instructor approval -> grade -> Desktop Electron Operator starts it on the fake follower -> Student sees the result', async ({ page }) => {
  test.setTimeout(300_000);
  const f = await loadFixture(); const CL = String(f.classroomId); const robot = String(f.allocatedRobotId);
  const sid = psql(`select s.id from public.learning_submissions s join public.learning_assignment_attempts a on a.id=s.attempt_id join public.learning_classroom_assignments ca on ca.id=a.classroom_assignment_id where ca.classroom_id='${CL}' and s.submitted_workspace->>'language'='python' limit 1`);
  expect(sid, 'a submitted Python work with no earlier approval exists (run web-closure.spec.ts first)').toBeTruthy();
  const open = psql(`select id from public.python_robot_executions where robot_id='${robot}' and state in ('APPROVED','CLAIMED','RUNNING') limit 1`);
  const instructor = await signIn(page, f, 'instructor');
  if (open) await call(page, instructor, 'POST', `/robot-executions/${open}/stop`, {});
  psql(`delete from public.python_robot_executions where submission_id='${sid}' and state not in ('APPROVED','CLAIMED','RUNNING')`);   // disposable database: make the run repeatable
  const sa = await signIn(page, f, 'schoolAdmin');
  expect([201, 409]).toContain((await call(page, sa, 'POST', `/education-admin/classrooms/${CL}/robot-allocations`, { robotId: robot })).status);
  await signIn(page, f, 'instructor');
  expect([200, 201, 409]).toContain((await call(page, instructor, 'POST', `/classrooms/${CL}/lab-sessions`, { robotId: robot, durationMinutes: 30 })).status);

  // 1. Instructor approval in the UI5 dialog (Fake Follower / Simulation Run)
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/teacher/classes/${CL}/submissions/${sid}`);
  await expect(page.getByTestId('approval-eligibility')).toHaveAttribute('data-eligible', 'true', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Review & Approve' }).click();
  await expect(page.getByRole('dialog')).toContainText('Fake Follower / Simulation Run');
  await page.getByRole('button', { name: 'Approve for Simulation Run' }).click();
  await expect(page.getByRole('dialog').getByText(/Approved/).first()).toBeVisible({ timeout: 30_000 });
  await shot(page, 'd1-instructor-approved');
  const exec = psql(`select id from public.python_robot_executions where submission_id='${sid}' and state='APPROVED' order by created_at desc limit 1`);
  expect(exec).toBeTruthy();

  // 2. grade and release (API; the grading screens have their own specs)
  const aId = psql(`select ca.assignment_id from public.learning_classroom_assignments ca join public.learning_assignment_attempts a on a.classroom_assignment_id=ca.id join public.learning_submissions s on s.attempt_id=a.id where s.id='${sid}'`);
  const attempt = psql(`select attempt_id from public.learning_submissions where id='${sid}'`);
  const rub = (await call(page, instructor, 'GET', `/classrooms/${CL}/assignments/${aId}/rubric`)).body as { criteria: Array<{ id: string; max_points?: number; maxPoints?: number }> };
  const scores = rub.criteria.map((c) => ({ criterionId: c.id, awardedPoints: c.max_points ?? c.maxPoints ?? 1 }));
  expect([200, 201, 409]).toContain((await call(page, instructor, 'POST', `/submissions/${sid}/assessment`, { scores, overallFeedback: 'Defense rehearsal grading.' })).status);
  expect([200, 201, 409]).toContain((await call(page, instructor, 'POST', `/attempts/${attempt}/release`, {})).status);

  // 3. the packaged Desktop, Operator mode
  const app = await _electron.launch({ executablePath: APP!, args: ['--no-sandbox'], timeout: 60_000, env: { ...process.env as Record<string, string>, NODE_ENV: 'test', VISTA_ELECTRON_DISABLE_GPU: '1',
    VISTA_DESKTOP_TEST_USER_DATA: process.env.VISTA_E2E_DESKTOP_USERDATA!, VISTA_EDUCATION_API: process.env.VISTA_E2E_API_BASE_URL!, VISTA_SUPABASE_URL: `http://127.0.0.1:${process.env.VISTA_E2E_JWKS_PORT}`, VISTA_SUPABASE_ANON_KEY: 'local-demo-anon-key-not-a-secret' } });
  try {
    const win = await app.firstWindow(); await win.waitForLoadState('domcontentloaded');
    await win.getByRole('button', { name: /Đăng nhập người vận hành/ }).click();
    await win.locator('input[type="email"]').fill(process.env.VISTA_E2E_OPERATOR_EMAIL!);
    await win.locator('input[type="password"]').fill(process.env.VISTA_E2E_OPERATOR_PASSWORD!);
    await win.getByRole('button', { name: 'Đăng nhập Operator' }).click();
    await expect(win.getByText('Operator mode').first()).toBeVisible({ timeout: 30_000 });
    await shot(win, 'd2-desktop-operator-signed-in');
    await win.locator('button[data-k="programs"]').click();
    await expect(win.getByText('FOLLOWER GIẢ').first()).toBeVisible({ timeout: 30_000 });
    await expect(win.locator('body')).toContainText('Demo Student Level 2');
    await shot(win, 'd3-desktop-approved-programs');
    await win.evaluate(() => { window.confirm = () => true; });                       // the Operator's own confirmation (native dialogs are not scriptable in Electron)
    await win.getByRole('button', { name: 'Start Execution' }).click();
    await win.waitForTimeout(4000); await shot(win, 'd3b-desktop-after-start');
    await expect.poll(() => psql(`select state from public.python_robot_executions where id='${exec}'`), { timeout: 120_000, intervals: [2000] }).toBe('COMPLETED');
    await shot(win, 'd4-desktop-completed');
  } finally { await app.close(); }

  expect(psql(`select physical||'|'||engine||'|'||steps_done from public.python_robot_executions where id='${exec}'`)).toBe('false|fake-follower|4');

  // 4. the Student sees the result on the Web
  const stu = await signIn(page, f, 'student');
  const mine = (await call(page, stu, 'GET', '/me/robot-executions')).body as Array<{ id: string; state: string; engine: string; physical: boolean }>;
  expect(mine.find((e) => e.id === exec)).toMatchObject({ state: 'COMPLETED', engine: 'fake-follower', physical: false });
  const caId = psql(`select classroom_assignment_id from public.learning_assignment_attempts where id='${attempt}'`);
  await page.goto(`/my-learning/${caId}`); await page.waitForLoadState('networkidle');
  await expect(page.locator('body')).toContainText(/Completed|COMPLETED/);
  await shot(page, 'd5-student-result');
});
