import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';

/**
 * School AI Models in a real Chrome against the real API and PostgreSQL (disposable defense stack). Registry only: nothing here runs a model or moves a robot.
 * Screenshots go to VISTA_E2E_SHOTS when set.
 */
const PIN = '62fe13e80743a1222c59a4099b588b5d17243b5033e78d2758383e97097bc6d5';
const shots = process.env.VISTA_E2E_SHOTS;
const psql = (sql: string) => execFileSync('psql', [process.env.VISTA_E2E_ADMIN_DATABASE_URL!, '-Atqc', sql], { encoding: 'utf8' }).trim().split('\n')[0];
const shot = async (page: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.waitForTimeout(400); /* let the dialog fade finish */ await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true }); } };
const open = async (page: Page, who: string, path: string) => { const f = await loadFixture(); await signIn(page, f, who); await page.goto(path); };

test.describe.serial('AI Models (browser)', () => {
  test.beforeAll(() => { psql("delete from audit_logs where target_type='school_ai_model'"); psql('delete from school_ai_models'); });

  test('School Admin: invalid checksum fails, valid checksum is READY, activate, responsive layouts', async ({ page }) => {
    await open(page, 'schoolAdmin', '/school/ai-models');
    await expect(page.getByRole('heading', { name: 'AI Models' })).toBeVisible();
    await expect(page.getByText('No models yet')).toBeVisible();
    await page.getByRole('button', { name: 'Import model' }).click();
    await page.getByRole('combobox').selectOption('evo1-so101');
    await expect(page.getByText(/no licence stated/i)).toBeVisible();
    await shot(page, '01-import-dialog');
    await page.getByRole('button', { name: 'Confirm import' }).click();
    const card = page.getByRole('listitem', { name: /Evo-1 SO-101/ });
    await expect(card).toContainText('Registered');
    await expect(card.getByRole('button', { name: 'Activate' })).toHaveCount(0);

    await card.getByRole('button', { name: 'Validate' }).click();
    await page.getByRole('dialog').getByRole('textbox').fill('a'.repeat(64));
    await page.getByRole('dialog').getByRole('button', { name: 'Validate' }).click();
    await expect(card).toContainText('Failed');
    await expect(card).toContainText('did not match');
    await shot(page, '02-invalid-checksum');

    // A wrong checkpoint file: the browser computes its SHA-256 itself, fills the field (no terminal), and the server refuses it.
    const wrong = Buffer.from('this is not the checkpoint');
    await card.getByRole('button', { name: 'Validate' }).click();
    await page.getByRole('dialog').locator('input[type="file"]').setInputFiles({ name: 'model.safetensors', mimeType: 'application/octet-stream', buffer: wrong });
    await expect(page.getByRole('dialog').getByRole('textbox')).toHaveValue(createHash('sha256').update(wrong).digest('hex'));
    await page.getByRole('dialog').getByRole('button', { name: 'Validate' }).click();
    await expect(card).toContainText('Failed');
    await expect(card).toContainText('did not match');

    await card.getByRole('button', { name: 'Validate' }).click();
    await page.getByRole('dialog').getByRole('textbox').fill(PIN);
    await page.getByRole('dialog').getByRole('button', { name: 'Validate' }).click();
    await expect(card).toContainText('Ready');
    await expect(card).toContainText('no inference was verified');
    await card.getByRole('button', { name: 'Activate' }).click();
    await expect(card).toContainText('Active');
    for (const [w, h] of [[1440, 900], [768, 1024], [390, 844]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await expect(card).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await shot(page, `03-ai-models-${w}`);
      await card.getByRole('button', { name: 'Details' }).click();
      await expect(page.getByRole('dialog')).toContainText('Not connected');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await shot(page, `03b-ai-model-details-${w}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.getByRole('button', { name: 'Import model' }).click();
      await page.getByRole('combobox').selectOption('evo1-so101');
      await expect(page.getByRole('button', { name: 'Confirm import' })).toBeDisabled();
      await shot(page, `03c-ai-model-import-${w}`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    await card.getByRole('button', { name: 'Disable' }).click();
    await expect(page.getByRole('dialog')).toContainText('cannot be activated or registered again');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(card).toContainText('Active');
  });

  test('Instructor sees the active model and the UNAVAILABLE/BLOCKED proposal state; Student has no access', async ({ page }) => {
    await open(page, 'instructor', '/teacher/vla-prompt');
    await expect(page.getByRole('heading', { name: 'VLA prompt' })).toBeVisible();
    await page.getByRole('combobox').selectOption({ index: 1 });
    await page.getByRole('textbox', { name: 'Prompt' }).fill('pick up the cube and place it in the bowl');
    await page.getByRole('button', { name: 'Request proposal' }).click();
    const result = page.getByRole('status', { name: 'Proposal result' });
    await expect(result).toContainText('UNAVAILABLE');
    await expect(result).toContainText('BLOCKED');
    await expect(result).toContainText('nothing was sent to a robot');
    await shot(page, '04-instructor-proposal-unavailable');
    const student = await loadFixture();
    await signIn(page, student, 'student1');
    await page.goto('/school/ai-models');
    await expect(page.getByRole('heading', { name: 'AI Models' })).toHaveCount(0);
  });

  test('cross-school, instructor and student are refused by the API; disabled model disappears for the Instructor', async ({ page }) => {
    const f = await loadFixture();
    await page.goto('/');
    const sa = await signIn(page, f, 'schoolAdmin'); const ins = await signIn(page, f, 'instructor'); const st = await signIn(page, f, 'student1');
    const other = psql("insert into organizations(name,type,segment) values('Other school '||substr(gen_random_uuid()::text,1,6),'institution','education') returning id");
    expect((await call(page, sa, 'GET', `/education-admin/organizations/${other}/ai-models`)).status).toBe(404);
    expect((await call(page, sa, 'POST', `/education-admin/organizations/${other}/ai-models`, { catalogKey: 'evo1-so101', version: 'final-40k' })).status).toBe(404);
    expect((await call(page, ins, 'POST', `/education-admin/organizations/${f.schoolId}/ai-models`, { catalogKey: 'evo1-so101', version: 'final-40k' })).status).toBe(404);
    expect((await call(page, st, 'GET', `/education-admin/organizations/${f.schoolId}/ai-models`)).status).toBe(404);
    expect((await call(page, sa, 'POST', `/education-admin/organizations/${f.schoolId}/ai-models`, { catalogKey: 'https://evil.example/x.py', version: '1' })).status).toBe(400);
    const id = psql("select id from school_ai_models limit 1");
    expect((await call(page, sa, 'POST', `/education-admin/organizations/${f.schoolId}/ai-models/${id}/disable`, {})).status).toBe(200);
    await signIn(page, f, 'instructor');
    await page.goto('/teacher/vla-prompt');
    await expect(page.getByText('No active model')).toBeVisible();
    const refused = await call(page, ins, 'POST', `/education-admin/organizations/${f.schoolId}/ai-models/${id}/proposals`, { prompt: 'x' });
    expect(refused.status).toBe(409);
    await shot(page, '05-disabled-model-hidden');
  });
});
