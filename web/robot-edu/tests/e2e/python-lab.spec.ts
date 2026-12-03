import { expect, test, type Page } from '@playwright/test';
import { loadFixture, signIn } from './helpers/academic';

/**
 * REAL browser -> real Education API -> real PostgreSQL -> a real Edge Agent PROCESS (started by the runner, bubblewrap sandbox, MOCK simulation engine).
 * Requires the agent to be running against the same API (see edge/ubuntu-agent/e2e/README). Nothing here can move a robot: the page offers SIMULATION only.
 */
async function setCode(page: Page, code: string) {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(code);
}
const run = async (page: Page) => page.getByRole('button', { name: /Run simulation/ }).click();

test('Student Python Lab: edit, run in simulation on the Edge, see console/plan/result, errors explained; instructor reviews', async ({ page }) => {
  test.setTimeout(240_000);
  const fixture = await loadFixture();
  await page.goto('/');
  await signIn(page, fixture, 'student');
  await page.goto('/python-lab');
  await expect(page.getByRole('heading', { name: 'Python Lab' })).toBeVisible();
  await expect(page.getByText('SIMULATION', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('No robot connected')).toBeVisible();
  const physical = page.getByRole('button', { name: /Run on real robot/ });
  await expect(physical).toBeDisabled();
  await expect(page.locator('.cm-content')).toContainText('robot.home()'); // starter code with syntax-highlighted editor
  await expect(page.locator('.cm-line span').first()).toBeVisible();      // highlighting spans exist

  // 1. valid program -> COMPLETED with console output, plan and simulation result
  await setCode(page, "print('hello from the lab')\nrobot.home()\nrobot.move_joint('elbow_flex', 30, 2)\nrobot.open_gripper()\n");
  await run(page);
  await expect(page.getByText('COMPLETED', { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('console')).toContainText('hello from the lab');
  await expect(page.getByText(/Robot plan \(3 commands\)/)).toBeVisible();
  await expect(page.getByTestId('sim-result')).toContainText(/Simulation passed \((mock|mujoco)\)/);
  await expect(page.getByTestId('sim-result')).toContainText('no robot moved');

  // 2. syntax error is explained with its line
  await setCode(page, 'robot.home()\nx = (');
  await run(page);
  await expect(page.getByRole('alert').filter({ hasText: /Syntax error \(line 2\)/ })).toBeVisible({ timeout: 60_000 });

  // 3. an unsafe target (500 degrees) is rejected, never executed
  await setCode(page, "robot.move_joint('elbow_flex', 500)");
  await run(page);
  await expect(page.getByRole('alert').filter({ hasText: /Runtime error \(line 1\).*outside/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('sim-result')).toHaveCount(0);

  // 4. history lists the runs
  await expect(page.getByRole('button', { name: /FAILED|COMPLETED/ }).first()).toBeVisible();

  // 5. the instructor reads the student's runs (program + console + plan), read-only
  await page.evaluate(() => localStorage.clear());
  await signIn(page, fixture, 'instructor');
  await page.goto('/teacher/python-jobs');
  await expect(page.getByRole('heading', { name: 'Python Lab runs' })).toBeVisible();
  await page.getByRole('button', { name: /COMPLETED/ }).first().click();
  await expect(page.getByTestId('job-detail')).toContainText("hello from the lab");
  await expect(page.getByTestId('job-detail')).toContainText(/Simulation engine: (mock|mujoco)/);
});

test('Python Lab is not reachable by an instructor as a student page (role gate)', async ({ page }) => {
  const fixture = await loadFixture();
  await page.goto('/');
  await signIn(page, fixture, 'instructor');
  await page.goto('/python-lab');
  await expect(page.getByRole('button', { name: /Run simulation/ })).toHaveCount(0);
});
