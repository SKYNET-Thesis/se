import { expect, test } from '@playwright/test';
import { apiBase, call, loadFixture, localSession, signIn } from './helpers/academic';

test.beforeEach(() => {
  expect(new URL(apiBase).hostname).toBe('127.0.0.1');
});

test('TC-FR01-04 lists only the school administrator’s own classrooms', async ({ page }) => {
  const fixture = await loadFixture();
  await signIn(page, fixture, 'schoolAdmin');
  await page.goto('/school/classrooms');
  const ownClassroom = page.locator(`a[href="/school/classrooms/${fixture.classroomId}"]`);
  await expect(ownClassroom).toBeVisible();
  await expect(page.getByText('Other School Classroom', { exact: true })).toHaveCount(0);
  await ownClassroom.click();
  await expect(page.getByRole('heading', { name: 'Classroom details' })).toBeVisible();
});

test('TC-FR01-05 protects classroom details after the session is cleared', async ({ page }) => {
  const fixture = await loadFixture();
  const classroom = `/school/classrooms/${fixture.classroomId}`;
  await signIn(page, fixture, 'schoolAdmin');
  await page.goto(classroom);
  await expect(page.getByRole('heading', { name: 'Classroom details' })).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('sb-127-auth-token'));
  await page.reload();
  await expect(page).not.toHaveURL(classroom);
  await expect(page.getByRole('heading', { name: 'Classroom details' })).toHaveCount(0);
  await signIn(page, fixture, 'schoolAdmin');
  await page.goto(classroom);
  await expect(page.getByRole('heading', { name: 'Classroom details' })).toBeVisible();
});

test('TC-FR01-09 rejects an overlong name without updating the profile', async ({ request }) => {
  const fixture = await loadFixture();
  const token = (await localSession(request, fixture, 'student')).access_token;
  const profile = await call({ request }, token, 'GET', '/me');
  expect(profile.status).toBe(200);
  expect((await call({ request }, token, 'PATCH', '/me/profile', { fullName: 'A'.repeat(201) })).status).toBe(400);
  const after = await call({ request }, token, 'GET', '/me');
  expect(after.status).toBe(200);
  expect(after.body).toEqual(profile.body);
});

test('TC-FR01-03 and TC-FR02-03 refuse school and robot access across organizations', async ({ request }) => {
  const fixture = await loadFixture();
  const owner = (await localSession(request, fixture, 'schoolAdmin')).access_token;
  const other = (await localSession(request, fixture, 'otherSchoolAdmin')).access_token;
  const classrooms = `/education-admin/organizations/${fixture.schoolId}/classrooms`;
  expect((await call({ request }, owner, 'GET', classrooms)).status).toBe(200);
  const foreignList = await call({ request }, other, 'GET', classrooms);
  expect(foreignList.status).toBe(404);
  expect(foreignList.body).not.toHaveProperty('items');

  const classroom = `/education-admin/classrooms/${fixture.classroomId}`;
  const before = await call({ request }, owner, 'GET', `${classroom}/eligible-robots`);
  expect(before.status).toBe(200);
  const allocation = `${classroom}/robot-allocations`;
  expect((await call({ request }, other, 'POST', allocation, { robotId: fixture.allocatedRobotId })).status).toBe(404);
  expect((await call({ request }, owner, 'POST', allocation, { robotId: fixture.foreignRobotId })).status).toBe(404);
  expect(await call({ request }, owner, 'GET', `${classroom}/eligible-robots`)).toEqual(before);
});

test('TC-FR02-05 removes only the selected robot from a classroom', async ({ page }) => {
  const fixture = await loadFixture();
  const token = await signIn(page, fixture, 'schoolAdmin');
  const suffix = Date.now().toString(36);
  const room = await call(page, token, 'POST', `/education-admin/organizations/${fixture.schoolId}/classrooms`, {
    name: `Report 5 allocation ${suffix}`, code: `R5-${suffix}`, offeringId: fixture.offeringId,
  });
  expect(room.status).toBe(201);
  const classroom = room.body.id as string;
  const path = `/education-admin/classrooms/${classroom}/robot-allocations`;
  for (const robotId of [fixture.allocatedRobotId, fixture.replacementRobotId]) {
    expect((await call(page, token, 'POST', path, { robotId })).status).toBe(201);
  }
  await page.goto(`/school/classrooms/${classroom}`);
  const first = page.getByRole('listitem').filter({ hasText: 'WF-01 entitled robot' });
  const second = page.getByRole('listitem').filter({ hasText: 'WF-01 replacement robot' });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await first.getByRole('button', { name: 'Remove' }).click();
  const removed = page.waitForResponse(response =>
    response.request().method() === 'DELETE' && new URL(response.url()).pathname.endsWith(`${path}/${fixture.allocatedRobotId}`));
  await page.getByRole('dialog').getByRole('button', { name: 'Remove robot' }).click();
  expect((await removed).ok()).toBe(true);
  await page.reload();
  await expect(second).toBeVisible();
  await expect(first).toHaveCount(0);
});

