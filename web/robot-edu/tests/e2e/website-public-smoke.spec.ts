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

const RELEASE_API = 'https://api.github.com/repos/leduc121/vista_lab/releases/latest';
const DEB_SHA = '09c5bf87b82a5bdf1e3ff25ee2c29ee1b59a34792ceb9adcd2d4b39eac009e0c';
const DEB_URL = 'https://github.com/leduc121/vista_lab/releases/download/v1.0.0/VISTA.Lab.Station-1.0.0-amd64.deb';

/**
 * /download and the homepage chapter read the latest PUBLISHED stable GitHub Release at run time (Linux x86_64 only). The GitHub API is stubbed so the
 * test is deterministic: no published release -> no download is offered; a published release -> .deb link, SHA-256 and install command; never Windows/macOS.
 */
test('Desktop download page: no stable release published -> nothing is offered for download', async ({ page }) => {
  const problems = await collect(page);
  await page.route(RELEASE_API, (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ tag_name: 'v1.0.0', draft: true, prerelease: false }) }));
  await page.goto('/download');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByTestId('no-release')).toBeVisible();
  expect(await page.locator('a[download]').count()).toBe(0);
  await expect(page.locator('body')).not.toContainText(/macOS|Windows|Coming soon/i);
  await page.waitForTimeout(300);
  expect(problems).toEqual([]);
});

test('Desktop download page and homepage: the published release gives the .deb link, SHA-256 and the install command, Linux x86_64 only', async ({ page }) => {
  const problems = await collect(page);
  await page.route(RELEASE_API, (route) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({
    tag_name: 'v1.0.0', draft: false, prerelease: false, published_at: '2026-12-18T01:00:00Z', body: 'notes',
    assets: [{ name: 'VISTA.Lab.Station-1.0.0-amd64.deb', size: 136650930, digest: `sha256:${DEB_SHA}`, browser_download_url: DEB_URL }],
  }) }));
  await page.goto('/download');
  await expect(page.getByTestId('release-version')).toHaveText('Version 1.0.0');
  await expect(page.getByTestId('download-deb')).toHaveAttribute('href', DEB_URL);
  await expect(page.getByTestId('sha-DEB')).toHaveText(DEB_SHA);
  await expect(page.getByTestId('install-command')).toContainText('sha256sum -c -');
  await expect(page.locator('body')).not.toContainText(/macOS|Windows|Coming soon/i);
  await page.goto('/#v2-download');
  await expect(page.getByTestId('chapter-version')).toContainText('v1.0.0');
  await expect(page.locator('#v2-download a[download]')).toHaveAttribute('href', DEB_URL);
  await expect(page.locator('#v2-download')).not.toContainText(/macOS|Windows|Coming soon/i);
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
