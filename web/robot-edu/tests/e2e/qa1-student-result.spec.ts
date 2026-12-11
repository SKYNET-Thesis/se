import { expect, test } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/** QA-1: the Student's view of a fake-follower execution that the Desktop ran against this real API/database. Read only; starts nothing. */
test('Student sees the finished physical-demonstration result without any robot/device secret, and it is not reported as a real robot', async ({ page }) => {
  const fixture = await loadFixture();
  const token = await signIn(page, fixture, 'student');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/python-lab');
  await page.getByRole('tab', { name: /history|runs/i }).first().click();
  const section = page.locator('section[aria-label="My robot executions"]');
  await expect(section).toBeVisible({ timeout: 30_000 });
  const text = (await section.innerText()).toLowerCase();
  expect(text).toContain('completed'); expect(text).toContain('practice run (no real robot)'); expect(text).not.toContain('real robot ·');
  const serial = psql("select serial_no from robots where id='" + String(fixture.allocatedRobotId) + "'").toLowerCase();
  const device = psql("select id from robot_devices where name = 'Demo Edge Station' or name like 'qa%-desktop-station%' limit 1").toLowerCase();
  expect(device, 'the station that ran the program exists').toBeTruthy();
  const html = (await page.content()).toLowerCase();
  for (const secret of [serial, device, 'device-key', 'plansha', 'plan_sha256', 'enrollment']) expect(html, `page must not contain ${secret}`).not.toContain(secret);
  await page.screenshot({ path: `${process.env.VISTA_QA_SHOTS ?? '/tmp'}/qa1-student-result.png` });
  const api = await call(page, token, 'GET', '/me/robot-executions');
  expect(api.status).toBe(200);
  const raw = JSON.stringify(api.body).toLowerCase();
  for (const secret of [serial, device, 'steps":', '"plan"', 'devicekey', 'secret']) expect(raw).not.toContain(secret);
  expect((api.body as Array<{ state: string; physical: boolean; engine: string | null }>).some((e) => e.state === 'COMPLETED' && e.physical === false && e.engine === 'fake-follower')).toBe(true);
});
