import { expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn, type Fixture } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * The server-backed Notification Center in a real browser against the real API and PostgreSQL (migration AC).
 * - The device notification is produced by the REAL domain transition (a School Admin registers an Edge device through the API).
 * - The other notifications are controlled fixtures inserted into this disposable database with the same columns the services write; no robot, no Production data.
 * Everything asserted here is what the person sees: severity colour + icon + word, read state stored on the server, deep links, isolation between people.
 */
const run = Date.now().toString(36);
const insert = (userId: string, orgId: string, type: string, severity: string, title: string, message: string, url: string | null, key: string) =>
  psql(`INSERT INTO public.notifications(recipient_user_id,organization_id,event_type,severity,title,message,action_url,metadata,dedup_key) VALUES('${userId}','${orgId}','${type}','${severity}','${title}','${message}',${url ? `'${url}'` : 'NULL'},'{"assignment":"Pick and place"}','e2e:${run}:${key}')`);
const bell = (page: Page) => page.locator('[data-testid="notification-bell"]:visible');
const items = (page: Page) => page.getByRole('dialog', { name: 'Notifications' }).getByTestId('notification-item');
const unreadOnServer = (userId: string) => Number(psql(`SELECT count(*) FROM public.notifications WHERE recipient_user_id='${userId}' AND read_at IS NULL AND dedup_key LIKE 'e2e:${run}:%'`));

let fixture: Fixture;
test.beforeAll(async () => { fixture = await loadFixture(); });
test.afterAll(() => { psql(`DELETE FROM public.notifications WHERE dedup_key LIKE 'e2e:${run}:%'`); });   // leave the shared stack as it was found

test('student: four kinds, detail marks read on the server, deep link, persistence after reload, mark all read, and another person\'s notifications are never shown', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  const student = fixture.users.student!.userId; const org = fixture.schoolId; const delivery = String(fixture.programDeliveryId);
  insert(student, org, 'assignment.assigned', 'info', `New assignment ${run}`, 'Pick and place was assigned in Class A.', `/my-learning/${delivery}`, 's1');
  insert(student, org, 'assignment.deadline_soon', 'warning', `Deadline soon ${run}`, 'Pick and place is due in 24 hours.', `/my-learning/${delivery}`, 's2');
  insert(student, org, 'grade.published', 'success', `Grade published ${run}`, 'Pick and place: 9 / 10 points.', `/my-learning/${delivery}`, 's3');
  insert(student, org, 'simulation.failed', 'error', `Simulation failed ${run}`, 'Your program did not complete.', null, 's4');
  insert(fixture.users.instructor!.userId, org, 'submission.new', 'info', `Instructor only ${run}`, 'Not for the student.', null, 'i0');
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, fixture, 'student'); await page.goto('/my-learning');
  await expect(bell(page)).toHaveAttribute('aria-label', /^Notifications, [4-9]\d* unread$|^Notifications, \d{2,} unread$/);
  await bell(page).click();
  const popover = page.getByRole('dialog', { name: 'Notifications' });
  await expect(popover).toBeVisible();
  await expect(popover.getByText(`Instructor only ${run}`)).toHaveCount(0);                       // role isolation
  const kinds = async () => (await items(page).evaluateAll((els) => els.map((el) => `${(el as HTMLElement).dataset.kind}:${el.textContent}`))).filter((text) => text.includes(run));
  const listed = await kinds();
  for (const [kind, title] of [['info', 'New assignment'], ['warning', 'Deadline soon'], ['success', 'Grade published'], ['error', 'Simulation failed']]) expect(listed.some((text) => text.startsWith(`${kind}:`) && text.includes(`${title} ${run}`))).toBe(true);
  await expect(items(page).first().locator('svg')).toBeVisible();                                 // an icon, not colour alone
  const before = unreadOnServer(student);
  const target = items(page).filter({ hasText: `Grade published ${run}` });
  await target.click();
  await expect(popover.getByTestId('notification-detail')).toContainText('Success');
  await expect.poll(() => unreadOnServer(student)).toBe(before - 1);                              // stored on the server, not in the browser
  const path = new URL(page.url()).pathname;
  await popover.getByTestId('notification-cta').click();
  await expect.poll(() => new URL(page.url()).pathname).toBe(`/my-learning/${delivery}`); expect(path).not.toBe(`/my-learning/${delivery}`);
  // a different browser profile (no local state at all) sees the same read state
  const other = await page.context().browser()!.newContext({ baseURL: page.url().split('/').slice(0, 3).join('/') }); const second = await other.newPage();
  await signIn(second, fixture, 'student'); await second.goto('/my-learning'); await second.setViewportSize({ width: 1440, height: 900 });
  await bell(second).click();
  await expect(second.getByRole('dialog', { name: 'Notifications' }).getByTestId('notification-item').filter({ hasText: `Grade published ${run}` })).toHaveAttribute('data-read', 'true');
  await second.getByRole('dialog', { name: 'Notifications' }).getByTestId('notification-read-all').click();
  await expect.poll(() => unreadOnServer(student)).toBe(0);
  await expect(bell(second)).toHaveAttribute('aria-label', 'Notifications, none unread');
  // multi-tab: the first tab learns about it on focus, without a reload
  await page.waitForTimeout(2500); await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
  await expect(bell(page)).toHaveAttribute('aria-label', 'Notifications, none unread');
  await page.reload(); await expect(bell(page)).toHaveAttribute('aria-label', 'Notifications, none unread');
  await other.close();
  expect(errors).toEqual([]);
});

