import { expect, test } from '@playwright/test';
import { call, loadFixture, signIn } from './helpers/academic';

/**
 * Device technical support (School Admin -> VISTA support operator) and Student "Ask instructor" (student -> instructor), REAL browser + REAL API + REAL PostgreSQL
 * (migration W). Roles and isolation are asserted through the API as well as the screens. Nothing here touches a robot or a Production system.
 */
const run = Date.now().toString(36);

test('Ask instructor: student asks, instructor replies, student follows up and resolves; other students, schools and non-instructors cannot read it', async ({ page }) => {
  test.setTimeout(180_000);
  const fixture = await loadFixture();
  await page.goto('/');
  await signIn(page, fixture, 'student');
  await page.goto('/ask-instructor');
  await expect(page.getByRole('heading', { name: 'Ask instructor' })).toBeVisible();
  const title = `Why does my arm stop? ${run}`;
  await page.getByLabel('Classroom').selectOption(fixture.classroomId as string);   // explicit: the default is the first enrolled classroom, which other specs change
  await page.getByLabel('Subject').fill(title);
  await page.getByLabel('Lesson or assignment (optional)').fill('Lesson 2');
  await page.getByLabel('Your question').fill('My loop halts after one move. <b>not bold</b>');
  await page.getByRole('button', { name: 'Send to instructor' }).click();
  await expect(page.getByTestId('question-thread')).toContainText('Waiting for instructor');
  await expect(page.getByTestId('question-thread')).toContainText('<b>not bold</b>');   // shown as text, never interpreted as HTML
  await page.screenshot({ path: '/tmp/vista-demo/screens/20-ask-instructor-student.png', fullPage: true }).catch(() => undefined);
  const studentToken = await signIn(page, fixture, 'student');
  const mine = await call(page, studentToken, 'GET', '/me/questions');
  const id = (mine.body.items as Array<{ id: string; title: string }>).find((q) => q.title === title)!.id;

  // instructor sees the question in their classroom queue and replies
  await signIn(page, fixture, 'instructor');
  await page.goto('/teacher/questions');
  await expect(page.getByRole('heading', { name: 'Student questions' })).toBeVisible();
  await page.getByLabel('Classroom').selectOption(fixture.classroomId as string);   // explicit: other specs add classrooms the instructor teaches, so "the first one" is not stable
  await page.getByTestId(`queue-${title}`).click();
  await page.getByLabel('Your reply').fill('Check the loop exit condition.');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByTestId('instructor-thread')).toContainText('Answered');
  await page.screenshot({ path: '/tmp/vista-demo/screens/21-ask-instructor-teacher.png', fullPage: true }).catch(() => undefined);

  // student reads the answer (in-app notice), follows up, resolves
  await signIn(page, fixture, 'student');
  await page.goto('/ask-instructor');
  await expect(page.getByText(/1 new answer/)).toBeVisible();
  await page.getByTestId(`question-${title}`).click();
  await expect(page.getByTestId('question-thread')).toContainText('Check the loop exit condition.');
  await page.getByLabel('Follow-up').fill('Thanks, that fixed it.');
  await page.getByRole('button', { name: 'Send follow-up' }).click();
  await page.getByRole('button', { name: 'Mark as resolved' }).click();
  await expect(page.getByTestId('question-thread')).toContainText('Resolved');

  // authorisation: another school's student, another school's school admin, an unrelated student in the same school, and a student acting as instructor
  for (const who of ['otherStudent', 'otherSchoolAdmin']) {
    const token = await signIn(page, fixture, who);
    expect((await call(page, token, 'GET', `/me/questions/${id}`)).status).toBe(404);
    expect((await call(page, token, 'GET', `/learning/questions/${id}`)).status).toBe(404);
    expect((await call(page, token, 'POST', `/learning/questions/${id}/replies`, { body: 'intruder' })).status).toBe(404);
  }
  const s3 = await signIn(page, fixture, 'student3');
  expect((await call(page, s3, 'GET', `/me/questions/${id}`)).status).toBe(404);          // no cross-student private reads
  const asInstructor = await call(page, s3, 'GET', `/learning/questions/${id}`);
  expect(asInstructor.status).toBe(404);                                                  // a student is not an instructor
  const foreignRoom = await call(page, studentToken, 'POST', `/me/classrooms/${fixture.otherClassroomId}/questions`, { title: 'cross school', body: 'x' });
  expect(foreignRoom.status).toBe(404);                                                   // cannot ask in a classroom of another school
  expect((await call(page, studentToken, 'POST', `/me/classrooms/${fixture.classroomId}/questions`, { title: 'ab', body: 'x' })).status).toBe(400);
});

