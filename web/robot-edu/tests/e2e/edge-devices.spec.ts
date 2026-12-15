import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { apiBase, call, loadFixture, signIn } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * School Admin Edge-device onboarding and multi-school isolation, REAL browser + REAL API + REAL PostgreSQL + REAL agent processes (bubblewrap + engine from
 * VISTA_EDGE_ENGINE). Requires VISTA_EDGE_PYTHON (a venv python with cryptography[, mujoco]) and the local stack. Nothing here can move a robot.
 */
const EDGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../../edge/ubuntu-agent');
const PY = process.env.VISTA_EDGE_PYTHON ?? join(EDGE_DIR, '.venv/bin/python');
const ENGINE = process.env.VISTA_EDGE_ENGINE ?? 'mujoco';
const children: ChildProcess[] = [];
const run = Date.now().toString(36);
// Any OTHER enrolled agent of school A (for example the systemd service on this machine) would legitimately take school A's jobs and make the routing assertions racy:
// pause it for the duration of the test and restore it afterwards.
// Only when asked: on a computer whose service serves a real deployment (it cannot take jobs from this local stack anyway) it must never be stopped.
const systemctl = (verb: string) => {
  if (process.env.VISTA_E2E_MANAGE_EDGE_SERVICE !== '1') return;
  try { execFileSync('systemctl', ['--user', verb, 'vista-edge-agent'], { stdio: 'ignore' }); } catch { /* service not installed */ }
};
test.beforeAll(() => systemctl('stop'));
test.afterAll(() => { for (const c of children) c.kill('SIGKILL'); systemctl('start'); });

