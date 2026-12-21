import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';
import { releaseWaitingWork } from './helpers/lab-review';

/**
 * Acceptance of the Python IDE and Blockly UX in real Chrome, on the disposable defense dataset (scripts/defense_demo_local.sh) with a SIMULATION
 * Edge Agent running the MuJoCo engine against that API. Nothing here can move a robot.
 */
const shots = process.env.VISTA_E2E_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
const editorText = (page: Page) => page.locator('[data-testid="python-editor"] .cm-line').evaluateAll((lines) => lines.map((l) => l.textContent).join('\n'));
async function setCode(page: Page, code: string) {
  await page.locator('[data-testid="python-editor"] .cm-content').click();
  await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  await page.keyboard.insertText(code);
}
const run = (page: Page) => page.getByRole('button', { name: 'Run & Evaluate' }).click();
const completed = (page: Page) => expect(page.getByTestId('run-phase')).toHaveText('Completed', { timeout: 90_000 });
const canvasFits = (page: Page) => page.locator('[data-testid="twin-panel"] canvas').evaluate((c) => {
  const canvas = c as HTMLCanvasElement; const box = canvas.parentElement!.getBoundingClientRect(); const own = canvas.getBoundingClientRect();
  return Math.abs(own.width - box.width) <= 2 && Math.abs(own.height - box.height) <= 2 && Math.abs(canvas.width / canvas.height - own.width / own.height) < 0.05;
});

