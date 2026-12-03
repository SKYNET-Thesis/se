import { expect, test, type Page } from '@playwright/test';

/**
 * Public website (signed out): homepage content and navigation, honest Desktop download area, no broken same-origin links or assets,
 * responsive layout, no console errors, public entry points. Real browser against the real dev server; nothing is mocked.
 */
const VIEWPORTS = [{ width: 1440, height: 900 }, { width: 768, height: 1024 }, { width: 390, height: 844 }];

async function collect(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  page.on('requestfailed', (request) => { if (new URL(request.url()).origin === new URL(page.url() === 'about:blank' ? 'http://127.0.0.1' : page.url()).origin) problems.push(`failed: ${request.url()}`); });
  page.on('response', (response) => { const url = new URL(response.url()); if (url.hostname === '127.0.0.1' && response.status() >= 400 && !url.pathname.startsWith('/api')) problems.push(`${response.status()} ${url.pathname}`); });
  return problems;
}

test('homepage renders its chapters, navigation anchors resolve and the page raises no errors', async ({ page }) => {
  const problems = await collect(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page).toHaveTitle(/VISTA/);
  // every in-page navigation anchor points at an element that exists
  const anchors = await page.locator('header a[href^="#"], nav a[href^="#"]').evaluateAll((nodes) => [...new Set(nodes.map((node) => (node as HTMLAnchorElement).getAttribute('href')!))]);
  expect(anchors.length).toBeGreaterThan(3);
  for (const href of anchors) { if (href !== '#top') await expect(page.locator(href), `anchor ${href}`).toHaveCount(1); }
  // every internal route linked from the homepage renders (no dead links); external links open safely
  const internal = await page.locator('a[href^="/"]').evaluateAll((nodes) => [...new Set(nodes.map((node) => (node as HTMLAnchorElement).getAttribute('href')!))]);
  for (const href of internal) { const response = await page.request.get(href); expect(response.status(), `link ${href}`).toBe(200); }
  const blank = await page.locator('a[target="_blank"]').evaluateAll((nodes) => nodes.map((node) => (node as HTMLAnchorElement).rel));
  for (const rel of blank) expect(rel).toMatch(/noopener/);
  // images that are present have loaded
  const broken = await page.locator('img').evaluateAll((nodes) => (nodes as HTMLImageElement[]).filter((image) => image.complete && image.naturalWidth === 0 && image.currentSrc).map((image) => image.currentSrc));
  expect(broken).toEqual([]);
  expect(problems).toEqual([]);
});

test('entry points: Sign in leads to the sign-in page; there is no public self-registration; protected routes send visitors to sign in', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('a[href="/register"], a[href="/signup"]')).toHaveCount(0);       // accounts are created by administrators, never self-registered
  const cta = page.locator('a[href="/login"]').first();
  await expect(cta).toBeVisible();
  await cta.click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: /Enter VISTA/ })).toBeVisible();
  for (const path of ['/courses', '/my-learning', '/admin/courses', '/teacher', '/school', '/lab', '/studio']) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login/);
  }
  await page.goto('/this-route-does-not-exist');
  await expect(page).toHaveURL(/\/login/);
});

/**
 * The Desktop download moved from a homepage chapter (#v2-download, public v0.1.0 DEB) to the dedicated /download page (commit 429be03). That page deliberately
 * publishes NO installer link while the v0.1.1 candidate is not approved and hosted (`desktopRelease.artifactUrl === null`). This test asserts that honest state
 * in a real browser: the candidate and its checksums are shown, no installer link is exposed, nothing claims Windows/macOS availability, no console errors.
 */
test('Desktop download page: candidate v0.1.1 with verified checksums, no public installer link, no unavailable platform presented as downloadable', async ({ page }) => {
  const problems = await collect(page);
  await page.goto('/download');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  const body = page.locator('body');
  await expect(body).toContainText('0.1.1');
  await expect(body).toContainText('9a83dca09df7bdece0e6d91f036a782e11690b03ff554a46df511b917a4e91d1');   // AppImage candidate checksum (src/data/desktop-release.ts)
  await expect(body).toContainText('7d1b910575bc8663061426e4d22f167fceb50da99dace98a26905646bb16b452');   // DEB candidate checksum
  // no installer is linked anywhere on the page: nothing is public until the owner approves and hosts the release
  const links = await page.locator('a[href]').evaluateAll((nodes) => nodes.map((node) => (node as HTMLAnchorElement).href));
  expect(links.filter((href) => /\.(exe|dmg|pkg|msi|deb|rpm|appimage|zip|tar\.gz)(\?|$)/i.test(href))).toEqual([]);
  // unavailable platforms are never offered as a working download
  await expect(page.getByRole('link', { name: /download.*(windows|macos|\.exe|\.dmg)/i })).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(problems).toEqual([]);
});

for (const viewport of VIEWPORTS) {
  test(`homepage and sign-in fit a ${viewport.width}px screen without horizontal scrolling`, async ({ page }) => {
    await page.setViewportSize(viewport);
    for (const path of ['/', '/login', '/forgot-password']) {
      await page.goto(path);
      await expect(page.locator('main, h1').first()).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} at ${viewport.width}px`).toBeLessThanOrEqual(1);
    }
  });
}
