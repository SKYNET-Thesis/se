import { expect, test, type Page } from '@playwright/test';
import { call, loadFixture, signIn, type Fixture } from './helpers/academic';
import { psql } from './helpers/e2e-database';

/**
 * FINAL WEB INTEGRATION QA (REAL): real Chrome -> real Vite web -> real Education API (real SupabaseAuthGuard + local JWKS) -> disposable PostgreSQL 17 ->
 * a real Edge Agent process running the REAL MuJoCo engine inside the bubblewrap sandbox. No robot, no serial, no mock engine.
 * Preconditions (done by the QA runner): demo course seeded + delivered + published, classroom offering = demo course, student enrolled, Edge agent running with --engine mujoco.
 */
const SHOTS = process.env.VISTA_QA_SHOTS ?? '';
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };

const block = (type: string, fields?: Record<string, unknown>) => ({ type, ...(fields ? { fields } : {}) });
function workspace(...chain: Array<ReturnType<typeof block>>) {
  let next: Record<string, unknown> | undefined;
  for (const b of [...chain].reverse()) next = { ...b, ...(next ? { next: { block: next } } : {}) };
  return { blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 40, y: 40, ...(next ? { next: { block: next } } : {}) }] } };
}
const WAVE = workspace(block('so101_home'), block('so101_move_joint', { JOINT: 'shoulder_pan', ANGLE: 30, SECONDS: 2 }), block('so101_move_joint', { JOINT: 'wrist_flex', ANGLE: -20, SECONDS: 2 }), block('so101_wait', { SECONDS: 1 }), block('so101_home'));
const PY1 = 'robot.home()\nrobot.move_joint("shoulder_pan", 30, 2)\nrobot.move_joint("elbow_flex", -40, 3)\nrobot.wait(1)\n';
const PY2_WRONG = 'robot.home()\nrobot.move_joint("shoulder_pan", 10, 2)\n'; // valid program, but not the practical: criteria must say FAIL
const VIEWPORTS = [{ w: 390, h: 844 }, { w: 768, h: 1024 }, { w: 1440, h: 900 }];

interface Mine { classroomAssignmentId: string; title: string; language: string }
async function myAssignments(page: Page, fixture: Fixture) {
  const token = await signIn(page, fixture, 'student');
  const r = await call(page, token, 'GET', '/me/python-assignments');
  const list = r.body as Mine[];
  const find = (needle: string) => list.find((a) => a.title.startsWith(needle))!;
  return { token, list, blocklyWave: find('Blockly 1'), py1: find('Python 1'), py2: find('Python 2') };
}
const setCode = async (page: Page, code: string) => {
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete'); await page.keyboard.insertText(code);
};
const verdict = (page: Page) => page.getByTestId('evaluation-card');

test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

