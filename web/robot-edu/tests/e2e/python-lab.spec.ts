import { expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * REAL browser -> real Education API -> real PostgreSQL -> a real Edge Agent PROCESS (started by the runner, bubblewrap sandbox, MuJoCo engine, or the mock engine, which the page reports as such).
 * Requires the agent to be running against the same API (see edge/ubuntu-agent/e2e/README). Nothing here can move a robot: the page offers SIMULATION only.
 */
async function setCode(page: Page, code: string) {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Delete');
  await page.keyboard.insertText(code);
}
const run = async (page: Page) => page.getByRole('button', { name: /Run & Evaluate/ }).click();

test('Student Python Lab: edit, run in simulation on the Edge, see console/plan/result, errors explained; instructor reviews', async ({ page }) => {
  test.setTimeout(240_000);
  const fixture = await loadFixture();
  await page.goto('/');
  await signIn(page, fixture, 'student');
  await page.goto('/python-lab');
  await expect(page.getByRole('heading', { name: 'Coding Studio' })).toBeVisible();
  await expect(page.getByTestId('status-bar')).toContainText('Simulation only · no robot connected');
  await expect(page.getByRole('button', { name: /real robot/i })).toHaveCount(0); // the Web never offers a physical run
  await expect(page.locator('.cm-content')).toContainText('robot.home()'); // starter code with syntax-highlighted editor
  await expect(page.locator('.cm-line span').first()).toBeVisible();      // highlighting spans exist

  // 1. valid program -> COMPLETED with console output, plan and simulation result
  await setCode(page, "print('hello from the lab')\nrobot.home()\nrobot.move_joint('elbow_flex', 30, 2)\nrobot.open_gripper()\n");
  await run(page);
  await expect(page.getByTestId('run-phase')).toHaveText('Completed', { timeout: 60_000 });
  await expect(page.getByTestId('console')).toContainText('hello from the lab');
  await expect(page.getByTestId('submit-panel')).toHaveCount(0);   // practice without an assignment hands nothing in
  await page.getByRole('tab', { name: 'Evaluation' }).click();
  await expect(page.getByText(/Robot plan \(3 commands\)/)).toBeVisible();
  await expect(page.getByTestId('sim-result')).toContainText(/MuJoCo simulation finished|Run on a test engine \(mock\)/);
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
  await page.getByRole('tab', { name: 'Run History' }).click();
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
  await expect(page.getByRole('button', { name: /Run & Evaluate/ })).toHaveCount(0);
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

  const delivery = created.body.id as string;
  await signIn(page, fixture, 'student');
  await page.goto(`/python-lab?assignment=${delivery}`);
  await expect(page.getByTestId('assignment-description')).toContainText('Move the arm.');
  await setCode(page, "print('graded run')\nrobot.home()\nrobot.move_joint('shoulder_pan', 20, 2)\n");
  await run(page);
  await expect(page.getByTestId('run-phase')).toHaveText('Completed', { timeout: 60_000 });
  const panel = page.getByTestId('submit-panel');
  await expect(panel).toBeVisible();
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
  const toggle = page.getByRole('radio', { name: 'Python Lab assignment' });
  await expect(toggle).toBeEnabled();
  await page.getByText('Python Programming', { exact: true }).click();                  // the radio itself is visually hidden inside its card
  await expect(toggle).toBeChecked();
  await expect(page.getByRole('combobox', { name: 'Challenge' })).toHaveCount(0);       // a Python assignment is never a Blockly challenge
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect.poll(async () => page.url(), { timeout: 20_000 }).toMatch(/\/teacher\/assignments\//);
  // Read the stored row directly: the classroom list is paged and, in a full-suite run, the new draft is not guaranteed to be on its first page.
  const stored = () => psql(`select constraints->>'language' from public.learning_assignments where title='${title}'`);
  await expect.poll(stored, { timeout: 20_000 }).toBe('python');
  expect(teacher).toBeTruthy();   // the toggle really persisted the language through the existing API
});

// Screenshots are written only when VISTA_SHOT_DIR is set (acceptance evidence).
const shot = async (page: Page, name: string) => {
  const dir = process.env.VISTA_SHOT_DIR;
  if (!dir) return;
  for (const [width, height] of [[1366, 768], [1920, 1080], [900, 800]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${dir}/web-${name}-${width}.png`, fullPage: true });
    if (width < 1024 && name.startsWith('student')) {
      await page.getByRole('region', { name: 'Simulation workspace' }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${dir}/web-${name}-${width}-lower.png` });
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
};

test('Python assignment opens the Python Lab from its own page, keeps it across refresh, replays the simulation and shows it to the instructor', async ({ page }) => {
  test.setTimeout(300_000);
  const fixture = await loadFixture();
  const classroomId = fixture.classroomId as string, lessonId = fixture.lessonId as string;
  await page.goto('/');
  const teacher = await signIn(page, fixture, 'instructor');
  const title = `Python twin ${Date.now().toString(36)}`;
  const created = await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments`, { lessonId, title, instructions: 'Rotate the base, then open and close the gripper.', language: 'python' });
  expect(created.status).toBe(201);
  const assignmentId = created.body.assignment_id as string, delivery = created.body.id as string;
  expect((await call(page, teacher, 'PUT', `/classrooms/${classroomId}/assignments/${assignmentId}/rubric`, { criteria: [{ title: 'Sequence', description: 'Order of moves', maxPoints: 10 }] })).status).toBeLessThan(300);
  expect((await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments/${assignmentId}/publish`)).status).toBeLessThan(300);

  await signIn(page, fixture, 'student');
  await page.goto(`/my-learning/${delivery}`);
  await page.getByRole('button', { name: 'Open Coding Studio' }).click();
  await expect(page).toHaveURL(new RegExp(`/python-lab\\?assignment=${delivery}`));
  await page.reload();
  await expect(page.locator('.cm-content')).toBeVisible();
  await setCode(page, "print('twin run')\nrobot.home()\nrobot.move_joint('shoulder_pan', 45, 2)\nrobot.open_gripper()\nrobot.close_gripper()\n");
  await run(page);
  await expect(page.getByTestId('sim-result')).toContainText(/MuJoCo simulation finished|Run on a test engine \(mock\)/, { timeout: 60_000 });
  if (process.env.VISTA_E2E_ENGINE === 'mujoco') {
    await page.setViewportSize({ width: 1366, height: 768 });
    for (const name of ['Replay', 'Reset', 'Submit to assignment']) await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('playback-time')).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  await shot(page, 'student-python-lab');

  await page.getByTestId('submit-panel').getByRole('button', { name: 'Submit to assignment' }).click();
  await expect(page.getByTestId('submitted-note')).toContainText('Nothing is graded automatically', { timeout: 30_000 });
  await shot(page, 'student-submitted');

  const list = await call(page, teacher, 'GET', `/classrooms/${classroomId}/submissions`);
  const items = (Array.isArray(list.body) ? list.body : list.body.items) as Array<{ id: string }>;
  const mine = items.find((i) => JSON.stringify(i).includes(title));
  expect(mine).toBeTruthy();
  await page.evaluate(() => localStorage.clear());
  await signIn(page, fixture, 'instructor');
  await page.goto(`/teacher/classes/${classroomId}/submissions/${mine!.id}`);
  const evidence = page.getByTestId('python-simulation-evidence');
  await expect(evidence).toContainText('Python simulation run: PASS', { timeout: 30_000 });
  await expect(evidence).toContainText('no robot was moved');
  if (process.env.VISTA_SHOT_DIR) { await evidence.scrollIntoViewIfNeeded(); await page.waitForTimeout(1500); await evidence.screenshot({ path: `${process.env.VISTA_SHOT_DIR}/web-instructor-evidence.png` }); }
});

