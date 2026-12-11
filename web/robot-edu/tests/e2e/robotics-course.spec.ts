import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { call, deliverCourse, loadFixture, signIn } from './helpers/academic';
import { ROBOTICS_COURSE, ROBOTICS_MODULES, ROBOTICS_PRACTICAL } from '../../../../services/education-api/src/scripts/robotics-fundamentals.data';
import { e2eDatabaseUrl } from './helpers/e2e-database';

/**
 * "Robotics Fundamentals" imported into the disposable stack and used through the real pages: course, lesson API reference, instructor delivery of the
 * practical, tabs and hints, simulation on a local Edge agent, submission, review and the instructor's hint switch.
 * The program submitted here is deliberately NOT the practical's solution.
 */
const apiDir = path.resolve(process.cwd(), '../../services/education-api');
const importCourse = () => JSON.parse(execFileSync('node', ['dist/scripts/seed-robotics-fundamentals.js'], {
  cwd: apiDir, encoding: 'utf8',
  env: { ...process.env, VISTA_E2E_ADMIN_DATABASE_URL: e2eDatabaseUrl(), VISTA_TEST_DATABASE_NAME: new URL(e2eDatabaseUrl()).pathname.slice(1), VISTA_TEST_DATABASE_PORT: new URL(e2eDatabaseUrl()).port, VISTA_DATABASE_PROJECT_REF: 'local-int', SUPABASE_URL: 'http://127.0.0.1:54323', VISTA_SEED_ADMIN_USER_ID: 'f2430000-0000-4000-8000-000000000001' },
}).trim().split('\n').pop()!) as { created: boolean; courseId: string; totals?: Record<string, number> };

const shot = async (page: Page, name: string) => { const dir = process.env.VISTA_SHOT_DIR; if (dir) { await page.waitForTimeout(600); await page.screenshot({ path: `${dir}/course-${name}.png` }); } };

