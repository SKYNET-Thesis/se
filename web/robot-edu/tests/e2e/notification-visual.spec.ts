import { expect, test, type Page } from '@playwright/test';
import { loadFixture, signIn, type Fixture } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * What the person SEES, in real Chrome against the real API: the four toast colours (with icon and word), at most three toasts, auto-dismiss and pause on hover, dismiss keeps the
 * notification, a toast click opens its detail, Back, the All/Unread filters, read and read-all. Notifications are inserted into the disposable stack database with the columns the services write.
 */
const run = Date.now().toString(36);
const OUT = '../../docs/acceptance/notification-center/final';
let n = 0;
const add = (userId: string, orgId: string, severity: string, title: string, type = 'assignment.assigned', url: string | null = null) =>
  psql(`INSERT INTO public.notifications(recipient_user_id,organization_id,event_type,severity,title,message,action_url,metadata,dedup_key) VALUES('${userId}','${orgId}','${type}','${severity}','${title}','Message for ${title}',${url ? `'${url}'` : 'NULL'},'{}','v:${run}:${++n}')`);
const bell = (page: Page) => page.locator('[data-testid="notification-bell"]:visible');
const poll = async (page: Page) => { await page.waitForTimeout(2300); await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange'))); };
const rgb = (css: string) => css.match(/\d+(\.\d+)?/g)!.slice(0, 3).map(Number) as [number, number, number];
const HUE: Record<string, (c: [number, number, number]) => boolean> = {
  success: ([r, g, b]) => g > r && g > b, error: ([r, g, b]) => r > g && r > b, warning: ([r, g, b]) => r > b && g > b && r >= g, info: ([r, g, b]) => b > r && b > g,
};
let fixture: Fixture;
test.beforeAll(async () => { fixture = await loadFixture(); });
test.afterAll(() => { psql(`DELETE FROM public.notifications WHERE dedup_key LIKE 'v:${run}:%'`); });   // leave the shared stack as it was found

test('Student: four toast colours, max three, auto-dismiss, pause on hover, dismiss keeps it, click opens detail, Back, filters, read, read all', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const student = fixture.users.student!.userId; const org = fixture.schoolId; const delivery = String(fixture.programDeliveryId);
  psql(`DELETE FROM public.notifications WHERE recipient_user_id='${student}'`);
  await page.setViewportSize({ width: 1440, height: 900 }); await signIn(page, fixture, 'student'); await page.goto('/my-learning');
  await expect(bell(page)).toHaveAttribute('aria-label', 'Notifications, none unread'); await page.waitForTimeout(500);

  for (const [severity, word] of [['success', 'Success'], ['error', 'Error'], ['warning', 'Warning'], ['info', 'Info']] as const) {
    add(student, org, severity, `${word} toast ${run}`); await poll(page);
    const toast = page.getByTestId('notification-toast').filter({ hasText: `${word} toast ${run}` });
    await expect(toast).toBeVisible({ timeout: 10_000 }); await expect(toast).toHaveAttribute('data-kind', severity);
    await expect(toast).toContainText(word); await expect(toast.locator('svg').first()).toBeVisible();     // a word and an icon, not colour alone
    expect(HUE[severity]!(rgb(await toast.evaluate((el) => getComputedStyle(el).backgroundColor)))).toBe(true);
    await page.screenshot({ path: `${OUT}/toast-${severity}.png`, clip: { x: 1040, y: 56, width: 400, height: 150 } });
    await toast.getByRole('button', { name: 'Dismiss notification' }).click(); await expect(toast).toHaveCount(0);
  }
  expect(Number(psql(`SELECT count(*) FROM public.notifications WHERE recipient_user_id='${student}' AND read_at IS NULL`))).toBe(4);   // dismissing deleted nothing and read nothing
  await expect(bell(page)).toHaveAttribute('aria-label', 'Notifications, 4 unread');

  for (const k of ['one', 'two', 'three', 'four', 'five']) add(student, org, 'info', `Burst ${k} ${run}`);
  await poll(page);
  await expect(page.getByTestId('notification-toast')).toHaveCount(3, { timeout: 10_000 });                 // never more than three at once
  await page.screenshot({ path: `${OUT}/toasts-max-three.png` });
  const held = page.getByTestId('notification-toast').first(); const heldTitle = await held.textContent(); await held.hover(); await page.waitForTimeout(8500);
  await expect(page.getByTestId('notification-toast')).toHaveCount(1);                                       // the others left after ~7 s, the hovered one is paused
  expect(await page.getByTestId('notification-toast').first().textContent()).toBe(heldTitle);
  await page.mouse.move(600, 600); await expect(page.getByTestId('notification-toast')).toHaveCount(0, { timeout: 12_000 });   // then they leave by themselves

  add(student, org, 'success', `Open me ${run}`, 'grade.published', `/my-learning/${delivery}`); await poll(page);
  const openMe = page.getByTestId('notification-toast').filter({ hasText: `Open me ${run}` }); await expect(openMe).toBeVisible({ timeout: 10_000 });
  await openMe.getByTestId('notification-toast-open').click();
  const popover = page.getByRole('dialog', { name: 'Notifications' });
  await expect(popover.getByTestId('notification-detail')).toContainText(`Open me ${run}`); await expect(openMe).toHaveCount(0);
  await page.screenshot({ path: `${OUT}/toast-click-detail.png` });
  await popover.getByRole('button', { name: 'Notifications' }).click();                                      // Back
  await expect(popover.getByTestId('notification-list')).toBeVisible(); await expect(popover.getByTestId('notification-detail')).toHaveCount(0);
  const unreadBefore = Number(psql(`SELECT count(*) FROM public.notifications WHERE recipient_user_id='${student}' AND read_at IS NULL`));
  await popover.getByTestId('notification-tab-unread').click();
  await expect(popover.getByTestId('notification-item')).toHaveCount(unreadBefore);
  await expect(popover.getByTestId('notification-item').filter({ hasText: `Open me ${run}` })).toHaveCount(0);   // opened = read, so not in Unread
  await page.screenshot({ path: `${OUT}/popover-unread.png` });
  await popover.getByTestId('notification-tab-all').click();
  const all = await popover.getByTestId('notification-item').count(); expect(all).toBeGreaterThan(unreadBefore);
  await expect(popover.getByTestId('notification-item').filter({ hasText: `Open me ${run}` })).toHaveAttribute('data-read', 'true');
  await popover.getByTestId('notification-item').filter({ hasText: `Success toast ${run}` }).click();
  await expect.poll(() => Number(psql(`SELECT count(*) FROM public.notifications WHERE recipient_user_id='${student}' AND read_at IS NULL`))).toBe(unreadBefore - 1);
  await popover.getByRole('button', { name: 'Notifications' }).click();
  await popover.getByTestId('notification-read-all').click();
  await expect.poll(() => Number(psql(`SELECT count(*) FROM public.notifications WHERE recipient_user_id='${student}' AND read_at IS NULL`))).toBe(0);
  await expect(bell(page)).toHaveAttribute('aria-label', 'Notifications, none unread');
  await page.screenshot({ path: `${OUT}/popover-all-read.png` });
  expect(errors).toEqual([]);
});

for (const [who, route, type, url] of [['instructor', '/teacher', 'submission.new', '/teacher/submissions'], ['schoolAdmin', '/school/devices', 'device.disconnected', '/school/devices']] as const) {
  test(`${who}: toast, popover and detail render for this role`, async ({ page }) => {
    const user = fixture.users[who]!.userId; const org = fixture.schoolId;
    await page.setViewportSize({ width: 1440, height: 900 }); await signIn(page, fixture, who); await page.goto(route); await expect(bell(page)).toBeVisible(); await page.waitForTimeout(500);
    add(user, org, 'warning', `${who} warning ${run}`, type, url); await poll(page);
    const toast = page.getByTestId('notification-toast').filter({ hasText: `${who} warning ${run}` });
    await expect(toast).toBeVisible({ timeout: 10_000 }); await expect(toast).toHaveAttribute('data-kind', 'warning');
    await page.screenshot({ path: `${OUT}/${who}-toast-warning.png` });
    await toast.getByTestId('notification-toast-open').click();
    await expect(page.getByRole('dialog', { name: 'Notifications' }).getByTestId('notification-detail')).toContainText('Warning'); await page.screenshot({ path: `${OUT}/${who}-detail.png` });
  });
}
