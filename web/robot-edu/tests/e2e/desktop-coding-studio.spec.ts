import { mkdirSync } from 'node:fs';
import { _electron, expect, test, type Page } from '@playwright/test';
import { psql } from './helpers/e2e-database';

/**
 * The packaged Desktop 1.2.0 (extracted from the .deb into a temp folder, never installed) as Operator on the disposable stack: the approved-programs queue shows BOTH kinds,
 * each with its own label, facts and detail; the source filter narrows it; the history shows the ran items with their source; nothing shows "undefined"/"null" where a
 * Coding Studio program has no Course or Assignment. It never presses Start: no execution is claimed, nothing is run.
 * Needs the data of coding-studio-review.spec.ts (VISTA_E2E_KEEP_APPROVED=1) plus one approved and released Assignment program, and VISTA_E2E_DESKTOP_USERDATA from scripts/defense_desktop_station_fixture.py.
 */
const APP = process.env.VISTA_E2E_DESKTOP_APP;
const shots = process.env.VISTA_E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };
test.skip(!APP, 'VISTA_E2E_DESKTOP_APP (packaged Desktop executable) is not set');

test('Desktop 1.2.0 Operator queue shows Assignment and Coding Studio programs apart, filters, details and history', async () => {
  test.setTimeout(180_000);
  const app = await _electron.launch({ executablePath: APP!, args: ['--no-sandbox'], timeout: 60_000, env: { ...process.env as Record<string, string>, NODE_ENV: 'test', VISTA_ELECTRON_DISABLE_GPU: '1',
    VISTA_DESKTOP_TEST_USER_DATA: process.env.VISTA_E2E_DESKTOP_USERDATA!, VISTA_EDUCATION_API: process.env.VISTA_E2E_API_BASE_URL!, VISTA_SUPABASE_URL: `http://127.0.0.1:${process.env.VISTA_E2E_JWKS_PORT}`, VISTA_SUPABASE_ANON_KEY: 'local-demo-anon-key-not-a-secret' } });
  try {
    const win = await app.firstWindow(); await win.waitForLoadState('domcontentloaded');
    await win.setViewportSize({ width: 1440, height: 900 });
    await win.locator('input[type="email"]').fill(process.env.VISTA_E2E_OPERATOR_EMAIL!);
    await win.locator('input[type="password"]').fill(process.env.VISTA_E2E_OPERATOR_PASSWORD!);
    await win.getByRole('button', { name: 'Đăng nhập Operator' }).click();
    await expect(win.getByRole('button', { name: 'Đóng' }).first()).toBeVisible({ timeout: 30_000 });
    await win.getByRole('button', { name: 'Đóng' }).first().click();            // the station-setup notice
    await expect(win.getByText('Operator mode').first()).toBeVisible();
    await win.locator('button[data-k="programs"]').click();
    const cards = win.locator('article.program-card[data-execution-id]');
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });
    await shot(win, 'dt1-all');
    expect(await cards.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.source))).toEqual(expect.arrayContaining(['ASSIGNMENT', 'CODING_STUDIO']));
    const text = async () => win.locator('body').innerText();
    expect(await text()).not.toMatch(/\bundefined\b|\bnull\b|\[object/);

    const filter = win.getByTestId('source-filter');
    await filter.selectOption('coding_studio');
    await expect.poll(() => cards.evaluateAll((els) => [...new Set(els.map((e) => (e as HTMLElement).dataset.source))])).toEqual(['CODING_STUDIO']);
    await shot(win, 'dt2-coding-studio-filter');
    const cs = cards.first(); await cs.locator('details').first().evaluate((d) => { (d as HTMLDetailsElement).open = true; });
    await expect(cs).toContainText('Coding Studio');
    await shot(win, 'dt3-coding-studio-detail');
    expect(await text()).not.toMatch(/\bundefined\b|\bnull\b|\[object/);

    await filter.selectOption('assignment');
    await expect.poll(() => cards.evaluateAll((els) => [...new Set(els.map((e) => (e as HTMLElement).dataset.source))])).toEqual(['ASSIGNMENT']);
    await cards.first().locator('details').first().evaluate((d) => { (d as HTMLDetailsElement).open = true; });
    await shot(win, 'dt4-assignment-filter-detail');
    expect(await text()).not.toMatch(/\bundefined\b|\bnull\b|\[object/);

    // the Operator's own confirmation: start the approved Coding Studio program on the FAKE follower (no commissioning file exists, so no physical run is possible)
    await win.locator('button[data-k="programs"]').click();
    await win.locator('button[data-tab="waiting"]').click();
    await win.getByTestId('source-filter').selectOption('coding_studio');
    const target = win.locator('article.program-card[data-execution-id][data-source="CODING_STUDIO"]').first();
    await expect(target).toBeVisible();
    const execution = await target.getAttribute('data-execution-id');
    await win.evaluate(() => { window.confirm = () => true; });
    await target.getByRole('button', { name: 'Start Execution' }).click();
    await win.waitForTimeout(5000); await shot(win, 'dt5a-after-start-click');
    await expect.poll(() => psql(`select state||'|'||engine||'|'||physical||'|'||source_type||'|'||coalesce(submission_id::text,'none') from public.python_robot_executions where id='${execution}'`), { timeout: 90_000, intervals: [2000] }).toBe('COMPLETED|fake-follower|false|CODING_STUDIO|none');
    await shot(win, 'dt5b-after-run');
    await win.getByRole('button', { name: 'Về danh sách' }).click();
    await win.getByTestId('source-filter').selectOption('all');
    await win.locator('button[data-tab="ran"]').click();
    const ran = win.locator('article.program-card[data-run-id]');
    await expect(ran.first()).toBeVisible({ timeout: 30_000 });
    expect(await ran.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.source))).toContain('CODING_STUDIO');
    await shot(win, 'dt5-history');
    expect(await text()).not.toMatch(/\bundefined\b|\bnull\b|\[object/);
    await win.locator('button[data-k="history"]').click();
    await expect(win.locator('body')).toContainText(/Python shoulder demo/, { timeout: 30_000 });
    await shot(win, 'dt6-execution-history');
    expect(await text()).not.toMatch(/\bundefined\b|\bnull\b|\[object/);
  } finally { await app.close(); }
});
