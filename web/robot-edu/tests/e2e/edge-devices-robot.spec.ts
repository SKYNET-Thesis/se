import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { apiBase, loadFixture, signIn } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * A School Admin registers an Edge device FOR A ROBOT: real browser, real API, real PostgreSQL, real enrolment. Only a device bound to a robot is given that
 * robot's approved programs, so the station of a real arm needs this. Touches no service of this computer and cannot move anything.
 */
const EDGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../../edge/ubuntu-agent');
const PY = process.env.VISTA_EDGE_PYTHON ?? process.env.VISTA_E2E_EDGE_PYTHON ?? join(EDGE_DIR, '.venv/bin/python');
const run = Date.now().toString(36);

test('a device registered for a robot is stored bound to it and enrolls with the code; without a robot it stays unbound', async ({ page }) => {
  const fixture = await loadFixture();
  const robotId = (fixture as unknown as { allocatedRobotId: string }).allocatedRobotId;
  const dir = mkdtempSync(join(tmpdir(), 'vista-edge-robot-'));
  const bound = (name: string) => psql(`SELECT coalesce(robot_id::text,'none') || ' ' || status FROM public.robot_devices WHERE name='${name}'`);
  try {
    await page.goto('/');
    await signIn(page, fixture, 'schoolAdmin');
    await page.goto('/school/devices');
    await expect(page.getByRole('heading', { name: 'Edge devices' })).toBeVisible();

    const station = `Station ${run}`;
    await page.getByLabel('Device name').fill(station);
    await page.getByLabel('Robot served by this device').selectOption(robotId);
    await page.getByRole('button', { name: 'Generate enrollment code' }).click();
    await expect(page.getByTestId('enrollment-panel')).toContainText('open VISTA Lab Station');
    const code = (await page.getByTestId('enroll-command').innerText()).trim();
    expect(code).toMatch(/^[A-Za-z0-9_-]{24,80}$/);
    expect(bound(station)).toBe(`${robotId} pending`);
    execFileSync(PY, ['-m', 'vista_edge.agent', 'enroll', '--api', apiBase, '--code', code, '--identity', join(dir, 'station.json')], { cwd: EDGE_DIR, stdio: 'pipe' });
    expect(bound(station)).toBe(`${robotId} active`);
    await expect(page.getByTestId(`device-${station}`)).toContainText('Robot: ', { timeout: 30_000 });
    if (process.env.VISTA_E2E_SHOTS) await page.screenshot({ path: join(process.env.VISTA_E2E_SHOTS, 'edge-device-robot.png'), fullPage: true });

    const sim = `Sim ${run}`;
    await page.getByLabel('Device name').fill(sim);
    await page.getByRole('button', { name: 'Generate enrollment code' }).click();
    await expect(page.getByTestId('enroll-command')).toContainText('vista-edge enroll --api ');
    expect(bound(sim)).toBe('none pending');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
