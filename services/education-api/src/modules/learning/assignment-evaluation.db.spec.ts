import { AssessmentService } from './assessment.service';
import { AssignmentConfigService } from './assignment-config.service';
import { createDb, createStudent, createSystemAdmin, createWorld, describeDb, joinClassroom, type Db, type World } from './db-test-support';
import { EnrollmentDeliveryService } from './enrollment-delivery.service';
import { LearningScopeService } from './learning-scope.service';
import { LearningService } from './learning.service';
import { ProgrammingService } from './programming.service';
import { ProgressionService } from './progression.service';

/** F09/F16 SQL against the disposable PostgreSQL database (skipped unless that isolated target is configured). */
const program = { schemaVersion: 1, kind: 'robot_program', steps: [{ type: 'wait', durationMs: 100 }] };

describeDb('real PostgreSQL assignment evaluation and submission details', () => {
  jest.setTimeout(30_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let learning: LearningService; let programming: ProgrammingService; let assessment: AssessmentService;
  let config: AssignmentConfigService; let enrollments: EnrollmentDeliveryService;

  beforeAll(async () => {
    await db.$connect();
    const scope = new LearningScopeService(db as never);
    enrollments = new EnrollmentDeliveryService(db as never);
    const progression = new ProgressionService(db as never, scope);
    learning = new LearningService(db as never, scope, progression, enrollments);
    programming = new ProgrammingService(db as never, scope);
    assessment = new AssessmentService(db as never, scope);
    config = new AssignmentConfigService(db as never, scope);
  });
  afterAll(async () => { await db.$disconnect(); });

  async function assignment(x: World, over: { challengeId?: string; gradingMethod?: string; status?: string } = {}) {
    const row = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, challenge_id: over.challengeId ?? null, title: 'Program task', instructions: 'Do it', allowed_blocks: ['wait'], constraints: { kind: 'symbolic_program' }, grading_method: over.gradingMethod ?? null } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: row.id, status: over.status ?? 'draft' } });
    return { row, delivery };
  }
  const challenge = (conditionType: string) => db.learning_challenges.create({ data: { title: 'Reach target', learning_challenge_conditions: { create: { ordinal: 1, condition_type: conditionType, rule_key: 'program_completed' } } } });
  const stored = (id: string) => db.learning_classroom_assignments.findUniqueOrThrow({ where: { id } });

  it('rejects an unevaluable publication without changing the delivery, and publishes valid ones', async () => {
    const x = await createWorld(db); const admin = await createSystemAdmin(db);
    const noChallenge = await assignment(x, { gradingMethod: 'automatic' });
    await expect(learning.publishAssignment(admin, x.room.id, noChallenge.row.id)).rejects.toMatchObject({ response: { code: 'EVALUATION_NOT_CONFIGURED' } });
    expect(await stored(noChallenge.delivery.id)).toMatchObject({ status: 'draft', published_by: null });

    const failureOnly = await assignment(x, { challengeId: (await challenge('failure')).id, gradingMethod: 'automatic' });
    await expect(learning.publishAssignment(admin, x.room.id, failureOnly.row.id)).rejects.toMatchObject({ response: { code: 'CHALLENGE_HAS_NO_EVALUATION' } });
    expect(await stored(failureOnly.delivery.id)).toMatchObject({ status: 'draft' });

    const automatic = await assignment(x, { challengeId: (await challenge('success')).id, gradingMethod: 'automatic' });
    await expect(learning.publishAssignment(admin, x.room.id, automatic.row.id)).resolves.toMatchObject({ status: 'published', challenge_title: 'Reach target' });
    const manual = await assignment(x, { gradingMethod: 'manual' });
    await expect(learning.publishAssignment(admin, x.room.id, manual.row.id)).resolves.toMatchObject({ status: 'published' });
  });

  it('lets a draft hold automatic grading but keeps a delivered manual assignment gradeable', async () => {
    const x = await createWorld(db); const admin = await createSystemAdmin(db);
    const draft = await assignment(x);
    await expect(config.updateAcademic(admin, x.room.id, draft.row.id, { gradingMethod: 'automatic' })).resolves.toBeDefined();
    const delivered = await assignment(x, { gradingMethod: 'manual', status: 'published' });
    await expect(config.updateAcademic(admin, x.room.id, delivered.row.id, { gradingMethod: 'automatic' })).rejects.toMatchObject({ response: { code: 'EVALUATION_NOT_CONFIGURED' } });
    expect((await db.learning_assignments.findUniqueOrThrow({ where: { id: delivered.row.id } })).grading_method).toBe('manual');
  });

  async function submitted() {
    const x = await createWorld(db); const teacher = await createSystemAdmin(db);
    const ch = await challenge('success');
    const work = await assignment(x, { challengeId: ch.id, status: 'published' });
    const s = await createStudent(db, x);
    await joinClassroom(db, s, x.room.id); await enrollments.synchronizeClassroom(x.room.id);
    const student = { authUserId: 'a', vistaUserId: s.user.id, email: 's@test', status: 'active', systemRoleCodes: [], systemPermissions: [],
      memberships: [{ id: s.membership.id, organizationId: x.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }] } as never;
    const open = async () => {
      const attempt = await learning.startAttempt(student, work.delivery.id) as { id: string };
      const created = await programming.createProgram(student, attempt.id, { title: 'P', workspaceJson: { blocks: [{ type: 'robot_wait' }] }, robotProgram: program });
      const version = await programming.createVersion(student, created.id, { changeSummary: 'v' });
      return { attempt, program: created, version };
    };
    return { x, teacher, student, s, work, open };
  }

  it('lists one row per submission with its challenge title and its own attempt', async () => {
    const f = await submitted();
    const ids: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const opened = await f.open();
      await programming.submit(f.student, opened.attempt.id, { programVersionId: opened.version.id });
      ids.push(opened.attempt.id);
    }
    const rows = await assessment.classroomSubmissions(f.teacher, f.x.room.id) as Array<{ id: string; attempt_id: string; attempt_number: number; challenge_title: string }>;
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.id)).size).toBe(2);
    expect(rows.map((row) => row.challenge_title)).toEqual(['Reach target', 'Reach target']);
    for (const row of rows) {
      const detail = await assessment.instructorSubmission(f.teacher, row.id);
      expect(detail).toMatchObject({ challenge_title: 'Reach target', attempt: { id: ids[row.attempt_number - 1], attemptNumber: row.attempt_number } });
    }
  });

  it('does not attach an attempt to a legacy submission that has no attempt_id', async () => {
    const f = await submitted();
    const opened = await f.open();
    // only reachable for pre-D03 data: the guard trigger refuses new final rows without attempt_id
    const legacy = await db.learning_submissions.create({ data: { assignment_id: f.work.row.id, learner_user_id: f.s.user.id, program_id: opened.program.id, program_version_id: opened.version.id, status: 'draft' } });
    await db.learning_submissions.update({ where: { id: legacy.id }, data: { status: 'submitted', submitted_at: new Date() } });
    expect(await assessment.instructorSubmission(f.teacher, legacy.id)).toMatchObject({ attempt: null });
  });

  it('returns the reflections of that submission to the reviewer (F03)', async () => {
    const f = await submitted();
    const opened = await f.open();
    await programming.submit(f.student, opened.attempt.id, { programVersionId: opened.version.id, reflection: 'At submit.' });
    const row = await db.learning_submissions.findFirstOrThrow({ where: { attempt_id: opened.attempt.id } });
    expect(await assessment.instructorSubmission(f.teacher, row.id)).toMatchObject({ submittedReflection: 'At submit.', submissionReflections: [] });
    await db.learning_reflections.create({ data: { submission_id: row.id, learner_user_id: f.s.user.id, prompt_key: 'k', prompt_text: 'What changed?', response_text: 'The wait.' } });
    expect(await assessment.instructorSubmission(f.teacher, row.id)).toMatchObject({ submissionReflections: [{ experimentId: null, promptText: 'What changed?', responseText: 'The wait.' }] });
  });
});
