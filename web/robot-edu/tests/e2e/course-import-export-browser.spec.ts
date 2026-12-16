import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { apiBase, call, loadFixture, signIn } from './helpers/academic';

/**
 * Course Import / Export in a real Chrome against the real API and PostgreSQL (disposable defense stack).
 *  - JSON: export -> download -> import into an isolated draft -> export the copy -> semantic comparison -> duplicate behaviour.
 *  - XLSX: the Course Template is IMPORT-ONLY (there is no XLSX export, so no XLSX round trip is claimed).
 * Screenshots go to VISTA_E2E_SHOTS, downloaded files to VISTA_E2E_COURSE_QA_DIR.
 */
const SRC = 'Introduction to Robotics Programming — SO-101 Demo';
const COPY = `QA Round-trip Copy ${Date.now()}`;           // unique per run: the disposable DB is never cleaned by deleting courses
const shots = process.env.VISTA_E2E_SHOTS;
const dir = process.env.VISTA_E2E_COURSE_QA_DIR ?? '/tmp/vista-course-qa';
const psql = (sql: string) => execFileSync('psql', [process.env.VISTA_E2E_ADMIN_DATABASE_URL!, '-Atqc', sql], { encoding: 'utf8' }).trim();
const shot = async (page: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); } };
const pkgOf = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, any>;
/** Everything that identifies the course by name or time, which a copy legitimately changes. */
const strip = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (k, v) => (['title', 'exportedAt', 'generatedAt', 'contentChecksum', 'contentSha256', 'checksum'].includes(k) && typeof v === 'string' && k !== 'sha256' ? undefined : v)));

