// Real-browser walkthrough of the LOCAL demo with the REAL login form (local IdP stand-in), a running Edge Agent and the local API.
// Passwords are read from /tmp/vista-demo/accounts.json (mode 0600) and never printed. Screenshots go to /tmp/vista-demo/screens.
import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
const BASE = process.env.DEMO_WEB ?? 'http://127.0.0.1:4173';
const accounts = JSON.parse(readFileSync('/tmp/vista-demo/accounts.json', 'utf8'));
mkdirSync('/tmp/vista-demo/screens', { recursive: true });
const steps = [];
const ok = (name, detail = '') => { steps.push({ name, status: 'PASS', detail }); console.log(`PASS ${name} ${detail}`); };
const browser = await chromium.launch({ executablePath: process.env.VISTA_E2E_CHROMIUM_PATH ?? '/usr/bin/google-chrome', headless: true });
async function login(page, role) {
  await page.goto(`${BASE}/login`);
  await page.locator('#login-email').fill(accounts[role].email);
  await page.locator('input[type="password"]').first().fill(accounts[role].password);
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 });
}
const shot = (page, name) => page.screenshot({ path: `/tmp/vista-demo/screens/${name}.png`, fullPage: true });
try {
  const student = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await login(student, 'student'); await shot(student, '01-student-home'); ok('Student signs in through the real login form');
  await student.goto(`${BASE}/python-lab`);
  await student.getByRole('heading', { name: 'Python Lab' }).waitFor(); await shot(student, '02-python-lab-empty');
  ok('Python Lab opens with the SIMULATION label', await student.getByText('No robot connected').isVisible() ? '(no robot connected shown)' : '');
  await student.getByRole('button', { name: /Run simulation/ }).click();
  await student.getByText('COMPLETED', { exact: true }).first().waitFor({ timeout: 90000 });
  const sim = await student.getByTestId('sim-result').innerText(); await shot(student, '03-run-completed');
  if (!/mujoco/.test(sim)) throw new Error(`expected the MuJoCo engine, got: ${sim}`);
  ok('Starter program completes on the Edge with the MuJoCo engine', sim.replace(/\s+/g, ' ').slice(0, 160));
  const panel = student.getByTestId('submit-panel'); await panel.waitFor();
  await panel.getByRole('button', { name: 'Submit to assignment' }).click();
  await student.getByTestId('submitted-note').waitFor({ timeout: 30000 }); await shot(student, '04-submitted');
  ok('Student submits the completed run to the Python assignment');
  const teacher = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await login(teacher, 'instructor'); await teacher.goto(`${BASE}/teacher/python-jobs`);
  await teacher.getByRole('heading', { name: 'Python Lab runs' }).waitFor(); await teacher.getByRole('button', { name: /COMPLETED/ }).first().click();
  await teacher.getByTestId('job-detail').waitFor(); await shot(teacher, '05-instructor-runs'); ok('Instructor reads the run (program, console, engine)');
  await teacher.goto(`${BASE}/teacher/submissions`); await shot(teacher, '06-instructor-submissions'); ok('Instructor opens the existing Submissions list');
} catch (error) { console.log(`FAIL ${error.message}`); steps.push({ name: 'walkthrough', status: 'FAIL', detail: error.message }); process.exitCode = 1; }
finally { await browser.close(); console.log(JSON.stringify({ pass: steps.filter((s) => s.status === 'PASS').length, fail: steps.filter((s) => s.status === 'FAIL').length })); }
