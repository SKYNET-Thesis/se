import { expect, test, type Page, type BrowserContext } from '@playwright/test';
import { appendFileSync, readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * ACC1 acceptance on REAL GoTrue + the real Education API + real PostgreSQL (scripts/local_student_auth_harness.sh, SA_WITH_UI=1):
 * A student account (Add student, real clipboard = password only, real login, forced change), B instructor account (same + no extra roles),
 * C bulk import (double-submit guard, Created/Existing counts, Export Account List .xlsx with a password only for created rows, login with an
 * imported account), D reissue (new password works, old one rejected and never shown again, clipboard = password only).
 * Nothing here is mocked: every login goes to GoTrue and every account is read back from PostgreSQL.
 */
const env = (name: string) => { const value = process.env[name]; if (!value) throw new Error(`${name} is required`); return value; };
const AUTH = env('SA_AUTH'); const API = env('SA_API'); const DB = env('SA_DB');
for (const url of [AUTH, API]) if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) throw new Error('Refusing to run against a non-loopback endpoint.');
const anonKey = (JSON.parse(readFileSync(env('SA_ANON_KEY_FILE'), 'utf8')) as { anon: string }).anon;
const secretsFile = env('SA_SECRETS_FILE');
const SHOTS = process.env.VISTA_QA_SHOTS;
const run = Date.now().toString(36).toUpperCase();
const remember = (label: string, secret: string) => appendFileSync(secretsFile, `${label}\t${secret}\n`, { mode: 0o600 });
const psql = (sql: string) => execFileSync('psql', [DB, '-Atqc', sql], { encoding: 'utf8' }).trim();
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false }); };
const ALIAS = /@students\.auth\.vista\.invalid/i;

