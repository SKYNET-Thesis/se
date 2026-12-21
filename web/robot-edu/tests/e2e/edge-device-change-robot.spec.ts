import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { call, loadFixture, signIn } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * A School Admin changes the robot of a station: real browser, real API, real PostgreSQL. The change is the existing revoke-and-register flow done in one
 * step; it never transfers robot ownership, never ends a Lab Session, and never touches a simulation device. Moves nothing.
 */
const run = Date.now().toString(36);
const shots = process.env.VISTA_E2E_SHOTS;
const shot = async (page: import('@playwright/test').Page, name: string) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }); };

test('Change robot: one step, confirms the new code, refuses while the robot is in use, protects the simulation device and other schools', async ({ page }) => {
  const fixture = await loadFixture();
  const f = fixture as unknown as { allocatedRobotId: string; replacementRobotId: string; expiredRobotId: string; classroomId: string; schoolId: string; users: Record<string, { userId: string }> };
  const q = (sql: string) => psql(sql);
  await page.goto('/');
  // two fresh robots owned by this school, so no state left by other specs matters
  const sysToken = await signIn(page, fixture, 'admin');
  const mk = async (tag: string) => {
    const r = await call(page, sysToken, 'POST', '/education-admin/robots', { serialNo: `CHG-${tag}-${run}`, name: `Change ${tag} ${run}`, ownerOrganizationId: f.schoolId });
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    return r.body.id as string;
  };
  const [robotA, robotB] = [await mk('A'), await mk('B')];
  const adminToken = await signIn(page, fixture, 'schoolAdmin');
  await page.goto('/school/devices');
  await expect(page.getByRole('heading', { name: 'Edge devices' })).toBeVisible();

  // the station is registered for robot A and a simulation device stays unbound
  const station = `Change ${run}`; const sim = `Sim ${run}`;
  const select = page.getByLabel('Robot served by this device');
  await expect(select.locator(`option[value="${robotA}"]`)).toHaveCount(1);
  await expect(select.locator(`option[value="${robotB}"]`)).toHaveCount(1);
  const options = await select.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value).filter(Boolean));
  await page.getByLabel('Device name').fill(station);
  await select.selectOption(robotA);
  await page.getByRole('button', { name: 'Generate enrollment code' }).click();
  await expect(page.getByTestId('enrollment-panel')).toBeVisible();
  await page.getByLabel('Device name').fill(sim);
  await select.selectOption('');
  await page.getByRole('button', { name: 'Generate enrollment code' }).click();
  await expect(page.getByTestId(`device-${sim}`)).toBeVisible();
  const state = (name: string) => q(`SELECT coalesce(robot_id::text,'none') || ' ' || status FROM public.robot_devices WHERE name='${name}' ORDER BY created_at DESC LIMIT 1`);
  expect(state(station)).toBe(`${robotA} pending`);
  expect(state(sim)).toBe('none pending');
  await shot(page, 'change-robot-1-before');

  // only a device that serves a robot offers the action
  await expect(page.getByTestId(`device-${sim}`).getByRole('button', { name: 'Change robot' })).toHaveCount(0);
  const row = page.getByTestId(`device-${station}`);
  await row.getByRole('button', { name: 'Change robot' }).click();
  const panel = page.getByRole('group', { name: `Change the robot of ${station}` });
  await expect(panel).toBeVisible();
  await expect(panel.getByLabel('New robot')).not.toHaveValue(robotA);   // the current robot is never offered
  await panel.getByLabel('New robot').selectOption(robotB);
  await shot(page, 'change-robot-2-panel');

  // a robot the school may no longer use is refused with a clear reason, and the form stays for another choice
  if (options.includes(f.expiredRobotId)) {
    await panel.getByLabel('New robot').selectOption(f.expiredRobotId);
    await panel.getByRole('button', { name: 'Change robot and generate code' }).click();
    await expect(panel.getByRole('alert')).toContainText('Robot was not found for this organization');
    expect(state(station)).toBe(`${robotA} pending`);
    await panel.getByLabel('New robot').selectOption(robotB);
  }

  // conflict: an open Lab Session on robot A blocks the change, says why, changes nothing
  const sessionId = q(`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,expires_at) VALUES('${f.schoolId}','${f.classroomId}','${robotA}','${f.users.instructor!.userId}',now()+interval '1 hour') RETURNING id`).split('\n')[0]!;
  await panel.getByRole('button', { name: 'Change robot and generate code' }).click();
  await expect(panel.getByRole('alert')).toContainText('open Lab Session');
  expect(state(station)).toBe(`${robotA} pending`);
  expect(q(`SELECT count(*) FROM public.robot_devices WHERE name LIKE '%${run}%' AND status<>'revoked'`)).toBe('2');
  expect(q(`SELECT state FROM public.classroom_lab_sessions WHERE id='${sessionId}'`)).toBe('active');   // the session was not ended
  await shot(page, 'change-robot-3-conflict');
  q(`UPDATE public.classroom_lab_sessions SET state='released', ended_at=now(), ended_by_role='system' WHERE id='${sessionId}'`);

  // retry works; a double click sends one request
  const requests: string[] = [];
  page.on('request', (r) => { if (r.url().endsWith('/replace-robot')) requests.push(r.method()); });
  const confirm = panel.getByRole('button', { name: 'Change robot and generate code' });
  // the real request is only held for 2 s so the loading state can be seen and captured; it still reaches the real API
  await page.route('**/replace-robot', async (route) => { await new Promise((r) => setTimeout(r, 2000)); await route.continue(); });
  await confirm.dblclick();
  await expect(page.getByTestId('change-progress')).toBeVisible();
  await expect(confirm).toBeDisabled();
  await shot(page, 'change-robot-3b-loading');
  await expect(page.getByTestId('change-done')).toContainText('Done. The robot was changed');
  await expect(page.getByTestId('enroll-command')).toBeVisible();
  expect(requests).toHaveLength(1);
  expect((await page.getByTestId('enroll-command').innerText()).trim()).toMatch(/^[A-Za-z0-9_-]{24,80}$/);
  await expect(page.getByTestId('enrollment-panel')).toContainText('open VISTA Lab Station');
  expect(q(`SELECT robot_id || ' ' || status FROM public.robot_devices WHERE name='${station}' AND status='revoked'`)).toBe(`${robotA} revoked`);
  expect(q(`SELECT count(*) FROM public.robot_devices WHERE robot_id='${robotB}' AND status='pending' AND created_at > now() - interval '5 minutes'`)).not.toBe('0');
  expect(state(sim)).toBe('none pending');                                                          // the simulation device is untouched
  await shot(page, 'change-robot-4-after');

  // the revoked station can no longer be changed (a stale second request is refused clearly), and nobody else can use the endpoint
  const revokedId = q(`SELECT id FROM public.robot_devices WHERE name='${station}' AND status='revoked' LIMIT 1`);
  const stale = await call(page, adminToken, 'POST', `/education-admin/organizations/${f.schoolId}/devices/${revokedId}/replace-robot`, { robotId: robotB, name: `Stale ${run}` });
  expect(stale.status).toBe(409);
  const outsiderToken = await signIn(page, fixture, 'otherSchoolAdmin');
  expect((await call(page, outsiderToken, 'POST', `/education-admin/organizations/${f.schoolId}/devices/${revokedId}/replace-robot`, { robotId: robotB, name: `X ${run}` })).status).toBeGreaterThanOrEqual(403);
  const instructorToken = await signIn(page, fixture, 'instructor');
  expect((await call(page, instructorToken, 'POST', `/education-admin/organizations/${f.schoolId}/devices/${revokedId}/replace-robot`, { robotId: robotB, name: `Y ${run}` })).status).toBeGreaterThanOrEqual(403);
  expect(q(`SELECT count(*) FROM public.robot_devices WHERE name IN ('Stale ${run}','X ${run}','Y ${run}')`)).toBe('0');
});
