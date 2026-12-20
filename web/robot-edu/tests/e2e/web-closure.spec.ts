import { expect, test, type Locator, type Page } from '@playwright/test';
import { call, loadFixture, signIn, type Fixture } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * WEB ACCEPTANCE CLOSURE (REAL): real Chrome (mouse drag-and-drop, no localStorage seeding) -> real Vite web -> real Education API (real guard + local JWKS) ->
 * disposable PostgreSQL 17 -> a real Edge Agent running the REAL MuJoCo engine (bubblewrap sandbox). Instructor Approval is clicked in the UI; the execution is only
 * APPROVED for the fake follower (physical=false): nothing claims it, no Desktop, no robot.
 */
const SHOTS = process.env.VISTA_QA_SHOTS ?? '';
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

interface Mine { classroomAssignmentId: string; title: string; language: string }
const MAIN = 'g.blocklyWorkspace[aria-label="Blocks workspace."]';
const verdict = (page: Page) => page.getByTestId('evaluation-card');

async function myAssignments(page: Page, fixture: Fixture) {
  const token = await signIn(page, fixture, 'student');
  const list = (await call(page, token, 'GET', '/me/python-assignments')).body as Mine[];
  return { token, blockly: list.find((a) => a.title.startsWith('Blockly 1'))!, py1: list.find((a) => a.title.startsWith('Python 1'))! };
}

/** The workspace's blocks in DOM order; the chain is nested, so the LAST block of the stack is the one with the greatest top edge. */
async function lastBlock(page: Page): Promise<{ box: { x: number; y: number; width: number; height: number }; handle: Locator }> {
  const blocks = page.locator(MAIN + ' > .blocklyBlockCanvas g.blocklyDraggable');
  const n = await blocks.count(); let best = -1; let bestY = -1;
  for (let i = 0; i < n; i += 1) { const b = await blocks.nth(i).boundingBox(); if (b && b.y > bestY) { bestY = b.y; best = i; } }
  const handle = blocks.nth(best); const box = (await handle.boundingBox())!;
  return { box, handle };
}

