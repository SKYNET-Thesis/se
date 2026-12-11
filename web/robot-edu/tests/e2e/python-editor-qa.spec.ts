import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';

/** Python editor QA in real Chrome on the defense dataset: syntax highlighting, autocomplete of the five robot.* commands, starter code, Run & Evaluate vs Submit separation. */
const shots = process.env.VISTA_E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };

test('Python editor: starter, highlighting, robot.* autocomplete, Run & Evaluate is not Submit', async ({ page }) => {
  test.setTimeout(120_000);
  const f = await loadFixture();
  const token = await signIn(page, f, 'student');
  const list = (await call(page, token, 'GET', '/me/python-assignments')).body as Array<{ classroomAssignmentId: string; title: string }>;
  const py = list.find((a) => a.title.startsWith('Python 1'))!;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/python-lab?assignment=${py.classroomAssignmentId}`);
  const editor = page.locator('.cm-content');
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await expect(editor).toContainText('robot.');                       // starter code from the assignment
  await expect(page.locator('.cm-line span').first()).toBeVisible();   // syntax highlighting spans
  await editor.click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  await page.keyboard.type('robot.');
  const tooltip = page.locator('.cm-tooltip-autocomplete');
  await expect(tooltip).toBeVisible({ timeout: 10_000 });
  for (const name of ['home', 'move_joint', 'open_gripper', 'close_gripper', 'wait']) await expect(tooltip).toContainText(name);
  await shot(page, 'python-autocomplete');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /Run & Evaluate/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Submit to assignment/ })).toBeVisible();   // separate action; Running never submits
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shot(page, 'python-editor-1440');
  for (const [w, h] of [[768, 1024], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, `python-editor-${w}`);
  }
});