test('Device support: School Admin reports, operator assigns/replies/updates and records a verified warranty; warranty is Unknown until then; other schools and students are refused', async ({ page }) => {
  test.setTimeout(180_000);
  const fixture = await loadFixture();
  await page.goto('/');
  const schoolToken = await signIn(page, fixture, 'schoolAdmin');
  const deviceName = `Support PC ${run}`;
  const reg = await call(page, schoolToken, 'POST', `/education-admin/organizations/${fixture.schoolId}/devices`, { name: deviceName, deviceKind: 'edge_runtime' });
  expect(reg.status).toBe(201);
  const deviceId = reg.body.device.id as string;

  await page.goto('/school/support');
  await expect(page.getByRole('heading', { name: 'Device support' })).toBeVisible();
  await page.getByLabel('Device').selectOption({ label: deviceName });
  await expect(page.getByTestId('device-warranty')).toContainText('Unknown — no verified warranty record');
  const title = `Servo noise ${run}`;
  await page.getByLabel('Category').selectOption('HARDWARE');
  await page.getByLabel('Summary').fill(title);
  await page.getByLabel('What is happening?').fill('Joint 3 grinds when moving. Enrollment code is NOT included here.');
  await page.getByRole('button', { name: 'Send to VISTA support' }).click();
  await expect(page.getByTestId('support-thread')).toContainText('Open');
  await expect(page.getByTestId('warranty-status')).toContainText('Unknown');
  await page.screenshot({ path: '/tmp/vista-demo/screens/22-device-support-school.png', fullPage: true }).catch(() => undefined);

  // operator (System Administrator)
  await signIn(page, fixture, 'admin');
  await page.goto('/admin/support');
  await expect(page.getByRole('heading', { name: 'Support inbox' })).toBeVisible();
  await page.getByTestId(`inbox-${title}`).click();
  await page.getByRole('button', { name: 'Assign to me' }).click();
  await page.getByRole('button', { name: 'Start / reopen work' }).click();
  await expect(page.getByTestId('support-thread')).toContainText('In progress');
  await page.getByLabel('Add a message').fill('Please send a short video of the joint moving.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('button', { name: 'Ask school for information' }).click();
  await expect(page.getByTestId('support-thread')).toContainText('Waiting for your reply');
  // a verified warranty record
  const warranty = page.getByLabel('Warranty record');
  await warranty.getByLabel('Status').selectOption('ACTIVE');
  await warranty.getByLabel('Provider').fill('Supplier X');
  await warranty.getByLabel('Valid until').fill('2027-12-31');
  await warranty.getByRole('button', { name: 'Save warranty record' }).click();
  await expect(page.getByTestId('warranty-status')).toContainText('Active (verified)');
  await page.screenshot({ path: '/tmp/vista-demo/screens/23-support-inbox-operator.png', fullPage: true }).catch(() => undefined);

  // school admin sees the reply and the verified warranty, answers, and the operator resolves; the school admin closes
  await signIn(page, fixture, 'schoolAdmin');
  await page.goto('/school/support');
  await page.getByTestId(`support-${title}`).click();
  await expect(page.getByTestId('support-thread')).toContainText('Please send a short video');
  await expect(page.getByTestId('warranty-status')).toContainText('Active (verified)');
  await page.getByLabel('Add a message').fill('Video uploaded to our shared drive.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await page.getByRole('button', { name: 'Start / reopen work' }).click();                 // WAITING_FOR_USER -> IN_PROGRESS is allowed to the school
  await expect(page.getByTestId('support-thread')).toContainText('In progress');
  const list = await call(page, schoolToken, 'GET', `/education/organizations/${fixture.schoolId}/support-requests`);
  const reqId = (list.body.items as Array<{ id: string; title: string }>).find((r) => r.title === title)!.id;
  const adminToken = await signIn(page, fixture, 'admin');
  expect((await call(page, adminToken, 'POST', `/support/requests/${reqId}/status`, { status: 'RESOLVED' })).status).toBe(200);
  const sToken = await signIn(page, fixture, 'schoolAdmin');
  const closed = await call(page, sToken, 'POST', `/support/requests/${reqId}/status`, { status: 'CLOSED' });
  expect(closed.status).toBe(200);
  expect(closed.body.events.filter((e: { kind: string }) => e.kind === 'STATUS').length).toBe(5);

  // authorisation
  expect((await call(page, sToken, 'PUT', `/support/devices/${deviceId}/warranty`, { status: 'ACTIVE' })).status).toBe(403);   // a school cannot self-declare coverage
  expect((await call(page, sToken, 'GET', '/support/requests')).status).toBe(403);                                           // the cross-school inbox is operator-only
  for (const who of ['otherSchoolAdmin', 'student', 'instructor']) {
    const t = await signIn(page, fixture, who);
    expect((await call(page, t, 'GET', `/support/requests/${reqId}`)).status).toBe(404);
    expect((await call(page, t, 'GET', `/education/devices/${deviceId}/warranty`)).status).toBe(404);
    expect((await call(page, t, 'POST', `/education/devices/${deviceId}/support-requests`, { category: 'OTHER', title: 'intruder', description: 'x' })).status).toBe(404);
  }
  expect(JSON.stringify(closed.body)).not.toMatch(/enrollmentCode|secret|keyFingerprint|token/i);
});