/** Real mouse drag of a block from the toolbox flyout onto the bottom connection of the current last block. */
async function dragIntoChain(page: Page, category: string, blockText: string) {
  await page.locator('.blocklyToolboxCategory', { hasText: category }).first().click();
  const source = page.locator('.blocklyFlyout g.blocklyDraggable', { hasText: blockText }).first();
  await expect(source).toBeVisible();
  const from = (await source.boundingBox())!; const { box: last } = await lastBlock(page);
  const gripX = from.x + 12; const gripY = from.y + 12;
  await page.mouse.move(gripX, gripY); await page.mouse.down();
  await page.mouse.move(gripX + 40, gripY + 10, { steps: 6 });
  await page.mouse.move(last.x + 14, last.y + last.height + 14, { steps: 18 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

async function setField(page: Page, index: number, value: string, kind: 'number' | 'dropdown') {
  const { handle } = await lastBlock(page);
  const field = handle.locator('g.blocklyEditableField').nth(index);
  await field.click();
  if (kind === 'dropdown') { await page.locator('.blocklyDropdownMenu .blocklyMenuItem', { hasText: value }).first().click(); }
  else { await page.locator('input.blocklyHtmlInput').fill(value); await page.keyboard.press('Enter'); }
  await page.waitForTimeout(150);
}

test.describe.configure({ mode: 'serial' });
test.setTimeout(300_000);

test('Student Blockly by REAL drag-and-drop: toolbox -> workspace, connect, edit parameters, generated Python updates, Run & Evaluate on MuJoCo, Submit', async ({ page }) => {
  const fixture = await loadFixture();
  const a = await myAssignments(page, fixture);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/blockly-lab?assignment=${a.blockly.classroomAssignmentId}`);
  const python = page.getByTestId('generated-python').or(page.getByTestId('generated-python-panel')).first();
  await expect(page.locator(MAIN)).toBeVisible({ timeout: 30_000 });
  await expect(python).toContainText('robot.move_joint("shoulder_pan", 30, 2)');          // the starter: first two steps only
  await expect(python).not.toContainText('wrist_flex');
  const before = await page.locator(MAIN + ' > .blocklyBlockCanvas g.blocklyDraggable').count();
  await shot(page, 'closure-blockly-before-drag');

  // 3. "move joint" from Movement, connected under the last block, then its three parameters
  await dragIntoChain(page, 'Movement', 'move');
  expect(await page.locator(MAIN + ' > .blocklyBlockCanvas g.blocklyDraggable').count()).toBeGreaterThan(before);   // a block really landed in the workspace
  await expect(python).toContainText('robot.move_joint', { timeout: 10_000 });
  await setField(page, 0, 'wrist flex', 'dropdown');
  await setField(page, 1, '-20', 'number');
  await setField(page, 2, '2', 'number');
  await expect(python).toContainText('robot.move_joint("wrist_flex", -20, 2)');           // 5. generated Python follows the edited parameters
  // 4. two more blocks, from other toolbox categories, each connected under the previous one
  await dragIntoChain(page, 'Timing', 'wait');
  await setField(page, 0, '1', 'number');
  await dragIntoChain(page, 'Movement', 'go to home');
  await expect(python).toContainText('robot.wait(1)');
  const text = await python.innerText();
  expect(text.indexOf('wrist_flex')).toBeLessThan(text.indexOf('robot.wait(1)'));         // connected in the order they were dropped
  expect(text.trim().split('\n').filter((l) => l.startsWith('robot.')).slice(-3)).toEqual(['robot.move_joint("wrist_flex", -20, 2)', 'robot.wait(1)', 'robot.home()']);
  await shot(page, 'closure-blockly-after-drag');

  // 7. one click -> real simulation -> PASS from MuJoCo
  await page.getByRole('button', { name: /Run & Evaluate/ }).click();
  await expect(verdict(page)).toHaveAttribute('data-verdict', 'PASS', { timeout: 120_000 });
  await expect(page.getByTestId('simulation-playback')).toBeVisible();
  const jobs = (await call(page, a.token, 'GET', '/me/python-jobs')).body as Array<{ id: string }>;
  const job = (await call(page, a.token, 'GET', `/me/python-jobs/${jobs[0]!.id}`)).body as { result: { simulation: { engine: string; engineVersion: string }; evaluation: { verdict: string } }; source: string };
  expect(job.result.simulation.engine).toBe('mujoco'); expect(job.result.simulation.engineVersion).toMatch(/^3\./); expect(job.result.evaluation.verdict).toBe('PASS');
  expect(job.source).toContain('robot.move_joint("wrist_flex", -20, 2)');
  await shot(page, 'closure-blockly-pass');
  // 6. submit
  await page.getByRole('button', { name: /Submit to assignment/ }).click();
  await expect(page.getByTestId('submitted-note')).toBeVisible({ timeout: 30_000 });
  const row = psql(`select s.status||'|'||(s.submitted_workspace->>'language')||'|'||(s.submitted_workspace ? 'blocklyWorkspace') from public.learning_submissions s where s.submitted_workspace->>'jobId'='${jobs[0]!.id}'`);
  expect(row).toBe('submitted|blockly|true');
  expect(() => psql(`update public.learning_submissions set submitted_workspace='{}'::jsonb where submitted_workspace->>'jobId'='${jobs[0]!.id}'`)).toThrow(/immutable/);
});

test('A second submission to review: Python Lab run on MuJoCo and Submit', async ({ page }) => {
  const fixture = await loadFixture();
  const a = await myAssignments(page, fixture);
  await page.goto(`/python-lab?assignment=${a.py1.classroomAssignmentId}`);
  await page.locator('.cm-content').click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  await page.keyboard.insertText('robot.home()\nrobot.move_joint("shoulder_pan", 30, 2)\nrobot.move_joint("elbow_flex", -40, 3)\nrobot.wait(1)\n');
  await page.getByRole('button', { name: /Run & Evaluate/ }).click();
  await expect(verdict(page)).toHaveAttribute('data-verdict', 'PASS', { timeout: 120_000 });
  await page.getByRole('button', { name: /Submit to assignment/ }).click();
  await expect(page.getByTestId('submitted-note')).toBeVisible({ timeout: 30_000 });
});

test('Instructor Approval in the UI: eligible submission -> Approve (fake follower) -> APPROVED; no double approval; ineligible refused; Student has no Approve', async ({ page }) => {
  const fixture = await loadFixture();
  const CL = String(fixture.classroomId); const robot = String(fixture.allocatedRobotId);
  const sid = (lang: string) => psql(`select s.id from public.learning_submissions s join public.learning_assignment_attempts a on a.id=s.attempt_id join public.learning_classroom_assignments ca on ca.id=a.classroom_assignment_id where ca.classroom_id='${CL}' and s.submitted_workspace->>'language'='${lang}' order by s.created_at desc limit 1`);
  const bl = sid('blockly'); const py = sid('python');
  const sadmin = await signIn(page, fixture, 'schoolAdmin');
  expect([201, 409]).toContain((await call(page, sadmin, 'POST', `/education-admin/classrooms/${CL}/robot-allocations`, { robotId: robot })).status);   // setup: robot allocated to the classroom
  const itoken = await signIn(page, fixture, 'instructor');
  await page.setViewportSize({ width: 1440, height: 900 });

  // 3. without a Lab Session the panel tells the Instructor to start one; nothing can be approved
  await page.goto(`/teacher/classes/${CL}/submissions/${bl}`);
  await expect(page.getByTestId('approval-eligibility')).toHaveAttribute('data-eligible', 'true', { timeout: 30_000 });
  await expect(page.locator('main, body').first().locator('select, input[type="checkbox"]')).toHaveCount(0);   // UI5: nothing but the compact card on the page
  await page.getByRole('button', { name: 'View Requirements' }).click();
  await expect(page.getByRole('dialog')).toContainText('Start a Lab Session for this classroom first.');
  await expect(page.getByRole('button', { name: /Approve for/ })).toHaveCount(0);
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0);
  const ls = await call(page, itoken, 'POST', `/classrooms/${CL}/lab-sessions`, { robotId: robot, durationMinutes: 30 });   // setup through the API (the Lab Session UI is covered by lab-session-management.spec)
  expect([200, 201]).toContain(ls.status);

  // 1-2. the review shows the frozen source and the MuJoCo evaluation; 4. click Approve
  await page.route('**/robot-execution-capabilities', (r) => r.fulfill({ json: { physicalEnabled: true } }));   // UI-only evidence for the Real Robot confirmation: the approve request is never sent
  await page.reload();
  await expect(page.getByTestId('approval-eligibility')).toHaveAttribute('data-eligible', 'true', { timeout: 30_000 });
  await page.getByRole('button', { name: 'Review & Approve' }).click();
  await expect(page.getByRole('radio', { name: 'Simulation run' })).toBeChecked(); await expect(page.getByRole('radio', { name: 'Real SO-101 robot' })).not.toBeChecked();
  await page.getByRole('radio', { name: 'Real SO-101 robot' }).check();
  await expect(page.getByRole('button', { name: 'Approve for Real Robot' })).toBeDisabled();
  await shot(page, 'ui5-modal-real-robot');
  await page.getByRole('checkbox', { name: 'Confirm real robot' }).check();
  await expect(page.getByRole('button', { name: 'Approve for Real Robot' })).toBeEnabled();
  await page.unroute('**/robot-execution-capabilities');
  await page.reload();
  await expect(page.getByTestId('approval-eligibility')).toHaveAttribute('data-eligible', 'true', { timeout: 30_000 });
  await expect(page.locator('body')).toContainText('robot.move_joint("wrist_flex", -20, 2)');
  await shot(page, 'ui5-inline-card');
  await page.getByRole('button', { name: 'Review & Approve' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText(/mujoco/i); await expect(dlg).toContainText('Fake Follower / Simulation Run');
  await expect(dlg).toContainText(/Source SHA-256/);
  await shot(page, 'ui5-modal-eligible-1440');
  for (const [w, h] of [[1366, 768], [768, 1024], [390, 844]] as const) {
    await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);   // no horizontal overflow
    await expect(page.getByRole('button', { name: 'Approve for Simulation Run' })).toBeInViewport();            // footer reachable
    await shot(page, `ui5-modal-eligible-${w}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const approve = page.getByRole('button', { name: 'Approve for Simulation Run' });
  await expect(approve).toBeEnabled();
  const posts: string[] = []; page.on('request', (r) => { if (r.method() === 'POST' && /robot-executions$/.test(r.url())) posts.push(r.url()); });
  await approve.dblclick();                                                              // 9. a double click still approves once
  await expect(dlg.getByText(/Approved/).first()).toBeVisible({ timeout: 30_000 });   // 6. the UI updates, no reload
  await expect(approve).toHaveCount(0);                                                  // one open execution per robot: the approve button is gone
  await shot(page, 'ui5-modal-approved');
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'View Details' })).toBeVisible();
  await shot(page, 'ui5-inline-approved');
  expect(posts.length).toBe(1);
  const row = psql(`select state||'|'||physical||'|'||jsonb_array_length(plan->'steps') from public.python_robot_executions where submission_id='${bl}'`);   // 5. exactly one APPROVED execution
  expect(row).toBe('APPROVED|false|5');
  expect(psql(`select count(*) from public.python_robot_executions where submission_id='${bl}'`)).toBe('1');
  await shot(page, 'closure-approval-after');
  await page.getByRole('button', { name: 'View Details' }).click();
  await expect(page.getByRole('dialog')).toContainText('Approved'); await expect(page.getByRole('button', { name: /^Start/ })).toHaveCount(0);   // the Instructor can only follow or Stop: the Operator starts it
  await page.keyboard.press('Escape');
  const again = await call(page, itoken, 'POST', `/submissions/${bl}/robot-executions`, { robotId: robot });
  expect(again.status).toBe(409); expect(again.body.code).toBe('ALREADY_APPROVED');
  const physical = await call(page, itoken, 'POST', `/submissions/${py}/robot-executions`, { robotId: robot, physical: true });
  expect(physical.status).toBe(403); expect(physical.body.code).toBe('PHYSICAL_EXECUTION_BLOCKED');

  // 7. a submission that is not eligible (the student left the class) cannot be approved from the UI
  const stu = psql(`select learner_user_id from public.learning_submissions where id='${py}'`);
  psql(`update public.learning_classroom_members set status='removed' where classroom_id='${CL}' and user_id='${stu}'`);
  try {
    await call(page, itoken, 'POST', `/robot-executions/${psql(`select id from public.python_robot_executions where submission_id='${bl}'`)}/stop`, {});   // free the robot so only eligibility can refuse
    await page.goto(`/teacher/classes/${CL}/submissions/${py}`);
    await expect(page.getByTestId('approval-eligibility')).toHaveAttribute('data-eligible', 'false', { timeout: 30_000 });
    await page.getByRole('button', { name: 'View Requirements' }).click();
    await expect(page.getByRole('dialog')).toContainText(/no longer an active member/i);
    await expect(page.getByRole('button', { name: 'Approve for Simulation Run' })).toBeDisabled();
    await shot(page, 'ui5-modal-ineligible');
    await page.keyboard.press('Escape');
    const refused = await call(page, itoken, 'POST', `/submissions/${py}/robot-executions`, { robotId: robot });
    expect(refused.status).toBe(409); expect(refused.body.code).toBe('STUDENT_NOT_IN_CLASS');
    expect(psql(`select count(*) from public.python_robot_executions where submission_id='${py}'`)).toBe('0');
  } finally {
    psql(`update public.learning_classroom_members set status='active' where classroom_id='${CL}' and user_id='${stu}'`);
  }

  // 8. the Student never sees Approve, and the page carries no robot control or Desktop prompt
  const s = await myAssignments(page, fixture);
  for (const path of [`/my-learning/${s.blockly.classroomAssignmentId}`, `/my-learning/${s.py1.classroomAssignmentId}`, `/blockly-lab?assignment=${s.blockly.classroomAssignmentId}`, '/lab']) {
    await page.goto(path); await page.waitForLoadState('networkidle');
    await expect(page.getByRole('button', { name: /Approve|Arm|Start robot|Connect robot|Run on (the )?real robot|Execute on robot/i })).toHaveCount(0);
    await expect(page.getByText(/VISTA Desktop|vista-lab:\/\//)).toHaveCount(0);
  }
  await page.goto('/my-learning'); await expect(page.getByRole('link', { name: 'My Learning' }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Robotics Practice' })).toHaveCount(0);       // the Student menu carries no robot page
  await expect(page.getByRole('link', { name: 'Robot Control & Practice' })).toHaveCount(0);
  const mine = await call(page, s.token, 'GET', '/me/robot-executions');
  expect(mine.status).toBe(200); expect(JSON.stringify(mine.body).toLowerCase()).not.toMatch(/serial|robotid|deviceid|plan_sha/);
});

test('P2-1 on the real stack: a malformed submission id is a 400 (no 500, no database text), a valid unknown id is still 404', async ({ page }) => {
  const fixture = await loadFixture();
  const itoken = await signIn(page, fixture, 'instructor');
  const bad = await call(page, itoken, 'GET', '/submissions/not-a-uuid');
  expect(bad.status).toBe(400); expect(JSON.stringify(bad.body).toLowerCase()).not.toMatch(/prisma|postgres|select |invalid input syntax/);
  const unknown = await call(page, itoken, 'GET', '/submissions/00000000-0000-4000-8000-000000000000');
  expect(unknown.status).toBe(404);
});