test('Robotics Fundamentals: import, learn, practise with hints, submit and review', async ({ page }) => {
  test.setTimeout(420_000);
  const first = importCourse();
  expect(first).toMatchObject({ created: true, totals: { modules: 5, lessons: 23, quizzes: 2, questions: 10, assignments: 1 } });
  expect(importCourse()).toEqual({ created: false, courseId: first.courseId });      // idempotent

  const fixture = await loadFixture();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  const classroomId = await deliverCourse(page, fixture, ROBOTICS_COURSE.title, `Robotics ${Date.now().toString(36)}`, ['Phase 2.4.3 Test Student', 'Phase 2.4.3 Test Instructor']);

  // student: the course opens, shows its modules, and a lesson renders the maintained API reference
  let student = await signIn(page, fixture, 'student');
  await page.goto(`/courses/${first.courseId}`);
  await expect(page.getByRole('heading', { name: ROBOTICS_COURSE.title }).first()).toBeVisible();
  for (const m of ROBOTICS_MODULES) await expect(page.getByText(m.title).first()).toBeVisible();
  await shot(page, 'student-course');
  const lessons = (await call(page, student, 'GET', `/courses/${first.courseId}/lessons`)).body as Array<{ id: string; title: string }>;
  const apiModule = lessons.find((l) => l.title === 'VISTA Robot API')!;
  const sections = (await call(page, student, 'GET', `/lessons/${apiModule.id}/sections`)).body.sections as Array<{ title: string; activities: Array<{ id: string }> }>;
  await page.goto(`/courses/${first.courseId}/lessons/${apiModule.id}/activities/${sections[0].activities[0].id}`);
  await expect(page.getByTestId('robot-api-reference')).toContainText('robot.move_joint(joint, degrees, duration_s=2.0)');
  await shot(page, 'student-lesson-api');
  await page.goto(`/courses/${first.courseId}/lessons/${apiModule.id}/activities/${sections[1].activities[0].id}`);
  await expect(page.locator('pre').filter({ hasText: 'robot.move_joint("shoulder_pan", 30, 2)' })).toBeVisible();
  await shot(page, 'student-lesson-code');

  // instructor: the real editor prefills the practical from the course template
  const teacher = await signIn(page, fixture, 'instructor');
  await page.goto('/teacher/assignments/new');
  await page.getByRole('combobox', { name: 'Classroom' }).selectOption(classroomId);
  await page.getByRole('combobox', { name: 'Module' }).selectOption({ label: 'Practical Application' });
  await expect(page.getByLabel('Assignment title')).toHaveValue(ROBOTICS_PRACTICAL.title);
  await expect(page.getByLabel('Description / instructions')).toHaveValue(ROBOTICS_PRACTICAL.instructions);
  await expect(page.getByRole('radio', { name: 'Python Lab assignment' })).toBeChecked();      // the module's Python practical is preselected
  await expect(page.getByRole('combobox', { name: 'Course practical template' }).locator('option:checked')).toContainText(ROBOTICS_PRACTICAL.title);
  const renamed = `Week 3 joint practice ${Date.now().toString(36)}`;
  await page.getByLabel('Assignment title').fill(renamed);            // the name no longer decides anything
  for (const c of ROBOTICS_PRACTICAL.rubric) await expect(page.getByRole('cell', { name: new RegExp(c.title.replace(/[()]/g, '\\$&')) })).toBeVisible();
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page).toHaveURL(/\/teacher\/assignments$/, { timeout: 20_000 });
  const rows = async (token: string) => (await call(page, token, 'GET', `/classrooms/${classroomId}/assignments`)).body as Array<{ id: string; assignment_id: string; title: string; constraints: { hints?: string[]; hintsEnabled?: boolean }; rubric: unknown[] }>;
  const draft = (await rows(teacher)).find((a) => a.title === renamed)!;
  expect(draft.constraints.hints).toEqual(ROBOTICS_PRACTICAL.hints);
  expect(draft.rubric).toHaveLength(5);
  await page.goto(`/teacher/assignments/${classroomId}/${draft.assignment_id}/edit`);
  await expect(page.getByTestId('hints-settings').getByLabel('Show hints to students')).toBeChecked();
  await page.getByLabel('Assignment title').fill(`${renamed} (renamed again)`);
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page).toHaveURL(/\/teacher\/assignments$/, { timeout: 20_000 });
  const after = (await rows(teacher)).find((a) => a.id === draft.id)!;
  expect(after.title).toBe(`${renamed} (renamed again)`);
  expect(after.constraints.hints).toEqual(ROBOTICS_PRACTICAL.hints);
  expect(after.rubric).toEqual(draft.rubric);
  await page.goto(`/teacher/assignments/${classroomId}/${draft.assignment_id}/edit`);
  await expect(page.getByTestId('hints-settings').getByLabel('Show hints to students')).toBeChecked();
  await page.getByTestId('hints-settings').scrollIntoViewIfNeeded();
  await shot(page, 'instructor-hints');

  // the instructor changes hints, the switch and the rubric, then renames: none of it goes back to the template
  const settings = page.getByTestId('hints-settings');
  const title = page.getByLabel('Assignment title');
  await title.fill('Typed but not saved yet');
  const ownHint = 'Check the order of your commands before running.';
  await settings.getByRole('textbox', { name: 'Hint 2' }).fill(ownHint);
  await settings.getByRole('button', { name: 'Save hints' }).click();
  await expect(settings.getByRole('status')).toHaveText('Saved.');
  await settings.getByLabel('Show hints to students').click();
  await expect(settings.getByLabel('Show hints to students')).not.toBeChecked();
  await expect(title).toHaveValue('Typed but not saved yet');
  const criteria = [{ title: 'Adjusted by the instructor', description: 'One criterion', maxPoints: 10 }];
  expect((await call(page, teacher, 'PUT', `/classrooms/${classroomId}/assignments/${draft.assignment_id}/rubric`, { criteria })).status).toBeLessThan(300);
  await title.fill(`${renamed} (after edits)`);
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page).toHaveURL(/\/teacher\/assignments$/, { timeout: 20_000 });
  const editedHints = [ROBOTICS_PRACTICAL.hints[0], ownHint, ROBOTICS_PRACTICAL.hints[2]];
  const kept = (await rows(teacher)).find((a) => a.id === draft.id)!;
  expect(kept.title).toBe(`${renamed} (after edits)`);
  expect(kept.constraints).toMatchObject({ hints: editedHints, hintsEnabled: false });
  expect(kept.rubric).toMatchObject([{ title: 'Adjusted by the instructor' }]);
  expect(kept.rubric).toHaveLength(1);
  await page.goto(`/teacher/assignments/${classroomId}/${draft.assignment_id}/edit`);
  await expect(settings.getByLabel('Show hints to students')).not.toBeChecked();
  await expect(settings.getByRole('textbox', { name: 'Hint 2' })).toHaveValue(ownHint);
  await settings.getByLabel('Show hints to students').click();
  await expect(settings.getByLabel('Show hints to students')).toBeChecked();
  expect((await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments/${draft.assignment_id}/publish`)).status).toBeLessThan(300);

  // student practical
  student = await signIn(page, fixture, 'student');
  await page.goto(`/python-lab?assignment=${draft.id}`);
  await expect(page.getByTestId('assignment-description')).toContainText('Move shoulder_lift to 20 degrees');
  await shot(page, 'student-practical-description');
  await page.getByRole('tab', { name: 'Robot API' }).click();
  await expect(page.getByTestId('robot-api-reference')).toBeVisible();
  await shot(page, 'student-practical-api');
  await page.getByRole('tab', { name: 'Hints' }).click();
  await expect(page.getByTestId('hints-panel')).not.toContainText(ROBOTICS_PRACTICAL.hints[0]);
  await page.getByRole('button', { name: 'Show hint 1 of 3' }).click();
  await expect(page.getByTestId('hints-panel')).toContainText(ROBOTICS_PRACTICAL.hints[0]);
  await expect(page.getByTestId('hints-panel')).not.toContainText(ROBOTICS_PRACTICAL.hints[1]);
  await shot(page, 'student-practical-hints');
  const editor = page.locator('.cm-content');
  await editor.click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  await page.keyboard.insertText("robot.home()\nrobot.move_joint('wrist_flex', 20, 2)\nrobot.open_gripper(1)\nrobot.close_gripper(1)\nrobot.home()\nprint('done')\n");
  await page.getByRole('button', { name: 'Run & Evaluate' }).click();
  await expect(page.getByTestId('run-phase')).toHaveText('Completed', { timeout: 90_000 });
  await expect(page.getByTestId('sim-status')).toHaveText('NOT EVALUATED');   // this practical has no simulation criteria: never an invented PASS
  await page.getByRole('button', { name: 'Submit to assignment' }).click();
  await expect(page.getByTestId('submitted-note')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('tab', { name: 'Submissions' }).click();
  await expect(page.getByTestId('submissions-panel')).toContainText('Attempt 1');
  await expect(page.getByTestId('submissions-panel')).toContainText('Waiting for your instructor');
  await shot(page, 'student-practical-submissions');

  // instructor review, then hints off: no learner response carries them any more
  await signIn(page, fixture, 'instructor');
  const submissions = (await call(page, teacher, 'GET', `/classrooms/${classroomId}/submissions`)).body;
  const submission = ((Array.isArray(submissions) ? submissions : submissions.items) as Array<{ id: string }>)[0];
  await page.goto(`/teacher/classes/${classroomId}/submissions/${submission.id}`);
  await expect(page.getByTestId('python-simulation-evidence')).toContainText('Python simulation run: PASS', { timeout: 30_000 });
  await page.goto(`/teacher/assignments/${classroomId}/${draft.assignment_id}/edit`);
  await page.getByTestId('hints-settings').getByLabel('Show hints to students').click();
  await expect(page.getByTestId('hints-settings').getByRole('status')).toHaveText('Saved.');
  expect((await rows(teacher)).find((a) => a.id === draft.id)!.constraints.hints).toEqual(editedHints);   // the instructor keeps them

  student = await signIn(page, fixture, 'student');
  for (const url of [`/classrooms/${classroomId}/assignments`, `/assignments/${draft.assignment_id}`, '/me/learning', `/lessons/${lessons[4].id}`, `/classroom-assignments/${draft.id}`]) {
    const response = await call(page, student, 'GET', url);
    expect(response.status, url).toBe(200);
    expect(JSON.stringify(response.body), url).not.toContain(ROBOTICS_PRACTICAL.hints[2].slice(0, 40));
  }
  await page.goto(`/python-lab?assignment=${draft.id}`);
  await page.getByRole('tab', { name: 'Hints' }).click();
  await expect(page.getByTestId('no-hints')).toBeVisible();

  // a Python practical made WITHOUT the template: nothing is inherited from it, and hints and rubric are set by hand
  await signIn(page, fixture, 'instructor');
  await page.goto('/teacher/assignments/new');
  await page.getByRole('combobox', { name: 'Classroom' }).selectOption(classroomId);
  await page.getByRole('combobox', { name: 'Module' }).selectOption({ label: 'Practical Application' });
  await page.getByRole('combobox', { name: 'Course practical template' }).selectOption('');
  // unlinking never wipes the form: the instructor clears the starter the template had put there
  await page.getByTestId('starter-code-editor').locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.press('Delete');
  const own = `My own practical ${Date.now().toString(36)}`;
  await page.getByLabel('Assignment title').fill(own);
  await page.getByLabel('Description / instructions').fill('Move the wrist once.');
  await page.getByRole('button', { name: 'Save Draft' }).click();
  await expect(page).toHaveURL(/\/teacher\/assignments$/, { timeout: 20_000 });
  const manual = (await rows(teacher)).find((a) => a.title === own)!;
  expect(manual.constraints).toEqual({ language: 'python' });
  await page.goto(`/teacher/assignments/${classroomId}/${manual.assignment_id}/edit`);
  await expect(page.getByTestId('hints-settings').getByRole('textbox', { name: 'Hint 1' })).toHaveValue('');
  await page.getByTestId('hints-settings').getByRole('textbox', { name: 'Hint 1' }).fill('Which joint turns the wrist?');
  await page.getByTestId('hints-settings').getByRole('button', { name: 'Save hints' }).click();
  await expect(page.getByTestId('hints-settings').getByRole('status')).toHaveText('Saved.');
  expect((await call(page, teacher, 'PUT', `/classrooms/${classroomId}/assignments/${manual.assignment_id}/rubric`, { criteria: [{ title: 'My criterion', description: 'Mine', maxPoints: 5 }] })).status).toBeLessThan(300);
  expect((await call(page, teacher, 'POST', `/classrooms/${classroomId}/assignments/${manual.assignment_id}/publish`)).status).toBeLessThan(300);
  await signIn(page, fixture, 'student');
  await page.goto(`/python-lab?assignment=${manual.id}`);
  await expect(page.getByTestId('assignment-description')).toContainText('My criterion');
  await page.getByRole('tab', { name: 'Hints' }).click();
  await page.getByRole('button', { name: 'Show hint 1 of 1' }).click();
  await expect(page.getByTestId('hints-panel')).toContainText('Which joint turns the wrist?');
});