test('Python IDE: theme, autocomplete, Format Code, twin beside the editor, resize, fullscreen, stale, drawer, submit', async ({ page }) => {
  test.setTimeout(420_000);
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  const f = await loadFixture();
  const token = await signIn(page, f, 'student');
  const list = (await call(page, token, 'GET', '/me/python-assignments')).body as Array<{ classroomAssignmentId: string; title: string }>;
  const assignment = list.find((a) => a.title.startsWith('Python 1'))!;
  // web-closure.spec.ts (run before this one in CI) leaves this student's Python 1 waiting for the instructor, which would keep Submit closed.
  await releaseWaitingWork(page, await signIn(page, f, 'instructor'), assignment.classroomAssignmentId);
  await signIn(page, f, 'student');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/python-lab?assignment=${assignment.classroomAssignmentId}`);
  const editor = page.locator('[data-testid="python-editor"]');
  await expect(editor.locator('.cm-content')).toContainText('robot.', { timeout: 30_000 });

  // Focus mode: no LMS sidebar or header, navigation one click away, full viewport height.
  await expect(page.getByRole('link', { name: 'Course Catalog' })).toHaveCount(0);
  expect((await page.getByRole('toolbar', { name: 'Program toolbar' }).boundingBox())!.y).toBeLessThan(12);
  const bar = (await page.getByTestId('status-bar').boundingBox())!;
  expect(bar.y + bar.height).toBeGreaterThan(880);
  expect((await editor.boundingBox())!.width).toBeGreaterThan(900);
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const coursesLink = page.getByRole('dialog', { name: 'Navigation' }).getByRole('link', { name: 'Courses' });
  await expect(coursesLink).toBeVisible();
  await expect(coursesLink).toHaveAttribute('href', '/courses');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Enter full screen' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
  await page.getByRole('button', { name: 'Exit full screen' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Back to the assignment and return: the draft is still there.
  await setCode(page, '# my draft\nrobot.home()\n');
  const labUrl = page.url();
  await page.getByRole('link', { name: '← Back to the module' }).click();
  await expect(page).toHaveURL(/\/courses\/[^/]+\/lessons\//);
  await expect(page.getByRole('link', { name: 'Courses' })).toBeVisible();
  // The Back link replaced the lab in history (the browser's Back does not reopen it), so the lab is opened again.
  await page.goto(labUrl);
  await expect(editor.locator('.cm-content')).toContainText('# my draft', { timeout: 30_000 });
  await expect(page.getByTestId('save-state')).toContainText('Draft saved');
  await page.reload();
  await expect(editor.locator('.cm-content')).toContainText('# my draft', { timeout: 30_000 });

  // Before the first run: editor only.
  await expect(page.getByTestId('twin-panel')).toBeHidden();
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByTestId('results-drawer')).toHaveAttribute('data-open', 'false');
  expect((await editor.boundingBox())!.width).toBeGreaterThan(600);
  await noSideScroll(page);
  await expect(page.getByTestId('cursor-position')).toHaveText('Ln 1, Col 1');
  await expect(page.getByRole('button', { name: 'Open the Digital Twin' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /real robot/i })).toHaveCount(0);
  // The sidebar collapses and comes back without touching the code.
  const typed = await editorText(page); const narrowEditor = (await editor.boundingBox())!.width;
  await page.getByRole('button', { name: 'Hide description' }).click();
  expect((await editor.boundingBox())!.width).toBeGreaterThan(narrowEditor + 150);
  await page.getByRole('button', { name: 'Description & Robot API' }).click();
  expect(await editorText(page)).toBe(typed);
  await shot(page, '01-python-before-run');

  // Bluloco Light, token colours as rendered.
  await setCode(page, '# Wave twice\ndef wave(times=2):\n    for i in range(times):\n        robot.move_joint("shoulder_pan", 20, 1)\n        robot.wait(0.5)\n    return LIMIT\n\n\nwave()\n');
  expect(await editor.locator('.cm-editor').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(249, 249, 249)');
  const colour = (text: string) => editor.locator('.cm-line span', { hasText: text }).last().evaluate((e) => getComputedStyle(e).color);
  for (const [text, rgb] of [['def', 'rgb(0, 152, 221)'], ['for', 'rgb(0, 152, 221)'], ['return', 'rgb(0, 152, 221)'], ['"shoulder_pan"', 'rgb(197, 163, 50)'], ['20', 'rgb(206, 51, 192)'],
    ['# Wave twice', 'rgb(160, 161, 167)'], ['range', 'rgb(35, 151, 74)'], ['move_joint', 'rgb(35, 151, 74)'], ['times', 'rgb(56, 58, 66)'], ['LIMIT', 'rgb(130, 63, 241)']] as const) {
    expect(await colour(text), text).toBe(rgb);
  }
  // No dark surface is left anywhere in the editor.
  expect(await editor.evaluate((root) => [root, ...root.querySelectorAll('*')].filter((e) => {
    const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g)?.map(Number);
    return m && (m[3] ?? 1) > 0.5 && m[0] + m[1] + m[2] < 300 && e.getBoundingClientRect().width > 20;
  }).length)).toBe(0);
  await expect(editor.locator('.cm-robot-api')).toHaveCount(2);
  await shot(page, '05-python-highlighting');

  // Autocomplete of the five supported commands.
  await setCode(page, '');
  await page.keyboard.type('robot.');
  const tooltip = page.locator('.cm-tooltip-autocomplete');
  await expect(tooltip).toBeVisible({ timeout: 10_000 });
  for (const name of ['home', 'move_joint', 'open_gripper', 'close_gripper', 'wait']) await expect(tooltip).toContainText(name);
  await shot(page, '05b-python-autocomplete');
  await page.keyboard.press('Escape');

  // Format Code (button), undo, redo, shortcut, invalid program.
  const messy = '# keep me\nfor i in range( 2 ):\n  robot.move_joint( "shoulder_pan",20 ,1 )   # sweep\n  robot.wait( 0.5 )\nrobot.home( )\n';
  const tidy = '# keep me\nfor i in range(2):\n    robot.move_joint("shoulder_pan", 20, 1)  # sweep\n    robot.wait(0.5)\nrobot.home()\n';
  await setCode(page, messy);
  await page.getByRole('button', { name: 'Format Code' }).click();
  await expect(page.getByTestId('format-note')).toContainText('Code formatted', { timeout: 30_000 });
  expect(await editorText(page)).toBe(tidy);
  await shot(page, '04-python-format-code');
  await editor.locator('.cm-content').click(); await page.keyboard.press('ControlOrMeta+Z');
  expect(await editorText(page)).toBe(messy);
  await page.keyboard.press('ControlOrMeta+Shift+Z');
  expect(await editorText(page)).toBe(tidy);
  await setCode(page, messy);
  await page.keyboard.press('Shift+Alt+F');
  await expect.poll(() => editorText(page)).toBe(tidy);
  const broken = 'if True:\nrobot.home()\n';
  await setCode(page, broken);
  await page.getByRole('button', { name: 'Format Code' }).click();
  await expect(page.getByTestId('format-note')).toContainText('Line 2');
  expect(await editorText(page)).toBe(broken);
  await shot(page, '04b-python-format-invalid');

  // Run: the twin opens beside the editor with the real MuJoCo trajectory.
  await setCode(page, 'robot.home()\nrobot.move_joint("shoulder_pan", 40, 2)\nrobot.move_joint("elbow_flex", 30, 2)\nrobot.open_gripper()\nprint("done")\n');
  await run(page);
  await completed(page);
  const twin = page.getByTestId('twin-panel');
  await expect(twin).toBeVisible();
  await expect(twin.getByText('SIMULATION REPLAY')).toBeVisible();
  await expect(twin.locator('canvas')).toHaveCount(1);
  const side = async () => ({ editor: (await editor.boundingBox())!, twin: (await twin.boundingBox())! });
  const boxes = await side();
  expect(boxes.twin.x).toBeGreaterThan(boxes.editor.x + boxes.editor.width - 1);
  expect(boxes.twin.height).toBeGreaterThan(300);
  await expect.poll(() => canvasFits(page)).toBe(true);
  await page.waitForTimeout(2500); // meshes loaded, replay under way
  await noSideScroll(page);
  await shot(page, '02-python-after-run');

  // Evaluation, console, history.
  await expect(page.getByTestId('run-summary')).toBeVisible();
  await expect(page.getByTestId('sim-result')).toContainText('MuJoCo simulation finished');
  await page.getByRole('tab', { name: 'Console' }).click();
  await expect(page.getByTestId('console')).toContainText('done');
  await page.getByRole('tab', { name: 'Run History' }).click();
  await expect(page.getByRole('region', { name: 'My runs' }).getByRole('button').first()).toContainText('COMPLETED');

  // Resize editor | twin: both follow, canvas included, no second WebGL canvas.
  const divider = page.getByRole('separator', { name: 'Resize editor and Digital Twin' });
  const before = await side();
  await divider.focus(); await page.keyboard.press('Home');
  await expect.poll(async () => (await side()).twin.width).toBeGreaterThan(before.twin.width + 80);
  await expect.poll(() => canvasFits(page)).toBe(true);
  const grip = (await divider.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 60); await page.mouse.down(); await page.mouse.move(grip.x + 220, grip.y + 60, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await side()).editor.width).toBeGreaterThan(grip.x - before.editor.x + 80);
  await expect.poll(() => canvasFits(page)).toBe(true);
  await noSideScroll(page);
  const drawerHeight = async () => (await page.getByTestId('results-drawer').boundingBox())!.height;
  const low = await drawerHeight();
  await page.getByRole('separator', { name: 'Resize editor and results' }).focus(); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  await expect.poll(drawerHeight).toBeGreaterThan(low + 20);
  await expect.poll(() => canvasFits(page)).toBe(true);

  // Replay and fullscreen on the same canvas; Escape returns.
  await twin.getByRole('button', { name: 'Replay' }).click();
  await expect(twin.getByRole('button', { name: 'Pause' })).toBeVisible();
  const canvas = await twin.locator('canvas').elementHandle();
  await twin.getByRole('button', { name: 'Fullscreen' }).click();
  await expect(twin).toHaveAttribute('data-fullscreen', 'true');
  const full = (await twin.boundingBox())!;
  expect(full.width).toBeGreaterThanOrEqual(1430); expect(full.height).toBeGreaterThanOrEqual(890);
  await expect.poll(() => canvasFits(page)).toBe(true);
  await expect(twin.getByRole('button', { name: 'Reset camera' })).toBeVisible();
  await expect(twin.getByTestId('playback-time')).toBeVisible();
  await page.waitForTimeout(800);
  await shot(page, '03-digital-twin-fullscreen');
  await page.keyboard.press('Escape');
  await expect(twin).toHaveAttribute('data-fullscreen', 'false');
  expect(await twin.locator('canvas').evaluate((c, original) => c === original, canvas)).toBe(true);
  await expect(page.locator('canvas')).toHaveCount(1);

  // Editing marks the replay stale; running again clears it. Undo history survived all the layout changes.
  await setCode(page, 'robot.home()\nrobot.move_joint("shoulder_pan", -30, 2)\n');
  await expect(page.getByTestId('stale-badge')).toBeVisible();
  await expect(page.getByTestId('replay-note')).toContainText('as it was when you ran it');
  await shot(page, '02b-python-stale');
  await run(page);
  await completed(page);
  await expect(page.getByTestId('stale-badge')).toHaveCount(0);

  // A refused program: the error is shown, the old replay stays and says it is old.
  await setCode(page, 'robot.move_joint("elbow_flex", 500)\n');
  await run(page);
  await expect(page.getByTestId('run-phase')).toContainText(/Failed/i, { timeout: 90_000 });
  await expect(page.getByTestId('console')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: /outside/ }).first()).toBeVisible();
  await expect(page.getByTestId('replay-note')).toContainText('earlier run');
  await shot(page, '02c-python-failed-run');

  // Editing after a failure: the old ERROR is a previous result, not the state of the new code; history keeps it.
  await setCode(page, 'robot.home()\n');
  await expect(page.getByTestId('sim-status')).toHaveText('Previous result — Code modified');
  await expect(page.getByTestId('previous-note')).toContainText('Previous result — Code modified');
  await expect(page.getByTestId('status-bar')).not.toContainText('ERROR');
  await shot(page, '02d-python-previous-result');
  await page.getByRole('tab', { name: 'Run History' }).click();
  await expect(page.getByRole('region', { name: 'My runs' }).getByRole('button').first()).toContainText('FAILED');

  // Running never submitted. A completed run that misses the assignment's criteria cannot be handed in, and the page says why.
  const submit = page.getByRole('button', { name: 'Submit to assignment' });
  await setCode(page, 'robot.home()\nrobot.move_joint("shoulder_pan", 30, 2)\n');
  await run(page);
  await completed(page);
  await expect(page.getByTestId('submitted-note')).toHaveCount(0);
  await expect(submit).toBeDisabled();
  await expect(page.locator('#submit-blocked-reason')).toContainText('did not meet the assignment criteria');
  // Python 1 asks for shoulder_pan 30, elbow_flex -40 and a wait: that run can be handed in.
  await setCode(page, 'robot.home()\nrobot.move_joint("shoulder_pan", 30, 2)\nrobot.move_joint("elbow_flex", -40, 3)\nrobot.wait(1)\n');
  await run(page);
  await completed(page);
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByTestId('submitted-note')).toBeVisible({ timeout: 30_000 });

  // Tablet and phone: one panel at a time, nothing lost, no sideways scroll.
  const code = await editorText(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await noSideScroll(page);
  await expect.poll(() => canvasFits(page)).toBe(true);
  expect(await editorText(page)).toBe(code);
  await page.waitForTimeout(600);
  await shot(page, '06-python-1920');
  for (const [width, height] of [[768, 1024], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.getByRole('tab', { name: 'Code' }).click();
    await expect(editor).toBeVisible(); await expect(twin).toBeHidden();
    expect((await editor.boundingBox())!.height).toBeGreaterThan(250);
    await expect(page.getByRole('button', { name: 'Format Code' })).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Run & Evaluate' })).toBeInViewport();
    expect(await editorText(page)).toBe(code);
    await noSideScroll(page);
    await shot(page, `06-python-${width}-code`);
    await page.getByRole('tab', { name: 'Simulation' }).click();
    await expect(twin).toBeVisible(); await expect(editor).toBeHidden();
    expect((await twin.boundingBox())!.height).toBeGreaterThanOrEqual(340);
    await expect.poll(() => canvasFits(page)).toBe(true);
    await noSideScroll(page);
    await page.waitForTimeout(600);
    await shot(page, `06-python-${width}-simulation`);
    await page.getByRole('tab', { name: 'Results' }).click();
    await page.getByRole('tab', { name: 'Console' }).click();
    await expect(page.getByTestId('console')).toBeVisible();
    await noSideScroll(page);
    await shot(page, `06-python-${width}-results`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(await editorText(page)).toBe(code);
  await expect(page.locator('canvas')).toHaveCount(1);
  expect(errors).toEqual([]);
});

/** Scrollbars a flyout currently draws on screen. The trash can's never-opened one sits under the toolbox and is excluded by hit testing. */
const flyoutScrollbars = (page: Page) => page.locator('.blocklyFlyoutScrollbar').evaluateAll((bars) => bars.filter((bar) => {
  const box = bar.getBoundingClientRect();
  if (!box.width || !box.height) return false;
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return Boolean(hit && bar.contains(hit));
}).length);

test('Blockly: a closed flyout leaves nothing behind; drag, scroll, pan, zoom, code generation and simulation still work', async ({ page }) => {
  test.setTimeout(600_000); // software WebGL in headless Chrome makes each click slow
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  const f = await loadFixture();
  await signIn(page, f, 'student1');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/blockly-lab');
  const category = (name: string) => page.locator('.blocklyToolboxCategory', { hasText: name });
  await expect(category('Movement')).toBeVisible({ timeout: 40_000 });
  const flyout = page.locator('.blocklyToolboxFlyout');
  const open = async (name: string) => { await category(name).click(); await expect(flyout).toBeVisible(); await expect.poll(() => flyoutScrollbars(page)).toBeLessThanOrEqual(1); };
  const close = async (name: string) => { await category(name).click(); await expect(flyout).toBeHidden(); await expect.poll(() => flyoutScrollbars(page)).toBe(0); };

  await expect(page.getByRole('link', { name: 'Course Catalog' })).toHaveCount(0); // focus mode
  expect((await page.locator('.vista-blockly').boundingBox())!.width).toBeGreaterThan(850);
  expect((await page.locator('.vista-blockly').boundingBox())!.height).toBeGreaterThan(520);
  await shot(page, '11-blockly-focus-1440');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await noSideScroll(page);
  await page.waitForTimeout(400);
  await shot(page, '11-blockly-focus-1920');
  await page.setViewportSize({ width: 1440, height: 900 });
  // The Lab's categories fit their flyout, so Blockly shows no scrollbar there at all: open or closed.
  expect(await flyoutScrollbars(page)).toBe(0);
  await open('Movement');
  await shot(page, '07-blockly-flyout-open');
  await close('Movement');
  await shot(page, '08-blockly-flyout-closed');
  for (const name of ['Gripper', 'Control']) { await open(name); await close(name); }
  const nodes = () => page.locator('.vista-blockly *').count();
  const after = await nodes();
  for (let i = 0; i < 10; i += 1) for (const name of ['Movement', 'Gripper', 'Control']) { await open(name); await close(name); }
  expect(await nodes()).toBeLessThanOrEqual(after + 5); // reopening reuses the flyout, it does not pile up elements
  expect(await page.locator('.blocklyFlyoutScrollbar').count()).toBe(2); // one for the toolbox flyout, one for the trash can
  await shot(page, '09-blockly-after-30-cycles');

  // Closing by clicking the canvas also clears it.
  await open('Movement');
  await page.mouse.click(880, 700);
  await expect(flyout).toBeHidden();
  expect(await flyoutScrollbars(page)).toBe(0);

  // Drag a block from the flyout under "when program starts"; the generated Python follows.
  await open('Movement');
  const block = (await flyout.locator('.blocklyDraggable').first().boundingBox())!;
  const start = (await page.locator('.blocklyWorkspace .blocklyDraggable', { hasText: 'when program starts' }).first().boundingBox())!;
  await page.mouse.move(block.x + 12, block.y + 12); await page.mouse.down();
  await page.mouse.move(start.x + 12, start.y + start.height + 4, { steps: 20 }); await page.mouse.up();
  await expect(page.getByTestId('generated-python-editor')).toContainText('robot.home()');
  await expect(flyout).toBeHidden();
  expect(await flyoutScrollbars(page)).toBe(0);

  // Zoom, reset, pan and a window resize.
  const canvasTransform = () => page.locator('svg.blocklySvg > g.blocklyWorkspace > g.blocklyBlockCanvas').first().getAttribute('transform');
  const initial = await canvasTransform();
  await page.locator('.blocklyZoomIn').first().click({ force: true });
  await expect.poll(canvasTransform).not.toBe(initial);
  await page.locator('.blocklyZoomReset').first().click({ force: true });
  const zoomed = await canvasTransform();
  await page.mouse.move(800, 500); await page.mouse.down(); await page.mouse.move(700, 430, { steps: 8 }); await page.mouse.up();
  await expect.poll(canvasTransform).not.toBe(zoomed);
  await page.setViewportSize({ width: 1280, height: 640 });
  await open('Gripper'); await close('Gripper');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Leave and come back.
  await page.getByRole('button', { name: 'Open navigation' }).click();
  // On a lab route the Coding Studio group is already open by itself; a click would close it.
  const studio = page.getByRole('dialog', { name: 'Navigation' }).getByRole('button', { name: 'Coding Studio' });
  if ((await studio.getAttribute('aria-expanded')) !== 'true') await studio.click();
  await page.getByRole('dialog', { name: 'Navigation' }).getByRole('link', { name: 'Python Lab' }).click();
  await expect(page.getByRole('button', { name: 'Format Code' })).toBeVisible();
  await page.goto('/blockly-lab');
  await expect(category('Movement')).toBeVisible({ timeout: 40_000 });
  await expect(page.locator('.blocklyToolbox')).toHaveCount(1);
  await open('Movement'); await close('Movement');

  // The block program still simulates.
  await expect(page.getByTestId('generated-python-editor')).toContainText('robot.home()');
  await run(page);
  await expect(page.getByTestId('run-phase')).toHaveText('Completed', { timeout: 90_000 });
  await expect(page.getByTestId('playback-time')).toBeVisible();
  await expect(page.getByTestId('results-drawer')).toHaveAttribute('data-open', 'true');
  await page.waitForTimeout(2500);
  await noSideScroll(page);
  await shot(page, '12-blockly-after-run');
  const sizes = async () => (await page.locator('.vista-blockly').boundingBox())!;
  const wideBlocks = (await sizes()).width;
  await page.getByRole('separator', { name: 'Resize blocks and side panel' }).focus(); await page.keyboard.press('Home');
  await expect.poll(async () => (await sizes()).width).toBeLessThan(wideBlocks - 100);
  await page.getByRole('button', { name: 'Hide side panel' }).click();
  await expect.poll(async () => (await sizes()).width).toBeGreaterThan(wideBlocks + 200);
  await page.getByRole('button', { name: 'Show side panel' }).click();
  for (const [width, height] of [[768, 1024], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    for (const tab of ['Blocks', 'Python', 'Simulation', 'Results']) {
      await page.getByRole('tablist', { name: 'Lab view' }).getByRole('tab', { name: tab }).click();
      await noSideScroll(page);
      await page.waitForTimeout(500);
      await shot(page, `13-blockly-${width}-${tab.toLowerCase()}`);
    }
    await page.getByRole('tablist', { name: 'Lab view' }).getByRole('tab', { name: 'Blocks' }).click();
    await open('Movement'); await close('Movement');
  }
  expect(errors).toEqual([]);
});

test('Blockly: a flyout that really scrolls shows one scrollbar, which scrolls it and leaves with it', async ({ page }) => {
  test.setTimeout(180_000);
  const f = await loadFixture();
  await signIn(page, f, 'student1');
  await page.setViewportSize({ width: 1280, height: 430 }); // short enough for the Studio's "Control" blocks to overflow
  await page.goto('/studio');
  const category = page.locator('.blocklyToolboxCategory', { hasText: 'Control' });
  await expect(category).toBeVisible({ timeout: 40_000 });
  const flyout = page.locator('.blocklyToolboxFlyout');
  const handleTop = () => page.locator('.blocklyFlyoutScrollbar .blocklyScrollbarHandle').first().evaluate((h) => h.getBoundingClientRect().top);
  for (let i = 0; i < 10; i += 1) {
    await category.click(); await expect(flyout).toBeVisible();
    await expect.poll(() => flyoutScrollbars(page)).toBe(1);
    if (i === 0) {
      await shot(page, '07b-blockly-flyout-with-scrollbar');
      const box = (await flyout.boundingBox())!; const top = await handleTop();
      await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2); await page.mouse.wheel(0, 200);
      await expect.poll(handleTop).toBeGreaterThan(top);
    }
    await category.click(); await expect(flyout).toBeHidden();
    await expect.poll(() => flyoutScrollbars(page)).toBe(0);
  }
  await shot(page, '09b-blockly-scrollbar-gone-after-10-cycles');
});

test('Blockly: the generated Python is read-only, with no copy or continue actions', async ({ page }) => {
  test.setTimeout(240_000);
  const f = await loadFixture();
  await signIn(page, f, 'student');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.setItem('vista.blocklyLab.workspace.v1', JSON.stringify({ blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 40, y: 40, next: { block: { type: 'so101_home', next: { block: { type: 'so101_gripper_open', disabledReasons: ['MANUALLY_DISABLED'], next: { block: { type: 'so101_wait', fields: { SECONDS: 1 } } } } } } } }] } }));
  });
  await page.goto('/blockly-lab');
  const generated = page.getByTestId('generated-python-editor');
  await expect(generated).toContainText('robot.wait(1)', { timeout: 30_000 });
  await expect(generated).not.toContainText('open_gripper');
  await expect(generated.locator('.cm-content')).toHaveAttribute('aria-readonly', 'true');
  await expect(page.getByRole('button', { name: 'Copy Python' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Continue in Python' })).toHaveCount(0);
  await shot(page, '10-blockly-generated-python-read-only');
});

test('Angle criterion on the real MuJoCo Edge: 30 degrees fails a 20 degree assignment and cannot be submitted; 20 degrees then Home passes', async ({ page }) => {
  test.setTimeout(300_000);
  const f = await loadFixture();
  const classroomId = String(f.classroomId);
  await page.goto('/');
  const student = await signIn(page, f, 'student');
  const list = (await call(page, student, 'GET', '/me/python-assignments')).body as Array<{ classroomAssignmentId: string; title: string }>;
  const known = list.find((a) => a.title.startsWith('Python 1'))!.classroomAssignmentId;
  const teacher = await signIn(page, f, 'instructor');
  const lessonId = (await call(page, teacher, 'GET', `/classroom-assignments/${known}`)).body.lesson_id as string;
  const created = await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments`, { lessonId, title: `Turn 20 degrees ${Date.now().toString(36)}`, instructions: 'Turn shoulder_pan to 20 degrees, then return Home.', language: 'python', simulationCriteria: { version: 1, reachedPose: { shoulder_pan: { target: 20, tolerance: 3 } }, endsAtHome: true } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  expect((await call(page, teacher, 'PUT', `/classrooms/${classroomId}/assignments/${created.body.assignment_id}/rubric`, { criteria: [{ title: 'Angle', description: 'Reaches 20 degrees', maxPoints: 10 }] })).status).toBeLessThan(300);
  expect((await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments/${created.body.assignment_id}/publish`)).status).toBeLessThan(300);

  await page.evaluate(() => localStorage.clear());
  await signIn(page, f, 'student');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/python-lab?assignment=${created.body.id}`);
  await expect(page.locator('[data-testid="python-editor"] .cm-content')).toContainText('robot.', { timeout: 30_000 });
  const card = page.getByTestId('evaluation-card');

  await setCode(page, "robot.move_joint('shoulder_pan', 30, 2)\nrobot.home()\n");
  await run(page); await completed(page);
  await expect(card).toHaveAttribute('data-verdict', 'FAIL', { timeout: 30_000 });
  await expect(card).toContainText('Failed: shoulder_pan was moved to 30° at the closest, but the target is 20° ± 3°.');
  await expect(page.getByTestId('submit-panel').getByRole('button', { name: 'Submit to assignment' })).toBeDisabled();
  await shot(page, '11a-angle-30-fails');

  await setCode(page, "robot.move_joint('shoulder_pan', 20, 2)\nrobot.home()\n");
  await run(page); await completed(page);
  await expect(card).toHaveAttribute('data-verdict', 'PASS', { timeout: 30_000 });
  await expect(card).toContainText('Passed: shoulder_pan was moved to 20° (target 20° ± 3°).');
  await expect(page.getByTestId('submit-panel').getByRole('button', { name: 'Submit to assignment' })).toBeEnabled();
  await shot(page, '11b-angle-20-passes');
});
