import { expect, test, type Page } from '@playwright/test';

const shots = process.env.VISTA_IDE_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const editor = (page: Page) => page.locator('[data-testid="python-editor"] .cm-content');
const code = (page: Page) => page.evaluate(() => (window as unknown as { __code: string }).__code);
const popup = (page: Page) => page.locator('.cm-tooltip-autocomplete');
const labels = (page: Page) => page.locator('.cm-tooltip-autocomplete li .cm-completionLabel').allTextContents();

test.beforeEach(async ({ page }) => { await page.goto('/ide-harness.html'); await expect(editor(page)).toBeVisible(); await editor(page).click(); });

test('robot. lists exactly the runtime commands, with icons, signature and the Lab Runtime badge', async ({ page }) => {
  await page.keyboard.type('robot.');
  await expect(popup(page)).toBeVisible();
  expect((await labels(page)).sort()).toEqual(['close_gripper', 'home', 'move_joint', 'open_gripper', 'wait']);
  await expect(page.locator('.cm-tooltip-autocomplete .cm-completionIcon').first()).toBeVisible();
  await expect(page.locator('.cm-completionInfo')).toContainText('Available in Lab Runtime');
  await shot(page, '01-robot-members');
  await page.keyboard.type('mo');
  await expect.poll(() => labels(page)).toEqual(['move_joint']);
  await page.keyboard.press('Enter');
  expect(await code(page)).toBe('robot.move_joint()');
});

test('signature help follows the argument and joint names are offered', async ({ page }) => {
  await page.keyboard.type('robot.move_joint(');
  await expect(page.getByTestId('python-signature-help')).toContainText('move_joint(joint, degrees, duration_s=2.0)');
  await expect(page.locator('.cm-vista-signature-active')).toHaveText('joint');
  await page.keyboard.type('"');
  await expect(popup(page)).toBeVisible();
  expect(await labels(page)).toEqual(expect.arrayContaining(['shoulder_pan', 'elbow_flex']));
  await shot(page, '02-joint-names-signature');
  await page.keyboard.press('Escape');
  await page.keyboard.type('elbow_flex", ');
  await expect(page.locator('.cm-vista-signature-active')).toHaveText('degrees');
  await expect(page.getByTestId('python-signature-help')).toContainText('degrees (int or float)');
  await shot(page, '03-signature-active-degrees');
});

test('import, math. members, print, snippets', async ({ page }) => {
  await page.keyboard.type('imp');
  await expect.poll(() => labels(page)).toContain('import');
  await page.keyboard.press('Escape'); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  await page.keyboard.type('import ma');
  await expect.poll(() => labels(page)).toContain('math');
  await shot(page, '04-import-completion');
  await page.keyboard.press('Escape'); await page.keyboard.press('End');
  await page.keyboard.type('th\nmath.sq');
  await expect.poll(() => labels(page)).toContain('sqrt');
  await expect(page.locator('.cm-completionInfo')).toContainText('Available in Lab Runtime');
  await shot(page, '05-math-members');
  await page.waitForTimeout(300);                                    // a person needs longer than CodeMirror's 75 ms accept guard
  await page.keyboard.press('Tab');
  await expect.poll(() => code(page)).toContain('math.sqrt');
  await page.keyboard.press('Escape'); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  await page.keyboard.type('pri');
  await expect.poll(() => labels(page)).toContain('print');
  await page.keyboard.press('Escape');
});

test('user-defined function, class members and variable members', async ({ page }) => {
  await page.keyboard.insertText('def lift_arm(angle, speed=2):\n    return angle\n\nclass Arm:\n    def __init__(self):\n        self.angle = 0\n    def lift(self, by):\n        pass\n\nitems = []\na = Arm()\n');
  await page.keyboard.type('lif');
  await expect.poll(() => labels(page)).toContain('lift_arm');
  await page.keyboard.press('Escape');
  await page.keyboard.type('t_arm(');
  await expect(page.getByTestId('python-signature-help')).toContainText('lift_arm(angle, speed=2)');
  await shot(page, '06-user-function-signature');
  await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  await page.keyboard.insertText('class Arm:\n    def __init__(self):\n        self.angle = 0\n    def lift(self, by):\n        pass\n\na = Arm()\nitems = []\n');
  await page.keyboard.type('a.');
  await expect.poll(() => labels(page)).toEqual(['angle', 'lift']);
  await shot(page, '07-class-members');
  await page.keyboard.press('Escape');
  await page.keyboard.type('\nitems.ap');
  await expect.poll(() => labels(page)).toContain('append');
  await page.keyboard.press('Escape');
});