test('Long lines wrap inside the editor, reflow when the panels are resized, and the saved program is exactly what was typed', async ({ page }) => {
  test.setTimeout(240_000);
  const fixture = await loadFixture();
  const classroomId = fixture.classroomId as string, lessonId = fixture.lessonId as string;
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  const teacher = await signIn(page, fixture, 'instructor');
  const title = `Wrap ${Date.now().toString(36)}`;
  const created = await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments`, { lessonId, title, instructions: 'Wrap test.', language: 'python' });
  const assignmentId = created.body.assignment_id as string, delivery = created.body.id as string;
  await call(page, teacher, 'PUT', `/classrooms/${classroomId}/assignments/${assignmentId}/rubric`, { criteria: [{ title: 'Sequence', description: 'Order', maxPoints: 10 }] });
  expect((await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments/${assignmentId}/publish`)).status).toBeLessThan(300);

  const student = await signIn(page, fixture, 'student');
  await page.goto(`/python-lab?assignment=${delivery}`);
  const source = `# ${'a'.repeat(320)}\n# ${'long comment with words '.repeat(14)}end\nrobot.home()\nrobot.move_joint("shoulder_pan", ${Array(30).fill('1').join(' + ')}, 2)\nif True:\n    print("indented")\n`;
  await setCode(page, source);
  const scroller = page.locator('.cm-scroller');
  const overflow = () => scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
  const firstLine = () => page.locator('.cm-line').first().evaluate((el) => el.getBoundingClientRect().height);
  const numbers = () => page.locator('.cm-lineNumbers .cm-gutterElement').evaluateAll((els) => els.map((el) => el.textContent).slice(1));
  expect(await overflow()).toBeLessThanOrEqual(1);
  expect(await firstLine()).toBeGreaterThan(40);                       // one source line, several screen rows
  expect(await numbers()).toEqual(['1', '2', '3', '4', '5', '6', '7']); // six lines and the final newline: wrapping adds none

  const columns = page.getByRole('separator', { name: 'Resize description and code' });
  const dragTo = async (x: number) => { const box = (await columns.boundingBox())!; await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(x, box.y + box.height / 2, { steps: 6 }); await page.mouse.up(); };
  await dragTo(1200);                                                   // widest description = narrowest editor
  await expect(columns).toHaveAttribute('aria-valuenow', '45');
  const narrow = await firstLine();
  expect(await overflow()).toBeLessThanOrEqual(1);
  await expect(page.getByRole('button', { name: 'Run & Evaluate' })).toBeInViewport();
  await shot(page, 'lab-wrap-narrow-editor');
  await page.setViewportSize({ width: 1366, height: 768 });
  await dragTo(100);                                                    // widest editor
  await expect(columns).toHaveAttribute('aria-valuenow', '20');
  await expect.poll(firstLine).toBeLessThan(narrow);
  expect(await overflow()).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: 'Show results', exact: true }).click();        // closed until the first run: only an open panel has a divider
  const rows = page.getByRole('separator', { name: 'Resize editor and results' });
  await rows.focus(); await page.keyboard.press('End');
  await expect(rows).toHaveAttribute('aria-valuenow', '82');
  await expect(page.getByRole('button', { name: 'Submit to assignment' })).toBeInViewport();
  await page.keyboard.press('Home');
  await expect(rows).toHaveAttribute('aria-valuenow', '35');
  await expect(page.locator('.cm-content')).toBeInViewport();
  await columns.dblclick(); await rows.dblclick();

  await run(page);
  await expect(page.getByTestId('run-phase')).toHaveText('Completed', { timeout: 60_000 });
  await expect(page.getByTestId('sim-status')).toHaveText('NOT EVALUATED');   // this practical has no simulation criteria: never an invented PASS
  const jobs = await call(page, student, 'GET', '/me/python-jobs');
  const list = (Array.isArray(jobs.body) ? jobs.body : jobs.body.items) as Array<{ source?: string }>;
  expect(list.some((j) => j.source === source)).toBe(true);
  await page.getByRole('button', { name: 'Submit to assignment' }).click();
  await expect(page.getByTestId('submitted-note')).toBeVisible({ timeout: 30_000 });
  await page.reload();
  expect(await overflow()).toBeLessThanOrEqual(1);
  const subs = await call(page, teacher, 'GET', `/classrooms/${classroomId}/submissions`);
  const mine = ((Array.isArray(subs.body) ? subs.body : subs.body.items) as Array<{ id: string }>).find((i) => JSON.stringify(i).includes(title))!;
  const detail = await call(page, teacher, 'GET', `/submissions/${mine.id}`);
  expect(detail.body.program_version.workspaceJson.source).toBe(source);
});