test('Student Blockly Level 1: starter loads, generated Python matches, Run & Evaluate -> real MuJoCo -> PASS, Twin plays, Submit, snapshot immutable', async ({ page }) => {
  const fixture = await loadFixture();
  const a = await myAssignments(page, fixture);
  // 1-2. the lab opens with the assignment's own starter workspace (no draft yet)
  await page.goto(`/blockly-lab?assignment=${a.blocklyWave.classroomAssignmentId}`);
  await expect(page.getByTestId('blockly-instructions')).toContainText('Wrist_flex'.toLowerCase() === '' ? '' : 'wrist_flex');   // collapsed <details> (long text), content present
  await expect(page.getByTestId('generated-python').or(page.getByTestId('generated-python-editor')).first()).toContainText('robot.home()');
  await shot(page, 'blockly-starter-1440');
  // 3. the student's finished program (the platform stores drafts in localStorage per assignment; the starter holds only the first two steps)
  await page.evaluate(([key, state]) => localStorage.setItem(key as string, JSON.stringify(state)), [`vista.blocklyLab.workspace.v1.${a.blocklyWave.classroomAssignmentId}`, WAVE]);
  await page.reload();
  const generated = page.getByTestId('generated-python').or(page.getByTestId('generated-python-panel')).first();
  await expect(generated).toContainText('robot.move_joint("wrist_flex", -20', { timeout: 15_000 });   // 4. generated Python matches the workspace
  // 5-8. one click: real simulation, then the Twin plays and the verdict is PASS from MuJoCo
  await page.getByRole('button', { name: /Run & Evaluate/ }).click();
  await expect(verdict(page)).toHaveAttribute('data-verdict', 'PASS', { timeout: 120_000 });
  await expect(page.getByTestId('simulation-playback')).toBeVisible();
  await shot(page, 'blockly-pass-1440');
  const latest = (await call(page, a.token, 'GET', '/me/python-jobs')).body[0] as { id: string };
  const job = (await call(page, a.token, 'GET', `/me/python-jobs/${latest.id}`)).body as { state: string; source: string; sourceSha256: string; result: { simulation: { engine: string; engineVersion: string; modelSha256: string; trajectory: unknown[] }; evaluation: { verdict: string; engine: string } } };
  expect(job.state).toBe('COMPLETED');
  expect(job.result.simulation.engine).toBe('mujoco');
  expect(job.result.simulation.engineVersion).toMatch(/^3\./);
  expect(job.result.simulation.trajectory.length).toBeGreaterThan(5);
  expect(job.result.evaluation).toMatchObject({ verdict: 'PASS', engine: 'mujoco' });
  const sha = psql(`select source_sha256||'|'||encode(sha256(convert_to(source_code,'UTF8')),'hex') from public.python_lab_jobs where id='${latest.id}'`).split('|');
  expect(sha[0]).toBe(sha[1]);                                   // sourceSha256 is the hash of the stored source
  // 9-10. submit: one submission, frozen with the job it came from
  await page.getByRole('button', { name: /Submit to assignment/ }).click();
  await expect(page.getByTestId('submitted-note')).toBeVisible({ timeout: 30_000 });
  const row = psql(`select s.status||'|'||(s.submitted_workspace->>'language')||'|'||(s.submitted_workspace->>'jobId')||'|'||(s.submitted_workspace ? 'blocklyWorkspace')||'|'||(j.learner_user_id=s.learner_user_id)::text from public.learning_submissions s join public.python_lab_jobs j on j.id::text=s.submitted_workspace->>'jobId' where j.id='${latest.id}'`);
  expect(row).toBe(`submitted|blockly|${latest.id}|true|true`);
  // 11. a finalized submission cannot be edited, not even by the database owner role used by the QA harness
  expect(() => psql(`update public.learning_submissions set submitted_workspace='{}'::jsonb where submitted_workspace->>'jobId'='${latest.id}'`)).toThrow(/immutable/);
  expect(() => psql(`update public.learning_submissions set submitted_program='{"steps":[]}'::jsonb where submitted_workspace->>'jobId'='${latest.id}'`)).toThrow(/immutable/);
  // 12. the student sees the run linked to its submission, and no robot control anywhere on the page
  await expect(page.getByRole('button', { name: /Arm|Start robot|Connect robot|Run on (the )?real robot|Execute on robot/i })).toHaveCount(0);
  await expect(page.getByText(/VISTA Desktop|vista-lab:\/\//)).toHaveCount(0);
});

test('Student Python Level 2: highlighting, robot.* autocomplete, starter, Run & Evaluate on real MuJoCo, console, history, Submit', async ({ page }) => {
  const fixture = await loadFixture();
  const a = await myAssignments(page, fixture);
  await page.goto(`/python-lab?assignment=${a.py1.classroomAssignmentId}`);
  await expect(page.locator('.cm-content')).toContainText('robot.home()');          // the assignment's starter
  await expect(page.locator('.cm-line span').first()).toBeVisible();                // syntax highlighting spans
  await setCode(page, 'robot.');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('move_joint', { timeout: 10_000 });   // robot.* autocomplete
  for (const api of ['home', 'move_joint', 'open_gripper', 'close_gripper', 'wait']) await expect(page.locator('.cm-tooltip-autocomplete')).toContainText(api);
  const labels = (await page.locator('.cm-tooltip-autocomplete .cm-completionLabel').allTextContents()).map((t) => t.replace(/\(.*$/, '').trim()).sort();
  expect(labels).toEqual(['close_gripper', 'home', 'move_joint', 'open_gripper', 'wait']);   // exactly the documented Robot API, nothing invented
  await page.keyboard.press('Escape');
  await setCode(page, PY1);
  await shot(page, 'python-editor-1440');
  await page.getByRole('button', { name: /Run & Evaluate/ }).click();
  await expect(verdict(page)).toHaveAttribute('data-verdict', 'PASS', { timeout: 120_000 });
  await expect(page.getByTestId('simulation-playback')).toBeVisible();
  await page.getByRole('tab', { name: 'Console' }).click(); await expect(page.getByTestId('console')).toBeVisible();
  await page.getByRole('tab', { name: 'Evaluation' }).click(); await expect(page.getByTestId('sim-result')).toBeVisible();
  await page.getByRole('tab', { name: 'Run History' }).click(); await expect(page.getByRole('tabpanel').getByRole('button').first()).toBeVisible();
  await expect(page.getByTestId('twin-panel')).toBeVisible();
  await shot(page, 'python-pass-1440');
  const jobs = (await call(page, a.token, 'GET', '/me/python-jobs')).body as Array<{ id: string; state: string }>;
  expect(jobs.length).toBeGreaterThanOrEqual(2);                                    // history keeps earlier runs (the Blockly one is the older)
  const job = (await call(page, a.token, 'GET', `/me/python-jobs/${jobs[0]!.id}`)).body as { sourceSha256: string; result: { simulation: { engine: string }; evaluation: { verdict: string; checks: Array<{ status: string }> } } };
  expect(job.result.simulation.engine).toBe('mujoco');
  expect(job.result.evaluation.verdict).toBe('PASS');
  expect(job.result.evaluation.checks.every((c) => c.status === 'pass')).toBe(true);
  await page.getByRole('button', { name: /Submit to assignment/ }).click();
  await expect(page.getByTestId('submitted-note')).toBeVisible({ timeout: 30_000 });
  const row = psql(`select s.status||'|'||(s.submitted_workspace->>'language')||'|'||(s.submitted_workspace->>'sourceSha256')||'|'||jsonb_array_length(s.submitted_program->'steps') from public.learning_submissions s where s.submitted_workspace->>'jobId'='${jobs[0]!.id}'`);
  expect(row).toBe(`submitted|python|${job.sourceSha256}|4`);
  expect(() => psql(`update public.learning_submissions set submitted_program='{"steps":[]}'::jsonb where submitted_workspace->>'jobId'='${jobs[0]!.id}'`)).toThrow(/immutable/);
});

test('Honest verdicts: a wrong program is FAIL, a syntax error and an endless loop fail visibly; none shows PASS and none can be submitted', async ({ page }) => {
  const fixture = await loadFixture();
  const a = await myAssignments(page, fixture);
  await page.goto(`/python-lab?assignment=${a.py2.classroomAssignmentId}`);
  await setCode(page, PY2_WRONG);
  await page.getByRole('button', { name: /Run & Evaluate/ }).click();
  await expect(verdict(page)).toHaveAttribute('data-verdict', 'FAIL', { timeout: 120_000 });
  await expect(verdict(page)).not.toContainText('PASS');
  await shot(page, 'python-fail-1440');
  await setCode(page, 'x = (');
  await page.getByRole('button', { name: /Run & Evaluate/ }).click();
  await expect(page.getByTestId('run-phase')).toContainText(/fail|error|Failed/i, { timeout: 90_000 });
  await expect(page.getByTestId('sim-status')).toHaveText('ERROR');   // the status of this run, never a pass left over from the one before
  await expect(verdict(page)).toHaveCount(0);
  await setCode(page, 'while True:\n    pass\n');
  await page.getByRole('button', { name: /Run & Evaluate/ }).click();
  await expect(page.getByTestId('run-phase')).toContainText(/fail|time|Failed|Timed/i, { timeout: 120_000 });
  const bad = psql(`select string_agg(state||':'||coalesce(diagnostic->>'code',''), ',' order by created_at) from (select * from public.python_lab_jobs where learner_user_id=(select learner_user_id from public.python_lab_jobs order by created_at desc limit 1) order by created_at desc limit 2) x`);
  expect(bad).toMatch(/FAILED|TIMED_OUT/);
  expect(await page.getByRole('button', { name: /Submit to assignment/ }).isDisabled()).toBe(true);
  // the API agrees: a failed run is not submittable
  const jobs = (await call(page, a.token, 'GET', '/me/python-jobs')).body as Array<{ id: string; state: string }>;
  const failed = jobs.find((j) => j.state !== 'COMPLETED')!;
  const r = await call(page, a.token, 'POST', `/me/python-jobs/${failed.id}/submit`, { classroomAssignmentId: a.py2.classroomAssignmentId });
  expect(r.status).toBe(409);
});

test('Visual QA (REAL data): student, instructor and admin screens at 390 / 768 / 1440 without horizontal overflow', async ({ page }) => {
  const fixture = await loadFixture();
  const a = await myAssignments(page, fixture);
  const screens: Array<{ who: string; path: string; name: string }> = [
    { who: 'student', path: '/my-learning', name: 'student-my-learning' },
    { who: 'student', path: `/blockly-lab?assignment=${a.blocklyWave.classroomAssignmentId}`, name: 'blockly-lab' },
    { who: 'student', path: `/python-lab?assignment=${a.py1.classroomAssignmentId}`, name: 'python-lab' },
    { who: 'instructor', path: `/teacher/classes/${String(fixture.classroomId)}`, name: 'instructor-class' },
    { who: 'admin', path: '/admin/courses', name: 'admin-courses' },
    { who: 'admin', path: '/admin/students', name: 'admin-students-import' },
  ];
  for (const s of screens) {
    await signIn(page, fixture, s.who);
    for (const v of VIEWPORTS) {
      await page.setViewportSize({ width: v.w, height: v.h });
      await page.goto(s.path); await page.waitForLoadState('networkidle');
      await shot(page, `${s.name}-${v.w}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${s.name} @${v.w} horizontal overflow`).toBeLessThanOrEqual(1);
    }
  }
});

test('Instructor Review UI shows the frozen snapshot and server-side approval eligibility; the Student page has no robot control and no Desktop prompt', async ({ page }) => {
  const fixture = await loadFixture();
  const sub = psql(`select s.id from public.learning_submissions s join public.learning_assignment_attempts a on a.id=s.attempt_id join public.learning_classroom_assignments ca on ca.id=a.classroom_assignment_id where ca.classroom_id='${String(fixture.classroomId)}' and s.submitted_workspace->>'language'='python' limit 1`);
  const itoken = await signIn(page, fixture, 'instructor');
  for (const v of VIEWPORTS) {
    await page.setViewportSize({ width: v.w, height: v.h });
    await page.goto(`/teacher/classes/${String(fixture.classroomId)}/submissions/${sub}`);
    await expect(page.getByTestId('approval-eligibility')).toHaveAttribute('data-eligible', 'true', { timeout: 30_000 });
    await expect(page.getByRole('region', { name: 'Robot execution' })).toBeVisible();
    await shot(page, `instructor-review-${v.w}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `instructor review @${v.w} overflow`).toBeLessThanOrEqual(1);
  }
  expect(itoken.length).toBeGreaterThan(10);
  const a = await myAssignments(page, fixture);
  for (const v of VIEWPORTS) {
    await page.setViewportSize({ width: v.w, height: v.h });
    await page.goto(`/my-learning/${a.py1.classroomAssignmentId}`); await page.waitForLoadState('networkidle');
    await shot(page, `student-assignment-${v.w}`);
    await expect(page.getByRole('button', { name: /Arm|Start robot|Connect robot|Run on (the )?real robot|Execute on robot|Approve/i })).toHaveCount(0);
    await expect(page.getByText(/VISTA Desktop|vista-lab:\/\//)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `student assignment @${v.w} overflow`).toBeLessThanOrEqual(1);
  }
});