function enroll(api: string, code: string, identity: string): { ok: boolean; out: string } {
  try { return { ok: true, out: execFileSync(PY, ['-m', 'vista_edge.agent', 'enroll', '--api', api, '--code', code, '--identity', identity], { cwd: EDGE_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (e) { return { ok: false, out: String((e as { stderr?: string }).stderr ?? e) }; }
}
function startAgent(identity: string, engine = ENGINE): ChildProcess {
  const child = spawn(PY, ['-m', 'vista_edge.agent', 'run', '--identity', identity, '--poll', '1', '--sandbox-timeout', '10', '--engine', engine], { cwd: EDGE_DIR, stdio: 'ignore' });
  children.push(child); return child;
}

test('School Admin adds, enrolls, monitors and revokes Edge devices; schools are isolated; codes are single-use and expire', async ({ page }) => {
  test.setTimeout(420_000);
  const fixture = await loadFixture();
  const orgA = fixture.schoolId, orgB = fixture.otherSchoolId;
  const dir = mkdtempSync(join(tmpdir(), 'vista-edge-ui-')); test.info().annotations.push({ type: 'tmp', description: dir });
  await page.goto('/');
  const adminA = await signIn(page, fixture, 'schoolAdmin');

  // 1. UI: add a device and get the one-time command
  await page.goto('/school/devices');
  await expect(page.getByRole('heading', { name: 'Edge devices' })).toBeVisible();
  await expect(page.getByText('SIMULATION ONLY')).toBeVisible();
  const nameA1 = `A1 ${run}`;
  await page.getByLabel('Device name').fill(nameA1);
  await page.getByRole('button', { name: 'Generate enrollment code' }).click();
  const command = await page.getByTestId('enroll-command').innerText();
  const code = /--code (\S+)/.exec(command)![1];
  expect(command).toContain(`--api ${apiBase}`);
  await expect(page.getByTestId(`device-${nameA1}`)).toContainText('Waiting for enrollment');
  await page.screenshot({ path: '/tmp/vista-demo/screens/10-edge-device-added.png', fullPage: true }).catch(() => undefined);

  // 2. enrol with the code; a second use of the SAME code is refused (single use)
  const idA1 = join(dir, 'a1.json');
  expect(enroll(apiBase, code, idA1).ok).toBe(true);
  expect(enroll(apiBase, code, join(dir, 'a1-again.json')).ok).toBe(false);

  // 3. start the agent: the device becomes Online in the UI
  startAgent(idA1);
  await expect(page.getByTestId(`device-${nameA1}`)).toContainText('Online', { timeout: 60_000 });
  await expect(page.getByTestId(`device-${nameA1}`)).toContainText('Python + MuJoCo simulation');
  await expect(page.getByTestId(`device-${nameA1}`)).toContainText('Physical robot: never');
  await page.screenshot({ path: '/tmp/vista-demo/screens/11-edge-device-online.png', fullPage: true }).catch(() => undefined);

  // 4. a second device in school A (A2, enrolled but not running) and one in school B (B1, running)
  const reg = async (token: string, org: string, name: string) => { const r = await call(page, token, 'POST', `/education-admin/organizations/${org}/devices`, { name, deviceKind: 'edge_runtime' }); expect(r.status).toBe(201); return r.body as { device: { id: string }; enrollmentCode: string }; };
  const a2 = await reg(adminA, orgA, `A2 ${run}`); expect(enroll(apiBase, a2.enrollmentCode, join(dir, 'a2.json')).ok).toBe(true);
  const adminB = await signIn(page, fixture, 'otherSchoolAdmin');
  const b1 = await reg(adminB, orgB, `B1 ${run}`); const idB1 = join(dir, 'b1.json'); expect(enroll(apiBase, b1.enrollmentCode, idB1).ok).toBe(true); startAgent(idB1, 'mock');

  // 5. isolation: B cannot see or touch A's devices; A's list does not contain B's
  const listB = await call(page, adminB, 'GET', `/education-admin/organizations/${orgB}/devices`);
  expect((listB.body as Array<{ name: string }>).map((d) => d.name).join()).not.toContain(nameA1);
  const peek = await call(page, adminB, 'GET', `/education-admin/organizations/${orgA}/devices`); expect([403, 404]).toContain(peek.status);
  const idOfA1 = psql(`select id from public.robot_devices where name='${nameA1}'`);
  const touch = await call(page, adminB, 'POST', `/education-admin/organizations/${orgA}/devices/${idOfA1}/revoke`, { reason: 'cross-school' }); expect([403, 404]).toContain(touch.status);
  const fakeRegister = await call(page, adminB, 'POST', `/education-admin/organizations/${orgA}/devices`, { name: 'intruder', deviceKind: 'edge_runtime' }); expect([403, 404]).toContain(fakeRegister.status);
  expect(psql(`select status from public.robot_devices where id='${idOfA1}'`)).toBe('active');
  // a student cannot manage devices
  const student = await signIn(page, fixture, 'student');
  expect([403, 404]).toContain((await call(page, student, 'GET', `/education-admin/organizations/${orgA}/devices`)).status);
  // an enrolment code is only valid for the device it was issued for, and an expired one is refused
  const a3 = await reg(adminA, orgA, `A3 ${run}`);
  psql(`update public.device_enrollment_challenges set expires_at = now() - interval '1 minute' where device_id = (select id from public.robot_devices where name='A3 ${run}')`);
  expect(enroll(apiBase, a3.enrollmentCode, join(dir, 'a3.json')).ok).toBe(false);

  // 6. a job of school A goes to A's device only (never to B1, which is running)
  const jobKey = `edge-ui-${run}-1`;
  const created = await call(page, student, 'POST', '/me/python-jobs', { organizationId: orgA, source: "robot.home()\nrobot.move_joint('elbow_flex', 20, 2)", idempotencyKey: jobKey });
  expect(created.status).toBe(201);
  const jobId = created.body.id as string;
  await expect.poll(async () => (await call(page, student, 'GET', `/me/python-jobs/${jobId}`)).body.state, { timeout: 60_000 }).toBe('COMPLETED');
  expect(psql(`select claimed_by_device_id::text from public.python_lab_jobs where id='${jobId}'`)).toBe(idOfA1);
  expect(psql(`select count(*) from public.python_lab_job_events where job_id='${jobId}' and actor_type='device' and actor_id <> '${idOfA1}'`)).toBe('0');

  // 7. UI revoke: A1 becomes Revoked, stops receiving jobs, and a revoked device cannot be revived
  await signIn(page, fixture, 'schoolAdmin');
  await page.goto('/school/devices');
  const row = page.getByTestId(`device-${nameA1}`);
  await row.getByRole('button', { name: 'Revoke' }).click();
  await row.getByLabel('Reason').fill('lab PC replaced');
  await row.getByRole('button', { name: 'Confirm revoke' }).click();
  await expect(row).toContainText('Revoked', { timeout: 20_000 });
  await expect(row).toContainText('Not allowed to run jobs');
  await expect(row.getByRole('button', { name: 'Revoke' })).toHaveCount(0);
  const after = await call(page, student, 'POST', '/me/python-jobs', { organizationId: orgA, source: 'robot.home()', idempotencyKey: `edge-ui-${run}-2` });
  const job2 = after.body.id as string;
  await page.waitForTimeout(12_000);
  expect((await call(page, student, 'GET', `/me/python-jobs/${job2}`)).body.state).toBe('CREATED'); // nobody of school A can take it; B1 must not
  expect(psql(`select count(*) from public.python_lab_job_events where job_id='${job2}' and actor_type='device'`)).toBe('0');
  expect([409, 404]).toContain((await call(page, adminA, 'POST', `/education-admin/organizations/${orgA}/devices/${idOfA1}/rotate-credential`)).status);
  await call(page, student, 'POST', `/me/python-jobs/${job2}/cancel`);
  rmSync(dir, { recursive: true, force: true });
});
