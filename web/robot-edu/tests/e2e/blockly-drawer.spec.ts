import { expect, test } from '@playwright/test';
import { loadFixture, signIn } from './helpers/academic';

/** Regression: the Blockly toolbox (z-index 70 inside the workspace) must never paint over the navigation drawer, and closing the drawer must leave the workspace untouched. */
for (const [width, height] of [[390, 844], [768, 1024], [1440, 900], [1920, 1080]]) {
  test(`Blockly workspace + navigation drawer at ${width}px: every link is on top and clickable, the workspace is intact afterwards`, async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
    const fixture = await loadFixture();
    await page.setViewportSize({ width, height }); await signIn(page, fixture, 'student');
    await page.goto('/blockly-lab');
    await page.waitForSelector('.vista-blockly .blocklyToolboxCategory', { state: 'attached', timeout: 30_000 }); await page.waitForTimeout(600);
    const blocks = () => page.locator('.vista-blockly .blocklyBlockCanvas .blocklyDraggable').count();
    const before = await blocks(); const categories = await page.locator('.vista-blockly .blocklyToolboxCategory').count();
    expect(categories).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Open navigation' }).click();
    const drawer = page.getByRole('dialog', { name: 'Navigation' }); await expect(drawer).toBeVisible(); await page.waitForTimeout(400);
    const links = drawer.locator('a');
    const count = await links.count(); expect(count).toBeGreaterThan(3);
    for (let i = 0; i < count; i++) {                                                  // every item is visible and is what a click would hit
      const link = links.nth(i); await link.scrollIntoViewIfNeeded(); await expect(link).toBeVisible();
      const hit = await link.evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.x + Math.min(12, r.width / 2), r.y + r.height / 2); return !!top && (el === top || el.contains(top)); });
      expect(hit, `link ${i} is covered`).toBe(true);
    }
    const box = (await drawer.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    await page.screenshot({ path: `../../docs/acceptance/notification-center/final/blockly-drawer-${width}.png` });
    await page.keyboard.press('Escape'); await expect(drawer).toHaveCount(0);
    expect(await blocks()).toBe(before);                                                // workspace and blocks intact
    expect(await page.locator('.vista-blockly .blocklyToolboxCategory').count()).toBe(categories);
    const toolboxHit = await page.locator('.vista-blockly .blocklyToolboxCategory').first().evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!top && el.contains(top); });
    expect(toolboxHit).toBe(true);                                                      // and the workspace is usable again
    await page.getByRole('button', { name: 'Open navigation' }).click(); await page.getByRole('dialog', { name: 'Navigation' }).locator('a').first().click();
    await expect(page.getByRole('dialog', { name: 'Navigation' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}