async function exportVia(page: Page, title: string, file: string) {
  await page.goto('/admin/courses');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Export ${title}` }).click()]);
  await download.saveAs(file);
  return download.suggestedFilename();
}

test.describe.serial('Course import / export (browser)', () => {
  test.beforeAll(async () => { mkdirSync(dir, { recursive: true }); });

  test('JSON: export, import as a new draft, export the copy, compare semantically', async ({ page }) => {
    await signIn(page, await loadFixture(), 'admin');
    const name = await exportVia(page, SRC, `${dir}/source.json`);
    expect(name).toMatch(/\.json$/);
    const src = pkgOf(`${dir}/source.json`);
    expect(src.format).toBe('vista-course-package');
    const text = readFileSync(`${dir}/source.json`, 'utf8');
    expect(text).not.toMatch(/"(password|token|email|serial|device_id|robot_id)"/i);      // no PII / secrets / robot binding
    await shot(page, 'c1-export-notice');

    await page.getByRole('button', { name: 'Import Course' }).click();
    await page.getByLabel('Course package file').setInputFiles(`${dir}/source.json`);
    await expect(page.getByLabel('Package contents')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/This package cannot be imported/)).toHaveCount(0);
    await page.getByLabel('Course title').fill(COPY);
    await shot(page, 'c2-import-preview');
    if (await page.getByText(/This exact course already exists/).count()) await page.getByLabel(/This exact course already exists/).check();   // duplicate path: explicit consent
    await page.getByLabel(/I reviewed this preview/).check();
    await page.getByRole('button', { name: 'Import as draft' }).click();
    await expect(page.getByText(COPY).first()).toBeVisible({ timeout: 30_000 });
    expect(psql(`select status from learning_courses where title='${COPY}'`)).toBe('draft');   // never published by import
    await shot(page, 'c3-imported-draft');

    await exportVia(page, COPY, `${dir}/copy.json`);
    const copy = pkgOf(`${dir}/copy.json`);
    for (const key of Object.keys(src)) if (Array.isArray(src[key])) expect(copy[key]?.length, `count of ${key}`).toBe(src[key].length);
    expect(strip(copy.modules ?? copy.lessons)).toEqual(strip(src.modules ?? src.lessons));
    for (const key of Object.keys(src)) if (!['course', 'exportedAt', 'generatedAt', 'contentChecksum', 'contentSha256', 'checksum', 'package'].includes(key)) expect(strip(copy[key]), key).toEqual(strip(src[key]));
  });

  test('JSON: re-importing the same package reports a duplicate and needs explicit consent', async ({ page }) => {
    await signIn(page, await loadFixture(), 'admin');
    await page.goto('/admin/courses');
    await page.getByRole('button', { name: 'Import Course' }).click();
    await page.getByLabel('Course package file').setInputFiles(`${dir}/source.json`);
    await expect(page.getByLabel('Package contents')).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Course title').fill(`${COPY} 2`);
    await page.getByLabel(/I reviewed this preview/).check();
    const dup = page.getByLabel(/This exact course already exists/);
    await expect(dup).toBeVisible();
    await expect(page.getByRole('button', { name: 'Import as draft' })).toBeDisabled();       // blocked until the duplicate is accepted
    await shot(page, 'c4-duplicate-blocked');
    await dup.check();
    await expect(page.getByRole('button', { name: 'Import as draft' })).toBeEnabled();
  });

  test('JSON: broken and tampered files are refused, nothing is created', async ({ page }) => {
    const before = psql('select count(*) from learning_courses');
    const bad = `${dir}/broken.json`; writeFileSync(bad, '{ not json');
    const tampered = `${dir}/tampered.json`; const t = pkgOf(`${dir}/source.json`); t.contentChecksum = 'f'.repeat(64); t.checksum = 'f'.repeat(64); writeFileSync(tampered, JSON.stringify(t));
    await signIn(page, await loadFixture(), 'admin');
    await page.goto('/admin/courses');
    await page.getByRole('button', { name: 'Import Course' }).click();
    await page.getByLabel('Course package file').setInputFiles(bad);
    await expect(page.getByRole('alert').first()).toBeVisible();
    await page.getByLabel('Course package file').setInputFiles(tampered);
    await expect(page.getByRole('alert').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Import as draft' })).toBeDisabled();
    await shot(page, 'c5-tampered-refused');
    expect(psql('select count(*) from learning_courses')).toBe(before);
  });

  test('XLSX template: download, opens in an Excel-compatible tool, import-only (no XLSX export)', async ({ page }) => {
    await signIn(page, await loadFixture(), 'admin');
    await page.goto('/admin/courses');
    await page.getByRole('button', { name: 'Import Course' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download Course Template' }).click()]);
    await download.saveAs(`${dir}/template.xlsx`);
    execFileSync('python3', ['-c', 'import openpyxl,sys;wb=openpyxl.load_workbook(sys.argv[1]);assert "Course" in wb.sheetnames and "Modules" in wb.sheetnames;print(wb.sheetnames)', `${dir}/template.xlsx`]);
    // LibreOffice is a second reader, informational only: it is a desktop suite and this machine's headless build cannot open even a control workbook written by openpyxl.
    let lo = 'not available';
    try { execFileSync('soffice', ['--headless', '-env:UserInstallation=file:///tmp/vista-lo-profile', '--convert-to', 'csv', '--outdir', `${dir}/lo`, `${dir}/template.xlsx`], { timeout: 120_000, stdio: 'ignore' }); lo = 'opened'; } catch { lo = 'could not open (environment: control workbook fails the same way)'; }
    test.info().annotations.push({ type: 'libreoffice', description: lo });

    // the template as downloaded (all rows are EXAMPLE rows) is not a course: located problems, nothing created
    await page.getByLabel('Course package file').setInputFiles(`${dir}/template.xlsx`);
    await expect(page.getByRole('alert', { name: 'Template problems' })).toBeVisible({ timeout: 30_000 });
    await shot(page, 'c6-xlsx-example-rows-refused');

    // the example course made active (marker cleared) imports as a draft
    execFileSync('python3', [`${process.cwd()}/tests/e2e/helpers/fill_course_template.py`, `${dir}/template.xlsx`, `${dir}/filled.xlsx`]);
    await page.getByLabel('Course package file').setInputFiles(`${dir}/filled.xlsx`);
    await expect(page.getByLabel('Package contents')).toBeVisible({ timeout: 30_000 });
    await shot(page, 'c7-xlsx-preview');
    await page.getByLabel('Course title').fill(`${COPY} 2`);
    await page.getByLabel(/I reviewed this preview/).check();
    const dup = page.getByLabel(/This exact course already exists/); if (await dup.count()) await dup.check();
    await page.getByRole('button', { name: 'Import as draft' }).click();
    await expect(page.getByText(`${COPY} 2`).first()).toBeVisible({ timeout: 30_000 });
    expect(psql(`select status from learning_courses where title='${COPY} 2'`)).toBe('draft');
    await shot(page, 'c8-xlsx-imported-draft');

    // the one file created the whole course, quiz and question bank included
    await exportVia(page, `${COPY} 2`, `${dir}/from-xlsx.json`);
    const made = pkgOf(`${dir}/from-xlsx.json`);
    const quiz = made.modules.flatMap((m: any) => m.assignments).find((a: any) => a.kind === 'quiz');
    expect(made.modules).toHaveLength(2);
    expect(made.questionBank).toHaveLength(2);
    expect(quiz.settings).toMatchObject({ passPercent: 70, maxAttempts: 3 });
    expect(quiz.quiz).toHaveLength(2);
  });
});

// The sign-ins above are the System Administrator, who needs no membership permission. School accounts depend on what /me/roles reports.
test.describe.serial('Course import / export for school accounts (real /me/roles)', () => {
  for (const who of ['instructor', 'schoolAdmin'] as const) {
    test(`${who}: preview, import, export and re-import the school's course`, async ({ page }) => {
      const token = await signIn(page, await loadFixture(), who);
      const roles = (await call(page, token, 'GET', '/me/roles')).body as { memberships: { permissionCodes: string[] }[] };
      const codes = roles.memberships.flatMap((m) => m.permissionCodes);
      expect(codes).toContain('learning.course.author');
      if (who === 'schoolAdmin') for (const no of ['learning.course.publish', 'learning.work.review', 'learning.assessment.assess', 'education.lab_session.manage']) expect(codes).not.toContain(no);

      // A global course belongs to no school: it is not part of a school account's course list, so there is nothing to export.
      await page.goto('/admin/courses');
      await expect(page.getByRole('button', { name: 'Import Course' })).toBeVisible();
      await expect(page.getByRole('button', { name: `Export ${SRC}` })).toHaveCount(0);

      // Import the System Administrator's package (first suite) into the school, then round-trip the school's own course.
      const importAs = async (file: string, title: string) => {
        await page.goto('/admin/courses');
        await page.getByRole('button', { name: 'Import Course' }).click();
        await page.getByLabel('Course package file').setInputFiles(file);
        await expect(page.getByLabel('Package contents')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByText(/This package cannot be imported/)).toHaveCount(0);
        await page.getByLabel('Course title').fill(title);
        const dup = page.getByLabel(/This exact course already exists/);
        if (await dup.count()) await dup.check();
        await page.getByLabel(/I reviewed this preview/).check();
        await page.getByRole('button', { name: 'Import as draft' }).click();
        await expect(page.getByText(title).first()).toBeVisible({ timeout: 30_000 });
        expect(psql(`select status || ' ' || (organization_id is not null) from learning_courses where title='${title}'`)).toBe('draft true');
      };
      const stamp = Date.now();
      const first = `QA ${who} School ${stamp}`; const second = `QA ${who} Round-trip ${stamp}`;
      await importAs(`${dir}/source.json`, first);
      await exportVia(page, first, `${dir}/${who}-school.json`);
      await importAs(`${dir}/${who}-school.json`, second);
      await exportVia(page, second, `${dir}/${who}-copy.json`);
      const school = pkgOf(`${dir}/${who}-school.json`); const copy = pkgOf(`${dir}/${who}-copy.json`);
      for (const key of Object.keys(school)) if (!['course', 'exportedAt', 'generatedAt', 'contentChecksum', 'contentSha256', 'checksum', 'package'].includes(key)) expect(strip(copy[key]), key).toEqual(strip(school[key]));
      await shot(page, `c7-${who}`);
    });
  }

  test('student: no Import or Export in the UI, and the API refuses both', async ({ page }) => {
    const token = await signIn(page, await loadFixture(), 'student');
    await page.goto('/admin/courses');
    await expect(page.getByRole('button', { name: /^(Import Course|Export )/ })).toHaveCount(0);
    const courseId = psql(`select id from learning_courses where title='${SRC}'`);
    const headers = { Authorization: `Bearer ${token}` };
    expect((await page.request.get(`${apiBase}/admin/courses/${courseId}/export`, { headers })).status()).toBe(404);
    expect((await page.request.post(`${apiBase}/admin/courses/import/preview`, { headers, data: { package: pkgOf(`${dir}/source.json`) } })).status()).toBe(403);
  });
});
