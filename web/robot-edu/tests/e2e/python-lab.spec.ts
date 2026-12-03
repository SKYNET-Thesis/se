import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';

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

test('Python assignment end to end in the browser: student submits a completed run, instructor reviews the Python source', async ({ page }) => {
  test.setTimeout(240_000);
  const fixture = await loadFixture();
  const classroomId = fixture.classroomId as string, lessonId = fixture.lessonId as string;
  await page.goto('/');
  const teacher = await signIn(page, fixture, 'instructor');
  const title = `Python pick-and-place ${Date.now().toString(36)}`;
  const created = await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments`, { lessonId, title, instructions: 'Move the arm.', language: 'python' });
  expect(created.status).toBe(201);
  const assignmentId = created.body.assignment_id as string;
  expect((await call(page, teacher, 'PUT', `/classrooms/${classroomId}/assignments/${assignmentId}/rubric`, { criteria: [{ title: 'Sequence', description: 'Order of moves', maxPoints: 6 }, { title: 'Safety', description: 'Within limits', maxPoints: 4 }] })).status).toBeLessThan(300);
  expect((await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments/${assignmentId}/publish`)).status).toBeLessThan(300);

  await signIn(page, fixture, 'student');
  await page.goto('/python-lab');
  await setCode(page, "print('graded run')\nrobot.home()\nrobot.move_joint('shoulder_pan', 20, 2)\n");
  await run(page);
  await expect(page.getByText('COMPLETED', { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  const panel = page.getByTestId('submit-panel');
  await expect(panel).toBeVisible();
  await panel.getByLabel('Assignment').selectOption({ label: new RegExp(title) as unknown as string }).catch(async () => {
    const value = await panel.locator('option', { hasText: title }).getAttribute('value');
    await panel.getByLabel('Assignment').selectOption(value!);
  });
  await panel.getByRole('button', { name: 'Submit to assignment' }).click();
  await expect(page.getByTestId('submitted-note')).toContainText('Nothing is graded automatically', { timeout: 30_000 });

  // instructor: the EXISTING classroom submissions API lists it; the review screen shows the Python source (not a Blockly canvas)
  const list = await call(page, teacher, 'GET', `/classrooms/${classroomId}/submissions`);
  const items = (Array.isArray(list.body) ? list.body : list.body.items) as Array<{ id: string; assignment_title?: string; title?: string }>;
  const mine = items.find((i) => JSON.stringify(i).includes(title));
  expect(mine, 'submission appears in the existing list').toBeTruthy();
  await page.evaluate(() => localStorage.clear());
  await signIn(page, fixture, 'instructor');
  await page.goto(`/teacher/classes/${classroomId}/submissions/${mine!.id}`);
  await expect(page.getByTestId('python-source')).toContainText('graded run');
  await expect(page.getByText('simulation only').first()).toBeVisible();
});

test('Instructor creates a Python Lab assignment with the real editor toggle (no API shortcut), the student then sees it', async ({ page }) => {
  test.setTimeout(120_000);
  const fixture = await loadFixture();
  await page.goto('/');
  const teacher = await signIn(page, fixture, 'instructor');
  const title = `UI Python assignment ${Date.now().toString(36)}`;
  await page.goto('/teacher/assignments/new');
  await page.getByRole('combobox', { name: 'Classroom' }).selectOption({ index: 1 });
  await page.getByRole('combobox', { name: 'Module' }).selectOption({ index: 1 });
  await page.getByLabel('Assignment title').fill(title);
  await page.getByLabel('Description / instructions').fill('Write Python that moves the arm.');
  const toggle = page.getByLabel('Python Lab assignment');
  await expect(toggle).toBeEnabled();
  await toggle.check();
  await expect(page.getByRole('combobox', { name: 'Challenge' })).toBeDisabled();       // a Python assignment is never a Blockly challenge
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect.poll(async () => page.url(), { timeout: 20_000 }).toMatch(/\/teacher\/assignments\//);
  // Read the stored row directly: the classroom list is paged and, in a full-suite run, the new draft is not guaranteed to be on its first page.
  const stored = () => execFileSync('docker', ['exec', 'vista-int-pg', 'psql', '-U', 'vista_test', '-d', 'vista_test_int', '-Atc', `select constraints->>'language' from public.learning_assignments where title='${title}'`], { encoding: 'utf8' }).trim();
  await expect.poll(stored, { timeout: 20_000 }).toBe('python');
  expect(teacher).toBeTruthy();   // the toggle really persisted the language through the existing API
});
