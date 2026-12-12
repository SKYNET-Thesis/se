import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/** Notification bell with real data in a real browser: the person sees their own server-stored notifications; an item opens its detail and only the action goes to a real page. */
const fixture = JSON.parse(await readFile(process.env.VISTA_E2E_FIXTURE_FILE!, 'utf8')) as { users: Record<string, { authUserId: string }> };
const authPort = Number(process.env.VISTA_E2E_JWKS_PORT ?? 54321);

async function signIn(page: Page, who: string) {
  const s = await (await page.request.get(`http://127.0.0.1:${authPort}/token?sub=${fixture.users[who].authUserId}`)).json() as { access_token: string };
  if (page.url() === 'about:blank') await page.goto('/');
  await page.evaluate((v) => localStorage.setItem('sb-127-auth-token', JSON.stringify(v)), s);
}

for (const who of ['student', 'instructor'] as const) {
  test(`${who}: the notification bell lists items that open a detail, then a real page`, async ({ page }) => {
    const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page, who);
    await page.goto(who === 'student' ? '/my-learning' : '/teacher');
    const bell = page.locator('[data-testid="notification-bell"]:visible');
    await expect(bell).toBeVisible();
    await expect(bell).toHaveAttribute('aria-label', /^Notifications, (none unread|\d+ unread)$/);
    await bell.click();
    const popover = page.getByRole('dialog', { name: 'Notifications' });
    await expect(popover).toBeVisible();
    const items = popover.getByTestId('notification-item');
    const count = await items.count();
    if (count === 0) await expect(popover.getByTestId('notification-empty')).toBeVisible(); // an explicit empty state, never a blank popup
    else {
      const before = new URL(page.url()).pathname;
      await items.first().click();                                                           // opens the detail first: no navigation yet
      await expect(popover.getByTestId('notification-detail')).toBeVisible();
      expect(new URL(page.url()).pathname).toBe(before);
      const cta = popover.getByTestId('notification-cta');
      if (await cta.count()) {                                                               // an action exists only when the server stored a valid in-app destination
        const href = await cta.getAttribute('href');
        await cta.click();                                                                   // only the action goes to the real page
        await expect.poll(() => new URL(page.url()).pathname).toBe(href!.split('?')[0]);
        await expect(page.getByRole('main').first()).toBeVisible();
      }
    }
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
  });
}