async function signInAdmin(page: Page) {
  const response = await page.request.post(`${AUTH}/token?grant_type=password`, { headers: { apikey: anonKey }, data: { email: 'phase243-school-admin@vista.test', password: 'LocalFixturePass-schoolAdmin!' } });
  expect(response.ok()).toBeTruthy();
  const value = await response.json();
  await page.goto('/login');
  await page.evaluate((v) => localStorage.setItem('sb-127-auth-token', JSON.stringify(v)), value);
}
async function studentLogin(page: Page, schoolCode: string, studentCode: string, password: string) {
  await page.goto('/login');
  await page.getByRole('tab', { name: 'Student Code' }).click();
  await page.locator('#login-school-code').fill(schoolCode);
  await page.locator('#login-student-code').fill(studentCode);
  await page.locator('#login-password').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function emailLogin(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function forcedChange(page: Page, current: string, next: string) {
  await expect(page).toHaveURL(/\/student\/change-password$/);
  const form = page.getByRole('main');
  await form.locator('input[autocomplete="current-password"]').fill(current);
  await form.locator('input[autocomplete="new-password"]').first().fill(next);
  await form.locator('input[autocomplete="new-password"]').nth(1).fill(next);
  await form.getByRole('button', { name: 'Update password' }).click();
}
const clip = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
async function allowClipboard(context: BrowserContext) { await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://127.0.0.1:4173' }); }

/** Minimal XLSX reader (the file is a plain zip of XML parts): returns rows of cell text, resolving shared strings. */
function readXlsx(file: string): string[][] {
  const part = (name: string) => { try { return execFileSync('unzip', ['-p', file, name], { encoding: 'utf8' }); } catch { return ''; } };
  const shared = [...part('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
  const decode = (v: string) => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const sheet = part('xl/worksheets/sheet1.xml');
  return [...sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => {
    const attrs = c[1]; const body = c[2] ?? ''; const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]; const inl = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body)?.[1];
    if (/t="s"/.test(attrs) && v !== undefined) return decode(shared[Number(v)] ?? '');
    return decode(inl ?? v ?? '');
  }));
}

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

const addCode = `AC-${run}-A`; const importCodes = [`AC-${run}-B1`, `AC-${run}-B2`, `AC-${run}-B4`]; const raceCode = `AC-${run}-B3`;
let schoolCode = ''; let addTemp = ''; const imported: Record<string, string> = {};
const instructorEmail = `acc1.in.${run.toLowerCase()}@vista.test`; let instructorTemp = '';

test('A. School Admin adds a student: Copy Temporary Password puts ONLY the password on the clipboard; real login is held on the forced change page', async ({ page, context }) => {
  await allowClipboard(context);
  await signInAdmin(page);
  await page.goto('/school/users'); await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Add student' }).click();
  const add = page.getByRole('dialog', { name: 'Add student' });
  await add.getByLabel('First name').fill('Acc'); await add.getByLabel('Last name').fill(`One ${run}`); await add.getByLabel('Student code').fill(addCode); await add.getByLabel('Grade').fill('8');
  await add.getByRole('button', { name: 'Create student' }).click();
  await expect(add.getByText('Temporary password', { exact: true })).toBeVisible();
  const [code, shownCode, shownPassword] = await add.locator('p.font-mono').allTextContents();
  schoolCode = code; addTemp = shownPassword;
  expect(shownCode).toBe(addCode); expect(addTemp.length).toBeGreaterThanOrEqual(32); remember(`acc1-add:${addCode}`, addTemp);
  expect(await page.locator('body').innerText()).not.toMatch(ALIAS);
  await add.getByRole('button', { name: 'Copy Temporary Password' }).click();
  await expect(add.getByRole('status')).toContainText(/copied/i);
  const clipboard = await clip(page);
  expect(clipboard).toBe(addTemp);                       // exactly the password: no school/student code, label, URL or newline
  expect(clipboard).not.toMatch(/\s/); expect(clipboard).not.toContain(addCode); expect(clipboard).not.toContain(schoolCode);
  await shot(page, 'acc1-add-student-copy');
  await add.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(addTemp)).toHaveCount(0);   // credentials are not retained after Done

  // the password pasted from the clipboard is the real GoTrue password: first login is held on the forced-change page, no deep-link bypass
  await page.evaluate(() => localStorage.clear());
  await studentLogin(page, schoolCode, addCode, clipboard);
  await expect(page).toHaveURL(/\/student\/change-password$/);
  await page.goto('/my-learning'); await expect(page).toHaveURL(/\/student\/change-password$/);
  const final = `Chosen-${run}-Passw0rd!x`; remember(`acc1-add-final:${addCode}`, final);
  await forcedChange(page, addTemp, final);
  await expect(page).toHaveURL(/\/my-learning$/);
  await shot(page, 'acc1-student-after-change');
  // the temporary password no longer works; the chosen one does
  await page.evaluate(() => localStorage.clear());
  await studentLogin(page, schoolCode, addCode, addTemp);
  await expect(page.getByRole('alert')).toBeVisible();
  // DB: exactly the student role; flag cleared
  expect(psql(`select r.name from public.memberships m join public.roles r on r.id=m.role_id join public.users u on u.id=m.user_id join public.education_school_user_profiles p on p.user_id=u.id where p.student_code='${addCode}' and m.status='active' order by 1`)).toBe('student');
  expect(psql(`select password_change_required from public.education_school_user_profiles where student_code='${addCode}'`)).toBe('f');
});

test('B. School Admin creates an Instructor: password-only clipboard, forced change, real login, no over-privileged role', async ({ page, context, browser }) => {
  await allowClipboard(context);
  await signInAdmin(page);
  await page.goto('/school/users'); await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'Create instructor account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create Instructor account' });
  await dialog.getByLabel('Full name').fill(`Acc Instructor ${run}`); await dialog.getByLabel('E-mail (sign-in)').fill(instructorEmail); await dialog.getByLabel('Employee code').fill(`AC-${run}`);
  await dialog.getByRole('button', { name: 'Create account' }).click();
  await expect(dialog.getByTestId('temporary-password')).toBeVisible();
  instructorTemp = (await dialog.getByTestId('temporary-password').innerText()).trim(); remember(`acc1-instructor:${instructorEmail}`, instructorTemp);
  await dialog.getByRole('button', { name: 'Copy Temporary Password' }).click();
  const clipboard = await clip(page);
  expect(clipboard).toBe(instructorTemp); expect(clipboard).not.toMatch(/\s/); expect(clipboard).not.toContain(instructorEmail);
  await shot(page, 'acc1-add-instructor-copy');
  await dialog.getByRole('button', { name: 'I have saved them' }).click();

  const ctx = await browser.newContext(); const p2 = await ctx.newPage();
  await emailLogin(p2, instructorEmail, clipboard);
  await expect(p2).toHaveURL(/\/student\/change-password$/);
  await p2.goto('/teacher'); await expect(p2).toHaveURL(/\/student\/change-password$/);          // gate cannot be bypassed
  const final = `Instr-${run}-Passw0rd!x`; remember(`acc1-instructor-final:${instructorEmail}`, final);
  await forcedChange(p2, instructorTemp, final);
  await expect(p2).not.toHaveURL(/change-password|login/);
  // not over-privileged: only the instructor role, no system role, admin/school-admin routes refused
  expect(psql(`select string_agg(r.name,',' order by r.name) from public.memberships m join public.roles r on r.id=m.role_id join public.users u on u.id=m.user_id where u.email='${instructorEmail}' and m.status='active'`)).toBe('instructor');
  expect(psql(`select count(*) from public.user_system_roles s join public.users u on u.id=s.user_id where u.email='${instructorEmail}'`)).toBe('0');
  for (const route of ['/admin/students', '/school/import', '/school/users', '/school/roles']) {
    await p2.goto(route);
    await expect(p2.getByText(/You don't have access to this page/)).toBeVisible();
  }
  await shot(p2, 'acc1-instructor-denied-admin');
  await ctx.close();
});

test('C. Bulk import: double-submit sends one request; Created + Existing counts; Export Account List holds a password only for created rows; login with an imported account', async ({ page, context }) => {
  await allowClipboard(context);
  await signInAdmin(page);
  const requests: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/user-imports$/.test(r.url())) requests.push(r.url()); });
  await page.goto('/school/import');
  await page.getByRole('tab', { name: 'Students' }).click();
  // 4 new rows pass the preview; the 4th student is created by someone else after the preview and before Confirm, so the server must answer Existing for it
  const csv = ['first_name,last_name,student_code,grade_level,email,guardian_email', `Imp,Row1,${importCodes[0]},7,,`, `Imp,Row2,${importCodes[1]},7,,`, `Imp,Race,${raceCode},7,,`, `Imp,Row4,${importCodes[2]},7,,`].join('\n') + '\n';
  await page.locator('input[aria-label="Upload CSV or XLSX"]').setInputFiles({ name: 'acc1.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const review = page.getByRole('dialog', { name: /Review student import/ });
  await expect(review).toBeVisible();
  const confirm = review.getByRole('button', { name: 'Confirm import' });
  await expect(confirm).toBeEnabled();
  await shot(page, 'acc1-import-preview');
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem('sb-127-auth-token') ?? '{}').access_token as string);
  const orgId = psql(`select organization_id from public.education_school_user_profiles where student_code='${addCode}'`);
  const pre = await page.request.post(`${API}/education-admin/organizations/${orgId}/user-imports`, { headers: { Authorization: `Bearer ${token}` }, data: { kind: 'students', rows: [{ firstName: 'Imp', lastName: 'Race', studentCode: raceCode, gradeLevel: '7' }] } });
  expect(pre.status()).toBeLessThan(300);
  const raceTemp = ((await pre.json()).results as Array<{ temporaryPassword?: string }>)[0]?.temporaryPassword ?? ''; remember(`acc1-race:${raceCode}`, raceTemp);
  await confirm.dblclick();                                                                     // double submit
  await expect(review.getByTestId('import-totals')).toBeVisible({ timeout: 30_000 });
  await shot(page, 'acc1-import-result');
  expect(requests.length, `import POSTs: ${requests.join(' | ')}`).toBe(1);
  const totals = (await review.getByTestId('import-totals').innerText()).replace(/\s+/g, ' ');
  expect(totals).toMatch(/4 Total rows 3 Created 1 Existing \/ skipped 0 Failed/);
  expect(await page.locator('body').innerText()).not.toMatch(ALIAS);
  for (const code of importCodes) {
    const line = (await review.locator('p.font-mono', { hasText: code }).first().innerText()).split('·').map((p) => p.trim());
    schoolCode = line[0]; imported[code] = line[2]; expect(line[2].length).toBeGreaterThanOrEqual(32); remember(`acc1-imp:${code}`, line[2]);
  }
  expect(Object.values(imported).includes(raceTemp)).toBe(false);                               // the Existing account was not given/overwritten with a password

  // Export Account List
  const dir = mkdtempSync(join(tmpdir(), 'acc1-export-'));
  const [download] = await Promise.all([page.waitForEvent('download'), review.getByRole('button', { name: 'Export Account List' }).click()]);
  const file = join(dir, download.suggestedFilename()); await download.saveAs(file); writeFileSync(join(dir, '.keep'), '');
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/i);
  const sheet = readXlsx(file);
  const header = sheet[0].map((h) => h.toLowerCase());
  const pw = header.findIndex((h) => /password/.test(h)); const sc = header.findIndex((h) => /student code/.test(h)); const st = header.findIndex((h) => /status/.test(h));
  expect(pw, `header: ${sheet[0].join(' | ')}`).toBeGreaterThanOrEqual(0); expect(sc).toBeGreaterThanOrEqual(0); expect(st).toBeGreaterThanOrEqual(0);
  const body = sheet.slice(1).filter((r) => r.some(Boolean));
  expect(body.length).toBe(4);
  for (const code of importCodes) { const row = body.find((r) => r[sc] === code)!; expect(row, code).toBeTruthy(); expect(row[pw]).toBe(imported[code]); expect(row[st].toLowerCase()).toMatch(/created|new/); }
  const existing = body.find((r) => r[sc] === raceCode)!; expect(existing).toBeTruthy(); expect(existing[pw] ?? '').toBe('');   // Existing: NO password
  expect(existing[st].toLowerCase()).toMatch(/exist/);
  expect(body.filter((r) => (r[pw] ?? '') !== '').length).toBe(3);                                // passwords only for created rows
  expect(body.flat().join('\n')).not.toMatch(ALIAS);
  expect(body.flat().join('\n')).not.toContain(raceTemp);               // the Existing row never carries the password issued earlier

  await review.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(imported[importCodes[0]])).toHaveCount(0);                         // not retained, and the export cannot be repeated
  // login with an imported account using the password taken from the exported file
  await page.evaluate(() => localStorage.clear());
  await studentLogin(page, schoolCode, importCodes[0], String(body.find((r) => r[sc] === importCodes[0])![pw]));
  await expect(page).toHaveURL(/\/student\/change-password$/);
  await shot(page, 'acc1-imported-login-forced-change');
});

