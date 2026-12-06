import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

function localUrl(value, path) {
  const url = new URL(value);
  assert.equal(url.protocol, 'http:');
  assert.equal(url.hostname, '127.0.0.1');
  assert.ok(url.port);
  assert.equal(url.pathname, path);
  assert.equal(url.username + url.password + url.search + url.hash, '');
  return url.origin + (path === '/' ? '' : path);
}

const api = localUrl(process.env.VISTA_E2E_API_BASE_URL, '/api/v1');
const auth = localUrl(`http://127.0.0.1:${process.env.VISTA_E2E_JWKS_PORT ?? 54323}`, '/');
const fixture = JSON.parse(await readFile(process.env.VISTA_E2E_FIXTURE_FILE, 'utf8'));
assert.equal(fixture.kind, 'vista_phase_2_4_3_e2e_fixture_v1');
const classroom = `/classrooms/${fixture.classroomId}`;
const allocation = `/education-admin${classroom}/robot-allocations`;

const tokens = new Map();
async function call(role, method, path, expectedStatus, data) {
  if (!tokens.has(role)) {
    const user = fixture.users[role];
    const query = new URLSearchParams({ sub: user.authUserId, email: user.email });
    const response = await fetch(`${auth}/token?${query}`, {
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, 200, `Local identity for ${role}`);
    tokens.set(role, (await response.json()).access_token);
  }
  const response = await fetch(api + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
    method,
    headers: { Authorization: `Bearer ${tokens.get(role)}`, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const body = await response.json();
  assert.equal(response.status, expectedStatus, `${role} ${method} ${path}: ${JSON.stringify(body)}`);
  return body;
}

async function prepareProgram({ withRubric = false } = {}) {
  const draft = await call('instructor', 'POST', `${classroom}/assignments`, 201, {
    lessonId: fixture.lessonId, title: `Defense demo ${randomUUID()}`, instructions: 'Save a short schematic program.',
  });
  assert.equal(draft.status, 'draft');
  const assignment = `${classroom}/assignments/${draft.assignment_id}`;
  let criterionId;
  if (withRubric) {
    const rubric = await call('instructor', 'PUT', `${assignment}/rubric`, 200, {
      criteria: [{ title: 'Saved program evidence', maxPoints: 10 }],
    });
    criterionId = rubric.criteria[0].id;
  }
  const delivery = await call('instructor', 'POST', `${assignment}/publish`, 201);
  assert.equal(delivery.id, draft.id);
  assert.equal(delivery.status, 'published');
  const attempt = await call('student', 'POST', `/classroom-assignments/${delivery.id}/attempts`, 201);
  const attemptPath = `/me/attempts/${attempt.id}`;
  const program = await call('student', 'POST', `${attemptPath}/program`, 201, {
    title: 'Demo program',
    workspaceJson: { blocks: { languageVersion: 0, blocks: [] } },
    robotProgram: { kind: 'robot_program', schemaVersion: 1, steps: [{ type: 'wait', durationMs: 100 }] },
  });
  const version = await call('student', 'POST', `/me/programs/${program.id}/versions`, 201, {
    changeSummary: 'Version for defense rehearsal',
  });
  return { attemptPath, versionId: version.id, criterionId };
}

async function submit({ attemptPath, versionId }) {
  const submission = await call('student', 'POST', `${attemptPath}/submission`, 201, { programVersionId: versionId });
  assert.equal(submission.status, 'submitted');
  return submission.id;
}

async function createExperiment({ attemptPath, versionId }) {
  const experiment = await call('student', 'POST', `${attemptPath}/experiments`, 201, {
    programVersionId: versionId, executionMode: 'schematic',
  });
  assert.equal(experiment.status, 'pending');
  return `/me/experiments/${experiment.id}`;
}

async function allocatedIds() {
  const details = await call('instructor', 'GET', classroom, 200);
  return details.allocated_robots.map(({ id }) => id).sort();
}

test('DS-01a allocates an entitled robot and shows it to the instructor', async () => {
  assert.ok(!(await allocatedIds()).includes(fixture.allocatedRobotId), 'Use a fresh classroom fixture');
  await call('schoolAdmin', 'POST', allocation, 201, { robotId: fixture.allocatedRobotId });
  assert.ok((await allocatedIds()).includes(fixture.allocatedRobotId));
});

test('DS-01b refuses a robot without a school entitlement and preserves allocations', async () => {
  const before = await allocatedIds();
  await call('schoolAdmin', 'POST', allocation, 404, { robotId: fixture.foreignRobotId });
  assert.deepEqual(await allocatedIds(), before);
});

test('DS-02a publishes work and persists the submitted program version', async () => {
  const program = await prepareProgram();
  const id = await submit(program);
  const record = await call('student', 'GET', `/me/submissions/${id}`, 200);
  assert.equal(record.program_version_id, program.versionId);
});

test('DS-02b refuses a peer and a second final submission without changing the saved version', async () => {
  const program = await prepareProgram();
  const endpoint = `${program.attemptPath}/submission`;
  await call('otherStudent', 'POST', endpoint, 404, { programVersionId: program.versionId });
  const id = await submit(program);
  await call('student', 'POST', endpoint, 409, { programVersionId: program.versionId });
  const record = await call('student', 'GET', `/me/submissions/${id}`, 200);
  assert.equal(record.program_version_id, program.versionId);
});

test('DS-03a completes a schematic experiment and reads back its result and events', async () => {
  const program = await prepareProgram();
  const experiment = await createExperiment(program);
  await call('student', 'POST', `${experiment}/run-schematic`, 201);
  const completed = await call('student', 'GET', experiment, 200);
  assert.equal(completed.status, 'succeeded');
  assert.equal(completed.execution_mode, 'schematic');
  const result = await call('student', 'GET', `${experiment}/result`, 200);
  assert.equal(result.length, 1);
  assert.ok(Array.isArray(result[0].output_snapshot.timeline));
  const events = await call('student', 'GET', `${experiment}/events`, 200);
  assert.deepEqual(events.map(({ event_type }) => event_type), ['created', 'schematic_started', 'schematic_succeeded']);
});

test('DS-03b refuses unsupported execution modes and an out-of-scope run', async () => {
  const program = await prepareProgram();
  const before = await call('student', 'GET', '/me/experiments', 200);
  await call('student', 'POST', `${program.attemptPath}/experiments`, 400, {
    programVersionId: program.versionId, executionMode: 'offline_replay',
  });
  assert.deepEqual(await call('student', 'GET', '/me/experiments', 200), before);
  const experiment = await createExperiment(program);
  await call('otherStudent', 'POST', `${experiment}/run-schematic`, 404);
  assert.equal((await call('student', 'GET', experiment, 200)).status, 'pending');
});

test('DS-04a assesses, releases and retains the learner reflection', async () => {
  const program = await prepareProgram({ withRubric: true });
  const id = await submit(program);
  const assessment = { overallFeedback: 'The submitted version is consistent.', scores: [{ criterionId: program.criterionId, awardedPoints: 8 }] };
  await call('instructor', 'POST', `/submissions/${id}/assessment`, 201, assessment);
  assert.equal((await call('student', 'GET', `${program.attemptPath}/grading`, 200)).released, false);
  await call('instructor', 'POST', `/submissions/${id}/release`, 201);
  const grading = await call('student', 'GET', `${program.attemptPath}/grading`, 200);
  assert.equal(grading.released, true);
  assert.equal(grading.assessment.overallFeedback, assessment.overallFeedback);
  const reflection = { promptKey: 'defense-demo', promptText: 'What would you improve?', responseText: 'I would shorten the wait.' };
  const endpoint = `/me/submissions/${id}/reflections`;
  await call('student', 'POST', endpoint, 201, reflection);
  const reflections = await call('student', 'GET', endpoint, 200);
  assert.ok(reflections.some(({ response_text }) => response_text === reflection.responseText));
});

test('DS-04b refuses foreign review and grading changes without releasing a grade', async () => {
  const program = await prepareProgram({ withRubric: true });
  const id = await submit(program);
  const submission = `/submissions/${id}`;
  await call('instructor', 'POST', `${submission}/assessment`, 201, {
    overallFeedback: 'Authorized grade draft', scores: [{ criterionId: program.criterionId, awardedPoints: 8 }],
  });
  const before = await call('instructor', 'GET', `${submission}/assessment`, 200);
  await call('otherSchoolAdmin', 'GET', submission, 404);
  await call('otherSchoolAdmin', 'POST', `${submission}/assessment`, 404, {
    overallFeedback: 'Unauthorized fixture change', scores: [{ criterionId: program.criterionId, awardedPoints: 1 }],
  });
  assert.deepEqual(await call('instructor', 'GET', `${submission}/assessment`, 200), before);
  assert.equal((await call('student', 'GET', `${program.attemptPath}/grading`, 200)).released, false);
});
