import { defineConfig } from '@playwright/test';

/** Real-browser checks of the Python editor on its own (no API, no database): `npx playwright test -c playwright.ide.config.ts`.
 *  VISTA_IDE_HEADED=1 opens Google Chrome visibly; screenshots go to VISTA_IDE_SHOTS. */
const port = Number(process.env.VISTA_IDE_PORT ?? 4175);
export default defineConfig({
  testDir: './tests/ide', workers: 1, retries: 0, reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${port}`, browserName: 'chromium', channel: process.env.VISTA_IDE_HEADED ? 'chrome' : undefined, headless: !process.env.VISTA_IDE_HEADED, actionTimeout: 10_000, viewport: { width: 1100, height: 760 } },
  webServer: { command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort`, url: `http://127.0.0.1:${port}/ide-harness.html`, reuseExistingServer: false, timeout: 90_000 },
});