test('LeRobot is reference only, never presented as runnable', async ({ page }) => {
  await page.keyboard.type('from lerobot.');
  await expect.poll(() => labels(page)).toContain('robots');
  await expect(popup(page)).toContainText('reference only');
  await shot(page, '08-lerobot-reference-only');
  await page.keyboard.press('Escape');
  await page.keyboard.type('robots.so_follower import SO101Follower');
  await page.keyboard.press('Escape');
  await expect(page.locator('.cm-lintRange-warning').first()).toBeVisible({ timeout: 5000 });
  await page.locator('.cm-lintRange-warning').first().hover();
  await expect(page.locator('.cm-tooltip-lint')).toContainText('Reference only');
  await shot(page, '09-lerobot-warning');
});

test('hover documentation', async ({ page }) => {
  await page.keyboard.insertText('robot.move_joint("elbow_flex", 20, 2)\nprint(1)');
  await page.keyboard.press('Escape');
  await page.locator('.cm-line', { hasText: 'robot.move_joint' }).getByText('move_joint').hover();
  await expect(page.getByTestId('python-hover')).toContainText('Move one joint to a target angle');
  await shot(page, '10-hover-move-joint');
});

test('diagnostics: syntax error, unsupported robot method, wrong joint, undefined name', async ({ page }) => {
  await page.keyboard.insertText('robot.jump()\nrobot.move_joint("elbow", 10, 1)\nprint(speeed)\nprint(1');
  await page.keyboard.press('Escape');
  await expect(page.locator('.cm-lintRange-error').first()).toBeVisible({ timeout: 5000 });
  await expect(page.locator('.cm-lintRange-warning').first()).toBeVisible();
  expect(await page.locator('.cm-lintRange-error').count()).toBeGreaterThanOrEqual(3);
  await page.keyboard.press('Control+Home');
  await page.locator('.cm-lintRange-error').first().hover();
  await expect(page.locator('.cm-tooltip-lint')).toContainText('Unsupported API');
  await shot(page, '11-diagnostics');
});

test('keyboard: Ctrl+Space, arrows, Tab accepts, Escape closes, Enter makes a new line, auto-indent, brackets, comment, undo, search', async ({ page }) => {
  await page.keyboard.press('Control+Space');
  await expect(popup(page)).toBeVisible();
  await page.keyboard.press('Escape'); await expect(popup(page)).toBeHidden();
  await page.keyboard.type('robot.');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Escape'); await expect(popup(page)).toBeHidden();
  expect(await code(page)).toBe('robot.');
  await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  await page.keyboard.type('x = 1\nif x:\n');                       // Enter after `:` indents
  await page.keyboard.type('y = [1, (2');                            // closes brackets
  expect(await code(page)).toBe('x = 1\nif x:\n    y = [1, (2)]');
  await page.keyboard.press('ControlOrMeta+/');                      // comment toggle
  expect(await code(page)).toContain('# y = [1, (2)]');
  await page.keyboard.press('ControlOrMeta+Z');                      // undo
  expect(await code(page)).not.toContain('# y');
  await page.keyboard.press('ControlOrMeta+F');
  await expect(page.locator('.cm-search')).toBeVisible();
  await shot(page, '12-search');
  await page.keyboard.press('Escape');
  await expect(page.locator('.cm-activeLine')).toBeVisible();
  await expect(page.locator('.cm-lineNumbers')).toBeVisible();
});

test('typing fast stays responsive and loses nothing', async ({ page }) => {
  const program = 'import math\nfor i in range(3):\n    robot.move_joint("elbow_flex", 10 * i, 2)\n    robot.wait(0.5)\nprint(math.pi)\n';
  const started = Date.now();
  await page.keyboard.type(program, { delay: 5 });
  await page.keyboard.press('Escape');
  expect(Date.now() - started).toBeLessThan(15_000);
  expect((await code(page)).replace(/\s+/g, '')).toContain('robot.move_joint("elbow_flex",10*i,2)'.replace(/\s+/g, ''));
});