test('D. Reissue: authorized admin only, clipboard = password only, new password works, old one rejected and never shown again', async ({ page, context, browser }) => {
  await allowClipboard(context);
  await signInAdmin(page);
  await page.goto('/school/users');
  const code = importCodes[1];
  await page.getByRole('textbox', { name: 'Search people' }).fill(code);
  const row = page.getByRole('row').filter({ hasText: code });
  await expect(row).toBeVisible({ timeout: 20_000 });
  await row.getByRole('button', { name: /Reissue temporary password/ }).click();
  const confirmReissue = page.getByRole('dialog', { name: /^Reissue temporary password for / });
  await confirmReissue.getByRole('button', { name: 'Reissue password' }).click();
  const dialog = page.getByRole('dialog', { name: 'One-time temporary password' });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  const shown = (await dialog.locator('p.break-all').innerText()).trim();
  expect(shown).not.toBe(imported[code]); expect(await dialog.innerText()).not.toContain(imported[code]);   // the old password is never revealed
  remember(`acc1-reissue:${code}`, shown);
  await dialog.getByRole('button', { name: 'Copy Temporary Password' }).click();
  const clipboard = await clip(page);
  expect(clipboard).toBe(shown); expect(clipboard).not.toMatch(/\s/);
  await shot(page, 'acc1-reissue-dialog');
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await expect(page.getByText(shown)).toHaveCount(0);

  const ctx = await browser.newContext(); const p2 = await ctx.newPage();
  await studentLogin(p2, schoolCode, code, imported[code]);                                    // old password rejected
  await expect(p2.getByRole('alert')).toBeVisible();
  await studentLogin(p2, schoolCode, code, clipboard);                                         // new one works and forces a change again
  await expect(p2).toHaveURL(/\/student\/change-password$/);
  await ctx.close();

  // authorization: a student and an instructor session cannot reissue (API, real tokens)
  const tokenOf = async (email: string, password: string) => (await (await page.request.post(`${AUTH}/token?grant_type=password`, { headers: { apikey: anonKey }, data: { email, password } })).json()).access_token as string;
  const instructorToken = await tokenOf('phase243-instructor@vista.test', 'LocalFixturePass-instructor!');
  const studentToken = await tokenOf('phase243-student@vista.test', 'LocalFixturePass-student!');
  const org = psql(`select organization_id from public.education_school_user_profiles where student_code='${code}'`); const uid = psql(`select user_id from public.education_school_user_profiles where student_code='${code}'`);
  for (const token of [instructorToken, studentToken]) {
    const r = await page.request.post(`${API}/education-admin/organizations/${org}/students/${uid}/temporary-password/reissue`, { headers: { Authorization: `Bearer ${token}` }, data: { confirm: true } });
    expect([403, 404]).toContain(r.status());
  }
  // the other school's administrator cannot reissue across tenants either
  const other = await tokenOf('phase243-other-school-admin@vista.test', 'LocalFixturePass-otherSchoolAdmin!');
  const cross = await page.request.post(`${API}/education-admin/organizations/${org}/students/${uid}/temporary-password/reissue`, { headers: { Authorization: `Bearer ${other}` }, data: { confirm: true } });
  expect([403, 404]).toContain(cross.status());
});