test('TC-FR02-09 rejects a malformed robot ID and preserves allocation state', async ({ request }) => {
  const fixture = await loadFixture();
  const token = (await localSession(request, fixture, 'schoolAdmin')).access_token;
  const classroom = `/education-admin/classrooms/${fixture.classroomId}`;
  const listing = `${classroom}/eligible-robots`;
  const before = await call({ request }, token, 'GET', listing);
  expect(before.status).toBe(200);
  const rejected = await call({ request }, token, 'POST', `${classroom}/robot-allocations`, { robotId: 'invalid-uuid' });
  expect(rejected.status).toBe(400);
  expect(await call({ request }, token, 'GET', listing)).toEqual(before);
});

test('TC-FR03-09 rejects an invalid opening timestamp without changing the schedule', async ({ request }) => {
  const fixture = await loadFixture();
  const token = (await localSession(request, fixture, 'instructor')).access_token;
  const schedule = `/classrooms/${fixture.classroomId}/assignments/${fixture.programAssignmentId}/schedule`;
  const accepted = await call({ request }, token, 'PATCH', schedule, { availableFrom: '2025-06-01T12:00:00Z' });
  expect(accepted.status).toBe(200);
  expect((await call({ request }, token, 'PATCH', schedule, { availableFrom: 'not-a-date' })).status).toBe(400);
  expect(await call({ request }, token, 'PATCH', schedule, {})).toEqual(accepted);
});

