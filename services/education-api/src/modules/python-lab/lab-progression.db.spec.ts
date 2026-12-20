import { randomUUID } from 'node:crypto';
import { createDb, createStudent, createSystemAdmin, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { ActivityProgressService } from '../learning/activity-progress.service';
import { AssessmentService } from '../learning/assessment.service';
import { EnrollmentDeliveryService } from '../learning/enrollment-delivery.service';
import { LearningScopeService } from '../learning/learning-scope.service';
import { LearningService } from '../learning/learning.service';
import { ProgrammingService } from '../learning/programming.service';
import { ProgressionService } from '../learning/progression.service';
import { QuestionBankService } from '../learning/question-bank.service';
import { PythonLabSubmissionService } from './python-lab-submission.service';
import { PythonLabService } from './python-lab.service';

const hex = (c: string) => c.repeat(64);
const plan = { schema: 'vista.so101-plan', schemaVersion: '1.0', steps: [{ op: 'home' }, { op: 'move_joint', joint: 'shoulder_pan', degrees: 30, duration_s: 2 }] };
const simulation = (pan: number) => ({ engine: 'mujoco', ok: true, modelSha256: hex('a'), stateDigest: hex('b'), mjSteps: 1200, simTime: 5, duration_s: 5, collisions: [], finalPose: { shoulder_pan: pan, shoulder_lift: 0, elbow_flex: 0, wrist_flex: 0, wrist_roll: 0 } });
const criteria = { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } } };
const content = { version: 1, blocks: [{ type: 'paragraph', text: 'x' }], mediaIds: [] };