test('school admin: a real device registration arrives as a toast, opens its detail, and links to the devices page; the student never sees it', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  const token = await signIn(page, fixture, 'schoolAdmin'); await page.goto('/school/devices');
  await expect(bell(page)).toBeVisible(); await page.waitForTimeout(500);                         // first load = history: no toast
  await expect(page.getByTestId('notification-toast')).toHaveCount(0);
  const name = `edge-${run}`;
  const registered = await call(page, token, 'POST', `/education-admin/organizations/${fixture.schoolId}/devices`, { name, deviceKind: 'edge_runtime' });
  expect(registered.status).toBe(201);
  await page.waitForTimeout(2500); await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));   // the 30 s poll, brought forward
  const toast = page.getByTestId('notification-toast').filter({ hasText: name });
  await expect(toast).toBeVisible({ timeout: 15_000 }); await expect(toast).toHaveAttribute('data-kind', 'info');
  await expect(page.getByTestId('notification-toast')).toHaveCount(1);
  await page.waitForTimeout(2500); await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(600);
  await expect(page.getByTestId('notification-toast')).toHaveCount(1);                            // polling again never repeats it
  await toast.getByTestId('notification-toast-open').click();
  const popover = page.getByRole('dialog', { name: 'Notifications' });
  await expect(popover.getByTestId('notification-detail')).toContainText('New Edge device registered');
  await expect(popover.getByTestId('notification-detail')).toContainText(name);
  const cta = popover.getByTestId('notification-cta'); await expect(cta).toHaveAttribute('href', '/school/devices');
  await page.keyboard.press('Escape'); await expect(popover).toHaveCount(0);
  // the toast was dismissed by opening it, and the history keeps it
  await expect(page.getByTestId('notification-toast')).toHaveCount(0);
  const student = await page.context().browser()!.newContext({ baseURL: page.url().split('/').slice(0, 3).join('/') }); const sp = await student.newPage();
  await signIn(sp, fixture, 'student'); await sp.goto('/my-learning'); await sp.setViewportSize({ width: 1440, height: 900 });
  const own = await call(sp, await signIn(sp, fixture, 'student'), 'GET', '/me/notifications?limit=50');
  expect(own.status).toBe(200); expect(JSON.stringify(own.body)).not.toContain(name);
  await student.close();
  expect(errors).toEqual([]);
});

test('instructor and student bells work at phone, tablet, laptop and wide widths without clipping', async ({ page }) => {
  insert(fixture.users.instructor!.userId, fixture.schoolId, 'submission.new', 'info', `Resp ${run}`, 'A student submitted Pick and place.', null, 'r1');
  await signIn(page, fixture, 'instructor');
  for (const [width, height] of [[390, 844], [768, 1024], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height }); await page.goto('/teacher');
    await bell(page).click();
    const popover = page.getByTestId('notification-popover'); await expect(popover).toBeVisible();
    const box = (await popover.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5); expect(box.y + box.height).toBeLessThanOrEqual(height + 0.5);
    await page.keyboard.press('Escape'); await expect(popover).toHaveCount(0);
  }
});