test('TC-FR03-04 publishes a draft from the teacher UI to the enrolled student', async ({ page }) => {
  const fixture = await loadFixture();
  await signIn(page, fixture, 'instructor');
  await page.goto(`/teacher/classes/${fixture.classroomId}`);
  await page.getByRole('link', { name: 'New assignment' }).click();
  await page.getByLabel('Module').selectOption(fixture.lessonId as string);
  const title = `Report 5 classroom work ${Date.now()}`;
  await page.getByLabel('Assignment title').fill(title);
  await page.getByLabel('Description / instructions').fill('Build and submit your program.');
  const draftSaved = page.waitForResponse(response =>
    response.request().method() === 'POST' && /\/classrooms\/[^/]+\/assignments$/.test(new URL(response.url()).pathname));
  await page.getByRole('button', { name: 'Save Draft' }).click();
  const saved = await draftSaved;
  expect(saved.status()).toBe(201);
  const { assignment_id: assignment } = await saved.json() as { assignment_id: string };
  await expect(page.getByText(/draft saved/i)).toBeVisible();
  await test.step('TC-FR03-03 refuses publication by a student or another school', async () => {
    const path = `/classrooms/${fixture.classroomId}/assignments/${assignment}/publish`;
    for (const who of ['student', 'otherSchoolAdmin']) {
      const token = (await localSession(page.request, fixture, who)).access_token;
      expect((await call(page, token, 'POST', path)).status).toBe(404);
    }
  });
  await page.goto(`/teacher/assignments/${fixture.classroomId}/${assignment}/edit`);
  await expect(page.getByRole('heading', { name: 'Edit draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const published = page.waitForResponse(response =>
    response.request().method() === 'POST' && /\/assignments\/[^/]+\/publish$/.test(new URL(response.url()).pathname));
  await page.getByRole('dialog').getByRole('button', { name: 'Publish', exact: true }).click();
  const delivery = await published;
  expect(delivery.status()).toBe(201);
  await expect(page.getByText(/assignment published/i)).toBeVisible();
  const { id } = await delivery.json() as { id: string };
  await signIn(page, fixture, 'student');
  await page.goto(`/my-learning/${id}`);
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
});

test('TC-FR04-09 and TC-FR05-08 validate a submission version and schematic execution mode', async ({ request }) => {
  const fixture = await loadFixture();
  const token = (await localSession(request, fixture, 'student')).access_token;
  const attempt = await call({ request }, token, 'POST', `/classroom-assignments/${fixture.programDeliveryId}/attempts`);
  expect([200, 201]).toContain(attempt.status);
  const path = `/me/attempts/${attempt.body.id}`;
  await test.step('TC-FR04-09 rejects the malformed version before submitting', async () => {
    const before = await call({ request }, token, 'GET', '/me/submissions');
    expect(before.status).toBe(200);
    const rejected = await call({ request }, token, 'POST', `${path}/submission`, { programVersionId: 'invalid-uuid' });
    expect(rejected.status).toBe(400);
    expect(rejected.body.message).toEqual(expect.arrayContaining([expect.stringContaining('programVersionId')]));
    expect(await call({ request }, token, 'GET', '/me/submissions')).toEqual(before);
  });
  await test.step('TC-FR05-08 rejects a physical mode on the schematic creation endpoint', async () => {
    const before = await call({ request }, token, 'GET', '/me/experiments');
    expect(before.status).toBe(200);
    const rejected = await call({ request }, token, 'POST', `${path}/experiments`, {
      programVersionId: '11111111-1111-4111-8111-111111111111', executionMode: 'real_robot',
    });
    expect(rejected.status).toBe(400);
    expect(rejected.body.message).toEqual(expect.arrayContaining([expect.stringContaining('executionMode')]));
    expect(await call({ request }, token, 'GET', '/me/experiments')).toEqual(before);
  });
});

test('TC-FR06-08 rejects a malformed physical start ID and TC-FR06-09 scopes eligibility', async ({ request }) => {
  const fixture = await loadFixture();
  const owner = (await localSession(request, fixture, 'student')).access_token;
  const attempt = await call({ request }, owner, 'POST', `/classroom-assignments/${fixture.programDeliveryId}/attempts`);
  expect([200, 201]).toContain(attempt.status);
  expect((await call({ request }, owner, 'POST', '/me/attempts/invalid-uuid/physical-executions/start')).status).toBe(400);
  const eligibility = `/me/attempts/${attempt.body.id}/physical-execution-eligibility`;
  expect((await call({ request }, owner, 'GET', eligibility)).status).toBe(200);
  const other = (await localSession(request, fixture, 'otherStudent')).access_token;
  const denied = await call({ request }, other, 'GET', eligibility);
  expect(denied.status).toBe(404);
  expect(denied.body).not.toHaveProperty('robotId');
});

test('TC-FR08-09 rejects a fractional page and TC-FR08-10 denies an unsupported role', async ({ request }) => {
  const fixture = await loadFixture();
  const student = (await localSession(request, fixture, 'student')).access_token;
  expect((await call({ request }, student, 'GET', '/ai-models?page=1')).status).toBe(200);
  const rejected = await call({ request }, student, 'GET', '/ai-models?page=1.5');
  expect(rejected.status).toBe(400);
  expect(rejected.body.message).toEqual(expect.arrayContaining([expect.stringContaining('page must be an integer')]));
  const admin = (await localSession(request, fixture, 'schoolAdmin')).access_token;
  expect((await call({ request }, admin, 'GET', '/ai-models')).status).toBe(404);
});

test('TC-FR08-05 displays the empty state when a public reader has no visible models', async ({ page }) => {
  const fixture = await loadFixture();
  const student = await signIn(page, fixture, 'student');
  const models = await call(page, student, 'GET', '/ai-models');
  expect(models.status).toBe(200);
  expect(models.body.items).toEqual([]);
  await page.goto('/ai-registry');
  await expect(page.getByText('No model has been registered for your account.')).toBeVisible();
});

test('TC-FR06-05 keeps the physical preflight closed when the runtime is unavailable', async ({ page }) => {
  const fixture = await loadFixture();
  await signIn(page, fixture, 'student');
  const lessonId = fixture.lessonId as string;
  const lesson = {
    id: lessonId, course_id: fixture.courseId, course_title: 'Robotics Fundamentals',
    title: 'Physical Robot Lab', ordinal: 5, status: 'in_progress', sectionSource: 'legacy',
    progressPercent: 0, prerequisites: [], assignment: null, activeAttempt: null,
    content: { version: 1, summary: 'Inspect physical preflight.', learningObjectives: [], conceptSections: [], safetyNotes: [] },
    qualification: {
      attemptId: 'report5-offline-fixture-attempt', versionNumber: 2, verdict: 'passed',
      programVersionId: 'report5-qualified-version', qualifiedProgramVersionId: 'report5-qualified-version',
    },
  };
  await page.route(`**/api/v1/lessons/${lessonId}`, route => route.fulfill({ json: lesson }));
  await page.route(`**/api/v1/lessons/${lessonId}/sections`, route =>
    route.fulfill({ json: { lessonId, source: 'legacy', sections: [] } }));
  await page.route('**/physical-execution-eligibility', route =>
    route.fulfill({ json: { eligible: false, message: 'Robot runtime is offline.', readiness: { runtimeOnline: false } } }));
  const dispatches: string[] = [];
  await page.route('**/physical-executions/start', route => {
    dispatches.push(route.request().url());
    return route.abort();
  });

  await page.goto(`/courses/${fixture.courseId}/lessons/${lessonId}/activities/${lessonId}-readiness`);
  await expect(page.getByRole('heading', { name: 'Robot Readiness / Safety Check', level: 2 })).toBeVisible();
  await expect(page.getByText('Physical Lab (Gated)', { exact: true })).toBeVisible();
  await expect(page.getByText(/runtime is offline|Physical execution is unavailable/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Proceed to Physical Experiment' })).toHaveCount(0);
  expect(dispatches).toEqual([]);
});