/** Real PostgreSQL, real services: what completes a practice (R1), a module (R2), what may be handed in (R3) and when it is re-checked (R4/R5). */
describeDb('real PostgreSQL Lab progression', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let progression: ProgressionService; let activities: ActivityProgressService; let learning: LearningService; let lab: PythonLabService;
  let submission: PythonLabSubmissionService; let before: PythonLabSubmissionService; let assessment: AssessmentService; let bank: QuestionBankService; let enrollments: EnrollmentDeliveryService;
  let programming: ProgrammingService;

  beforeAll(async () => {
    await db.$connect();
    const scope = new LearningScopeService(db as never);
    enrollments = new EnrollmentDeliveryService(db as never);
    progression = new ProgressionService(db as never, scope);
    activities = new ActivityProgressService(db as never, progression);
    learning = new LearningService(db as never, scope, progression, enrollments);
    programming = new ProgrammingService(db as never, scope);
    lab = new PythonLabService(db as never, progression);
    submission = new PythonLabSubmissionService(db as never, learning, programming, progression);
    before = new PythonLabSubmissionService(db as never, learning, programming); // no progression: how a hand-in was stored before this rule existed
    assessment = new AssessmentService(db as never, scope, undefined, undefined, progression);
    bank = new QuestionBankService(db as never);
  });
  afterAll(async () => { await db.$disconnect(); });

  async function world() {
    const teacher = await createSystemAdmin(db);
    const x = await createWorld(db); // module 1 with one published, required reading activity
    const section = await db.learning_sections.findFirstOrThrow({ where: { lesson_id: x.lesson.id } });
    const reading = await db.learning_activities.findFirstOrThrow({ where: { section_id: section.id } });
    const second = await db.learning_lessons.create({ data: { course_id: x.course.id, title: 'L2', ordinal: 2 } });
    await db.learning_lesson_prerequisites.create({ data: { lesson_id: second.id, prerequisite_lesson_id: x.lesson.id, required: true } });
    const s = await createStudent(db, x);
    await joinClassroom(db, s, x.room.id);
    await enrollments.synchronizeClassroom(x.room.id);
    const student = { authUserId: 'a', vistaUserId: s.user.id, email: 's@test', status: 'active', systemRoleCodes: [], systemPermissions: [],
      memberships: [{ id: s.membership.id, organizationId: x.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }] } as never;
    const [dev] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,created_by_user_id) VALUES(${x.org.id}::uuid,${`edge-${randomUUID().slice(0, 6)}`},'edge_runtime','pending',${teacher.vistaUserId}::uuid) RETURNING id`;
    const device = { id: dev!.id, organizationId: x.org.id, name: 'edge', deviceKind: 'edge_runtime', robotId: null } as never;
    return { teacher, x, section, reading, second, student, studentId: s.user.id, device };
  }
  type W = Awaited<ReturnType<typeof world>>;

  /** A course template, the module activity pointing at it, and the classroom copy the instructor hands out. */
  async function labPractice(w: W, o: { grading: 'automatic' | 'manual' | 'mixed'; passScore?: number; criteria?: boolean; lessonId?: string; sectionId?: string; ordinal?: number }) {
    const lessonId = o.lessonId ?? w.x.lesson.id;
    const template = await db.learning_assignments.create({ data: { lesson_id: lessonId, title: `Template ${randomUUID().slice(0, 6)}`, instructions: 'go',
      constraints: { language: 'python', ...(o.criteria === false ? {} : { simulationCriteria: criteria }) }, grading_method: o.grading, pass_score: o.passScore ?? null } as never });
    await db.$executeRaw`INSERT INTO public.learning_rubric_criteria(assignment_id,ordinal,title,max_points) VALUES(${template.id}::uuid,1,'Result',10)`;
    const activity = await db.learning_activities.create({ data: { section_id: o.sectionId ?? w.section.id, title: 'Lab', type: 'guided_practice', ordinal: o.ordinal ?? 2, status: 'published', required: true, content_ref: { kind: 'assignment', id: template.id }, content } });
    const created = await learning.createAssignment(w.teacher, w.x.room.id, { lessonId, title: 'Class lab', instructions: 'go', language: 'python', templateAssignmentId: template.id } as never) as { id?: string; assignment_id?: string };
    const copy = await db.learning_assignments.findFirstOrThrow({ where: { lesson_id: lessonId, classroom_authored: true, constraints: { path: ['templateId'], equals: template.id } } });
    await learning.publishAssignment(w.teacher, w.x.room.id, copy.id);
    const delivery = await db.learning_classroom_assignments.findFirstOrThrow({ where: { assignment_id: copy.id, classroom_id: w.x.room.id } });
    expect(created).toBeDefined();
    return { template, activity, copy, delivery };
  }

  /** The student runs, the Edge claims and reports, the server evaluates. */
  async function run(w: W, classroomAssignmentId: string, pan: number, source = 'robot.home()') {
    const job = await lab.create(w.student, { organizationId: w.x.org.id, source, idempotencyKey: `k-${randomUUID()}`, classroomId: w.x.room.id, classroomAssignmentId }) as { id: string };
    expect((await lab.claim(w.device) as { id: string }).id).toBe(job.id);
    await lab.result(w.device, job.id, { status: 'completed', plan, simulation: simulation(pan), stdout: '' } as never);
    return job.id;
  }
  const handIn = (w: W, jobId: string, classroomAssignmentId: string, service = submission) =>
    service.submit(w.student, jobId, { classroomAssignmentId }) as unknown as Promise<{ attemptId: string; autoGraded?: boolean; alreadySubmitted: boolean }>;
  async function release(w: W, attemptId: string, copyId: string, points: number, service = assessment) {
    const submitted = await db.learning_submissions.findFirstOrThrow({ where: { attempt_id: attemptId } });
    const [criterion] = await db.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.learning_rubric_criteria WHERE assignment_id=${copyId}::uuid`;
    await service.assess(w.teacher, submitted.id, { scores: [{ criterionId: criterion!.id, awardedPoints: points }] } as never);
    await service.releaseAttempt(w.teacher, attemptId);
  }
  /** A published quiz activity in module 1, delivered to the classroom. */
  async function quizPractice(w: W) {
    const objective = await db.learning_objectives.create({ data: { lesson_id: w.x.lesson.id, code: `O-${w.x.suffix}`, description: 'Obj' } });
    const quiz = await bank.createQuizAssignment(w.teacher, w.x.lesson.id, 'Quiz A', 'go', 60);
    const q = await bank.createQuestion(w.teacher, { courseId: w.x.course.id, lessonId: w.x.lesson.id, code: `Q-${w.x.suffix}` } as never);
    const v = await bank.createVersion(w.teacher, q.id, { type: 'single_choice', difficulty: 'easy', cognitiveLevel: 'understand', stem: 'S', options: [{ id: 'a', text: 'Yes' }, { id: 'b', text: 'No' }], answerKey: ['a'], explanation: 'because' } as never);
    await bank.mapObjectives(w.teacher, v.id, { objectiveIds: [objective.id] } as never);
    await bank.submitReview(w.teacher, v.id); await bank.publish(w.teacher, v.id);
    await bank.addToAssignment(w.teacher, quiz.id, { questionVersionId: v.id, ordinal: 1, points: 1 } as never);
    await db.learning_activities.create({ data: { section_id: w.section.id, title: 'Quiz', type: 'knowledge_check', ordinal: 9, status: 'published', required: true, content_ref: { kind: 'assignment', id: quiz.id }, content } });
    const delivery = await learning.createQuizDelivery(w.teacher, w.x.room.id, { canonicalAssignmentId: quiz.id } as never) as { id: string };
    await learning.publishAssignment(w.teacher, w.x.room.id, quiz.id);
    return { quiz, delivery, v };
  }
  const read = (w: W) => activities.completeSelfReport(w.student, w.reading.id);
  const path = async (w: W) => { const p = await progression.coursePath(w.student, w.x.course.id); return { percent: p.progressPercent, statuses: p.lessons.map((l) => l.status) }; };
  const stored = async (w: W, lessonId = w.x.lesson.id) => (await db.learning_lesson_progress.findMany({ where: { learner_user_id: w.studentId, lesson_id: lessonId } }))[0]?.status ?? 'not_started';
  const ticked = async (w: W, activityId: string) => (await activities.courseProgress(w.student, w.x.course.id)).activities.find((a) => a.activityId === activityId)!.status;

  it('a, c: reading + automatic Lab: a PASS hand-in marks itself, completes the module and unlocks the next one', async () => {
    const w = await world();
    const p = await labPractice(w, { grading: 'automatic', passScore: 7 });
    expect(p.copy).toMatchObject({ grading_method: null, pass_score: null }); // the copy does not carry them: they are read from the template
    await read(w);
    expect(await path(w)).toEqual({ percent: 0, statuses: ['current', 'locked'] });
    const sent = await handIn(w, await run(w, p.delivery.id, 30), p.delivery.id);
    expect(sent.autoGraded).toBe(true);
    expect(await stored(w)).toBe('completed'); // completed by the hand-in itself, before any page is opened
    const attempt = await db.learning_assignment_attempts.findUniqueOrThrow({ where: { id: sent.attemptId } });
    expect({ status: attempt.status, score: Number(attempt.score), origin: attempt.grading_release_origin, released: attempt.grading_released_at !== null })
      .toEqual({ status: 'evaluated', score: 100, origin: 'system_auto', released: true });
    expect(await ticked(w, p.activity.id)).toBe('completed');
    expect(await path(w)).toEqual({ percent: 50, statuses: ['completed', 'current'] });
    // the same program again is still the same work: no second attempt
    expect(await handIn(w, await run(w, p.delivery.id, 30), p.delivery.id)).toMatchObject({ attemptId: sent.attemptId, alreadySubmitted: true });
  });

  it.each(['automatic', 'manual'] as const)('k: a second run of the same program shows the existing hand-in on its own job (%s)', async (grading) => {
    const w = await world();
    const p = await labPractice(w, { grading });
    const first = await run(w, p.delivery.id, 30);
    const sent = await handIn(w, first, p.delivery.id);
    const second = await run(w, p.delivery.id, 30);
    const again = await handIn(w, second, p.delivery.id);
    expect(again).toMatchObject({ attemptId: sent.attemptId, alreadySubmitted: true });
    // the page reads the job: it must say Submitted, not submission = null
    const linked = (await lab.getMine(w.student, second) as { submission: { attemptId?: string; autoGraded?: boolean } | null }).submission;
    expect(linked).toMatchObject({ attemptId: sent.attemptId, state: 'submitted' });
    expect(Boolean(linked!.autoGraded)).toBe(grading === 'automatic');
    expect(await db.learning_assignment_attempts.count({ where: { learner_user_id: w.studentId } })).toBe(1);
    // replaying the same job keeps the same link
    expect(await handIn(w, second, p.delivery.id)).toMatchObject({ attemptId: sent.attemptId, alreadySubmitted: true });
  });

  it('b: a mixed Lab waits for the released grade; below the pass score it stays open, at or above it the module completes', async () => {
    const w = await world();
    await db.learning_lesson_prerequisites.updateMany({ where: { lesson_id: w.second.id }, data: { minimum_score: 50 } });
    const p = await labPractice(w, { grading: 'mixed', passScore: 6 });
    await read(w);
    const first = await handIn(w, await run(w, p.delivery.id, 30), p.delivery.id);
    expect(first.autoGraded).toBeUndefined();
    expect(await ticked(w, p.activity.id)).toBe('not_started');
    expect(await path(w)).toEqual({ percent: 0, statuses: ['current', 'locked'] });
    await release(w, first.attemptId, p.copy.id, 4); // 40 % < 60 %
    expect(await ticked(w, p.activity.id)).toBe('not_started');
    expect(await stored(w)).not.toBe('completed');
    const second = await handIn(w, await run(w, p.delivery.id, 30, 'robot.home()\nrobot.wait(1)'), p.delivery.id);
    expect(second.attemptId).not.toBe(first.attemptId);
    await release(w, second.attemptId, p.copy.id, 8); // 80 %
    expect(await stored(w)).toBe('completed'); // completed by the release itself
    expect(await ticked(w, p.activity.id)).toBe('completed');
    expect(await path(w)).toEqual({ percent: 50, statuses: ['completed', 'current'] }); // the minimum score reads the rubric %
    expect(Number((await db.learning_assignment_attempts.findUniqueOrThrow({ where: { id: second.attemptId } })).score ?? 0)).toBe(0); // nothing is written into attempt.score
  });

  it('b: a released grade under the next module\'s minimum score keeps that module locked', async () => {
    const w = await world();
    await db.learning_lesson_prerequisites.updateMany({ where: { lesson_id: w.second.id }, data: { minimum_score: 90 } });
    const p = await labPractice(w, { grading: 'manual', passScore: 6 });
    await read(w);
    const sent = await handIn(w, await run(w, p.delivery.id, 30), p.delivery.id);
    await release(w, sent.attemptId, p.copy.id, 8);
    expect(await path(w)).toEqual({ percent: 50, statuses: ['completed', 'locked'] });
  });

  it('d: a FAIL run is refused when the assignment has criteria; without criteria a completed run is handed in as before', async () => {
    const w = await world();
    const p = await labPractice(w, { grading: 'automatic' });
    const failed = await run(w, p.delivery.id, 0);
    await expect(handIn(w, failed, p.delivery.id)).rejects.toMatchObject({ response: { code: 'SIMULATION_NOT_PASSED' } });
    expect(await db.learning_assignment_attempts.count({ where: { learner_user_id: w.studentId } })).toBe(0);
    const open = await labPractice(w, { grading: 'automatic', criteria: false, ordinal: 3 });
    const sent = await handIn(w, await run(w, open.delivery.id, 0), open.delivery.id);
    expect(sent.autoGraded).toBeUndefined(); // nothing was checked, so nothing marks itself
    expect((await db.learning_assignment_attempts.findUniqueOrThrow({ where: { id: sent.attemptId } })).status).toBe('submitted');
  });

  it('e: a module with a quiz and a reading still needs both, in either order', async () => {
    for (const quizFirst of [false, true]) {
      const w = await world();
      const { delivery, v } = await quizPractice(w);
      const take = async () => {
        const attempt = await learning.startAttempt(w.student, delivery.id) as { id: string };
        return progression.submitKnowledgeCheck(w.student, attempt.id, { answers: [{ questionId: v.id, optionId: 'a' }] } as never);
      };
      if (quizFirst) { expect((await take()).completedLessonId).toBeNull(); expect(await stored(w)).toBe('in_progress'); await read(w); }
      else { await read(w); expect(await stored(w)).toBe('not_started'); expect((await take()).completedLessonId).toBe(w.x.lesson.id); }
      expect(await stored(w)).toBe('completed');
    }
  });

  it('f: a module without a quiz completes on its required activities; one without any required activity never does', async () => {
    const w = await world();
    await read(w);
    expect(await stored(w)).toBe('completed');
    expect(await path(w)).toEqual({ percent: 50, statuses: ['completed', 'current'] }); // module 2 has no activity: it stays open
    expect(await stored(w, w.second.id)).toBe('not_started');
  });

  it('g: work finished before the rule existed is picked up when the course path is opened', async () => {
    const w = await world();
    const p = await labPractice(w, { grading: 'automatic' });
    const sent = await handIn(w, await run(w, p.delivery.id, 30), p.delivery.id, before);
    await db.learning_activity_progress.create({ data: { learner_user_id: w.studentId, lesson_id: w.x.lesson.id, activity_id: w.reading.id, activity_definition_id: w.reading.id, status: 'completed', completion_method: 'self_report', completed_at: new Date() } });
    expect(await stored(w)).toBe('not_started');
    expect((await db.learning_assignment_attempts.findUniqueOrThrow({ where: { id: sent.attemptId } })).status).toBe('submitted');
    expect(await path(w)).toEqual({ percent: 50, statuses: ['completed', 'current'] });
    const attempt = await db.learning_assignment_attempts.findUniqueOrThrow({ where: { id: sent.attemptId } });
    expect({ status: attempt.status, score: Number(attempt.score), origin: attempt.grading_release_origin }).toEqual({ status: 'evaluated', score: 100, origin: 'system_auto' });
  });

  const module1 = async (w: W) => (await learning.lesson(w.student, w.x.lesson.id)) as unknown as {
    assignment: { id: string; classroomAssignmentId: string } | null;
    assignments: Array<{ id: string; classroomAssignmentId: string; templateId: string | null; language: string | null; maxAttempts: number | null; submittedCount: number; attemptsLeft: number | null;
      pendingReview: boolean; completed: boolean; completedAt: Date | null; latestAttempt: { id: string; released: boolean } | null; result: { percent: number | null; points: number | null; maxPoints: number | null; autoGraded: boolean } | null }>;
  };
  const byTemplate = async (w: W, templateId: string) => (await module1(w)).assignments.find((a) => a.templateId === templateId)!;

  it('h: two Labs of one module keep their own delivery, attempts and completion, whichever was handed out first', async () => {
    for (const secondFirst of [false, true]) {
      const w = await world();
      const make = (ordinal: number) => labPractice(w, { grading: 'automatic', ordinal });
      const a = secondFirst ? undefined : await make(2);
      const b = await make(3);
      const one = a ?? await make(2);
      const before = await module1(w);
      expect(before.assignments).toHaveLength(2);
      expect((await byTemplate(w, one.template.id)).classroomAssignmentId).toBe(one.delivery.id);
      expect((await byTemplate(w, b.template.id)).classroomAssignmentId).toBe(b.delivery.id);
      await handIn(w, await run(w, one.delivery.id, 30), one.delivery.id);
      expect(await byTemplate(w, one.template.id)).toMatchObject({ language: 'python', submittedCount: 1, completed: true, pendingReview: false, result: { percent: 100, autoGraded: true } });
      expect(await byTemplate(w, b.template.id)).toMatchObject({ submittedCount: 0, completed: false, completedAt: null, latestAttempt: null, result: null });
    }
  });

  it('h: a quiz and a Lab are both listed, the headline assignment stays the quiz, and a one-practice module is unchanged', async () => {
    const w = await world();
    const p = await labPractice(w, { grading: 'manual' });
    const only = await module1(w);
    expect(only.assignments).toHaveLength(1);
    expect(only.assignment).toMatchObject({ id: p.copy.id, classroomAssignmentId: p.delivery.id });
    const { quiz } = await quizPractice(w);
    const both = await module1(w);
    expect(both.assignment!.id).toBe(quiz.id);
    expect(both.assignments.map((a) => a.id).sort()).toEqual([quiz.id, p.copy.id].sort());
  });

  it('i: a later, weaker attempt never removes completion, the best released grade or the next module', async () => {
    const w = await world();
    await db.learning_lesson_prerequisites.updateMany({ where: { lesson_id: w.second.id }, data: { minimum_score: 50 } });
    const p = await labPractice(w, { grading: 'mixed', passScore: 6 });
    await read(w);
    const first = await handIn(w, await run(w, p.delivery.id, 30), p.delivery.id);
    await release(w, first.attemptId, p.copy.id, 8);
    // Identical code after a release is a new attempt, not a replay of the graded one.
    const second = await handIn(w, await run(w, p.delivery.id, 30), p.delivery.id);
    expect(second.attemptId).not.toBe(first.attemptId);
    expect(await byTemplate(w, p.template.id)).toMatchObject({ pendingReview: true, completed: true, result: { points: 8, maxPoints: 10, percent: 80 } }); // the unreleased one shows nothing
    await release(w, second.attemptId, p.copy.id, 2);
    expect(await byTemplate(w, p.template.id)).toMatchObject({ submittedCount: 2, completed: true, result: { points: 8, percent: 80 } });
    expect(await ticked(w, p.activity.id)).toBe('completed');
    expect(await path(w)).toEqual({ percent: 50, statuses: ['completed', 'current'] });
  });

  it('j: a hand-in is refused while one waits for the instructor, and once every attempt is used', async () => {
    const w = await world();
    const p = await labPractice(w, { grading: 'manual', passScore: 6 });
    await db.learning_classroom_assignments.update({ where: { id: p.delivery.id }, data: { max_attempts: 2 } });
    const first = await handIn(w, await run(w, p.delivery.id, 30), p.delivery.id);
    expect(await byTemplate(w, p.template.id)).toMatchObject({ pendingReview: true, attemptsLeft: 1, completed: false, result: null });
    const changed = await run(w, p.delivery.id, 30, 'robot.home()\nrobot.wait(1)');
    await expect(handIn(w, changed, p.delivery.id)).rejects.toMatchObject({ response: { code: 'SUBMISSION_PENDING_REVIEW' } });
    expect(await db.learning_assignment_attempts.count({ where: { learner_user_id: w.studentId } })).toBe(1);
    expect((await handIn(w, await run(w, p.delivery.id, 30), p.delivery.id)).alreadySubmitted).toBe(true); // the same work, still waiting
    await release(w, first.attemptId, p.copy.id, 4);
    const second = await handIn(w, changed, p.delivery.id); // the refused run can be handed in once the first is assessed
    await release(w, second.attemptId, p.copy.id, 4);
    await expect(handIn(w, await run(w, p.delivery.id, 30, 'robot.home()\nrobot.wait(2)'), p.delivery.id)).rejects.toMatchObject({ response: { code: 'ATTEMPT_LIMIT_REACHED' } });
    expect(await byTemplate(w, p.template.id)).toMatchObject({ pendingReview: false, attemptsLeft: 0, maxAttempts: 2, completed: false, result: { points: 4, maxPoints: 10 } });
  });
});
