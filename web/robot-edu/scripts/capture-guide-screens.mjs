// Captures the screenshots used by docs/guides from the REAL running local app (real login form via the local IdP stand-in). Never types or stores a password in an image.
import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
const BASE = process.env.DEMO_WEB ?? 'http://127.0.0.1:4173', OUT = process.env.OUT ?? '../../docs/guides/img';
const accounts = JSON.parse(readFileSync('/tmp/vista-demo/accounts.json', 'utf8')); mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.VISTA_E2E_CHROMIUM_PATH ?? '/usr/bin/google-chrome', headless: true });
async function session(role) {
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  await page.goto(`${BASE}/login`); await page.locator('#login-email').fill(accounts[role].email); await page.locator('input[type="password"]').first().fill(accounts[role].password);
  await page.getByRole('button', { name: /sign in/i }).first().click(); await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20000 }); return page;
}
const shot = async (page, name, locator) => { await (locator ?? page).screenshot({ path: `${OUT}/${name}.png` }); console.log('captured', name); };
try {
  const admin = await session('schoolAdmin');
  await admin.goto(`${BASE}/school/devices`); await admin.getByRole('heading', { name: 'Edge devices' }).waitFor();
  await admin.locator('[data-testid^="device-"]').first().waitFor({ timeout: 30000 });
  await admin.waitForTimeout(1500); await shot(admin, 'edge-devices-list');
  await admin.getByLabel('Device name').fill('Lab room 2 PC'); await admin.getByRole('button', { name: 'Generate enrollment code' }).click();
  await admin.getByTestId('enrollment-panel').waitFor(); await shot(admin, 'edge-devices-add-code', admin.locator('main'));
  const row = admin.getByTestId('device-Lab room 2 PC'); await row.getByRole('button', { name: 'Revoke' }).click(); await shot(admin, 'edge-devices-revoke-confirm', row);
  await row.getByRole('button', { name: 'Confirm revoke' }).click(); await row.getByText('Revoked').first().waitFor({ timeout: 20000 }); await admin.waitForTimeout(500); await shot(admin, 'edge-devices-revoked');
  const teacher = await session('instructor');
  await teacher.goto(`${BASE}/teacher/assignments/new`); await teacher.getByRole('combobox', { name: 'Classroom' }).selectOption({ index: 1 }); await teacher.getByRole('combobox', { name: 'Module' }).selectOption({ index: 1 });
  await teacher.getByLabel('Python Lab assignment').check(); await teacher.waitForTimeout(500); await shot(teacher, 'assignment-editor-python-toggle');
  const student = await session('student');
  await student.goto(`${BASE}/python-lab`); await student.getByRole('button', { name: /Run simulation/ }).click(); await student.getByText('COMPLETED', { exact: true }).first().waitFor({ timeout: 90000 });
  await student.waitForTimeout(800); await shot(student, 'python-lab-completed');
  await student.getByTestId('submit-panel').getByRole('button', { name: 'Submit to assignment' }).click(); await student.getByTestId('submitted-note').waitFor({ timeout: 30000 }); await shot(student, 'python-lab-submitted');
  await teacher.goto(`${BASE}/teacher/python-jobs`); await teacher.getByRole('button', { name: /COMPLETED/ }).first().click(); await teacher.getByTestId('job-detail').waitFor(); await shot(teacher, 'instructor-python-runs');
} finally { await browser.close(); }
