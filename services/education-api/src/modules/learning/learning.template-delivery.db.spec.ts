import { randomUUID } from 'node:crypto';
import { createDb, createClassroom, createStudent, createWorld, describeDb, joinClassroom, publishDeliverableLesson, type Db, type World } from './db-test-support';
import { EnrollmentDeliveryService } from './enrollment-delivery.service';
import { LearningScopeService } from './learning-scope.service';
import { LearningService } from './learning.service';
import { ProgressionService } from './progression.service';

/**
 * Real PostgreSQL checks for PR-W4B (Blockly and Python practical templates in deliveryOptions and createAssignment).
 * The SQL here is the production SQL: nothing is mocked. Runs only against the disposable loopback database (see db-test-support).
 */
const start = (...body: Array<Record<string, unknown>>) => ({ blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 0, y: 0, ...(body.length ? { next: { block: body[0] } } : {}) }] } });
const workspace = start({ type: 'so101_home', next: { block: { type: 'so101_move_joint', fields: { JOINT: 'shoulder_pan', ANGLE: 30, SECONDS: 2 } } } });
const criteria = { version: 1, requiredOps: ['home'], endsAtHome: true, maxDurationS: 30 };

describeDb('real PostgreSQL practical template delivery (W4B)', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let learning: LearningService;
  beforeAll(async () => {
    await db.$connect();
    const scope = new LearningScopeService(db as never);
    learning = new LearningService(db as never, scope, new ProgressionService(db as never, scope), new EnrollmentDeliveryService(db as never));
  });
  afterAll(async () => { await db.$disconnect(); });

  const asUser = (id: string, memberships: unknown[] = []) => ({ authUserId: 'a', vistaUserId: id, email: 'u@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships }) as never;
  const template = (lessonId: string, title: string, constraints: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    db.learning_assignments.create({ data: { lesson_id: lessonId, title, instructions: `${title} instructions`, constraints: constraints as never, classroom_authored: false, ...extra } as never });

  async function fixture() {
    const x: World = await createWorld(db);
    // A second module in the same course, and a third without any template.
    const lesson2 = await db.learning_lessons.create({ data: { course_id: x.course.id, title: 'L2', ordinal: 2 } });
    await publishDeliverableLesson(db, lesson2.id);
    const lesson3 = await db.learning_lessons.create({ data: { course_id: x.course.id, title: 'L3-empty', ordinal: 3 } });
    await publishDeliverableLesson(db, lesson3.id);

    const permission = await db.permissions.upsert({ where: { code: 'learning.delivery.manage' }, create: { code: 'learning.delivery.manage' }, update: {} });
    const role = await db.roles.create({ data: { code: `inst-${x.suffix}`, name: 'Instructor', scope: 'organization' } });
    await db.role_permissions.create({ data: { role_id: role.id, permission_id: permission.id } });
    const teacher = await db.users.create({ data: { full_name: 'T', signup_method: 'admin_created', status: 'active' } });
    const membership = await db.memberships.create({ data: { user_id: teacher.id, organization_id: x.org.id, role_id: role.id, status: 'active' } });
    await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: teacher.id, membership_id: membership.id, classroom_role: 'teacher', status: 'active' } });

    // Templates of module 1, created in this order.
    const py = await template(x.lesson.id, 'Py joint', { language: 'python', starterCode: 'robot.home()\n', simulationCriteria: criteria, hints: ['h1', 'h2', 'h3'], hintsEnabled: true }, { learning_objectives: ['Use move_joint', 7, 'End at Home'] });
    await db.learning_rubric_criteria.create({ data: { assignment_id: py.id, title: 'Sequence', max_points: 6, ordinal: 1 } });
    await db.learning_rubric_criteria.create({ data: { assignment_id: py.id, title: 'Safety', max_points: 4, ordinal: 2 } });
    const bl = await template(x.lesson.id, 'Blockly wave', { language: 'blockly', starterWorkspace: workspace, simulationCriteria: criteria }, { learning_objectives: ['Order blocks'] });
    await db.learning_rubric_criteria.create({ data: { assignment_id: bl.id, title: 'Wave', max_points: 10, ordinal: 1 } });
    // Things that must never be offered as a practical template.
    const quiz = await template(x.lesson.id, 'Quiz', { kind: 'knowledge_check', language: 'python' });
    const copy = await template(x.lesson.id, 'Classroom copy', { language: 'python', starterCode: 'robot.home()\n' }, { classroom_authored: true });
    const challenge = await db.learning_challenges.create({ data: { title: `Ch ${x.suffix}` } });
    const challengeBound = await template(x.lesson.id, 'Challenge bound', { language: 'blockly' }, { challenge_id: challenge.id });
    const other = await template(x.lesson.id, 'Other language', { language: 'c' });
    const noLanguage = await template(x.lesson.id, 'No language', {});
    const py2 = await template(lesson2.id, 'Module 2 py', { language: 'python', starterCode: 'robot.home()\n' });

    // Another tenant with its own module, template and classroom.
    const y: World = await createWorld(db);
    const foreign = await template(y.lesson.id, 'Foreign blockly', { language: 'blockly', starterWorkspace: workspace, simulationCriteria: criteria });

    const user = asUser(teacher.id);
    return { x, y, lesson2, lesson3, teacher, user, py, bl, quiz, copy, challengeBound, other, noLanguage, py2, foreign };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const optionFor = async (f: Fixture, lessonId: string) => {
    const options = await learning.deliveryOptions(f.user, f.x.room.id) as Array<Record<string, any>>;
    return options.find((o) => o.lesson_id === lessonId);
  };
  const countAssignments = (lessonId: string) => db.learning_assignments.count({ where: { lesson_id: lessonId } });
  const stored = async (assignmentId: string) => (await db.learning_assignments.findUnique({ where: { id: assignmentId } }))!;

  it('executes the deliveryOptions SQL on PostgreSQL and lists every Blockly and Python template of a module in creation order', async () => {
    const f = await fixture();
    const o1 = (await optionFor(f, f.x.lesson.id))!;
    expect(o1.practical_templates.map((t: any) => [t.id, t.language])).toEqual([[f.py.id, 'python'], [f.bl.id, 'blockly']]);
    const [py, bl] = o1.practical_templates;
    expect(py).toMatchObject({ title: 'Py joint', instructions: 'Py joint instructions', starterCode: 'robot.home()\n', simulationCriteria: criteria, hints: ['h1', 'h2', 'h3'], hintsEnabled: true });
    expect(py.rubric).toEqual([expect.objectContaining({ title: 'Sequence', maxPoints: 6 }), expect.objectContaining({ title: 'Safety', maxPoints: 4 })]);
    expect(bl).toMatchObject({ starterWorkspace: workspace, simulationCriteria: criteria, starterCode: null });
    expect(bl.objectives).toEqual(['Order blocks']);
  });

  it('returns exactly one template for a module with one, and an empty list for a module with none', async () => {
    const f = await fixture();
    expect((await optionFor(f, f.lesson2.id))!.practical_templates.map((t: any) => t.id)).toEqual([f.py2.id]);
    expect((await optionFor(f, f.lesson3.id))!.practical_templates).toEqual([]);
  });

  it('never offers a quiz, a classroom copy, a challenge assignment, a template without Blockly/Python or another tenant\'s template', async () => {
    const f = await fixture();
    const ids = (await learning.deliveryOptions(f.user, f.x.room.id) as Array<Record<string, any>>).flatMap((o) => o.practical_templates.map((t: any) => t.id));
    for (const hidden of [f.quiz.id, f.copy.id, f.challengeBound.id, f.other.id, f.noLanguage.id, f.foreign.id]) expect(ids).not.toContain(hidden);
    expect(ids.sort()).toEqual([f.py.id, f.bl.id, f.py2.id].sort());
  });

  it('keeps the legacy single practical_template field working', async () => {
    const f = await fixture();
    const o1 = (await optionFor(f, f.x.lesson.id))!;
    expect('practical_template' in o1).toBe(true);
  });

  it('creates a draft from a Blockly template: starter workspace, criteria, objectives and rubric are copied; the language comes from the template', async () => {
    const f = await fixture();
    const delivery = await learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'My wave', templateAssignmentId: f.bl.id } as never) as Record<string, any>;
    expect(delivery.status).toBe('draft');
    const row = await stored(delivery.assignment_id);
    expect(row).toMatchObject({ classroom_authored: true, lesson_id: f.x.lesson.id, title: 'My wave', learning_objectives: ['Order blocks'] });
    expect(row.constraints).toEqual({ language: 'blockly', starterWorkspace: workspace, simulationCriteria: criteria, templateId: f.bl.id });
    const rubric = await db.learning_rubric_criteria.findMany({ where: { assignment_id: row.id } });
    expect(rubric.map((r) => r.title)).toEqual(['Wave']);
    // The template itself is untouched.
    expect((await stored(f.bl.id)).classroom_authored).toBe(false);
  });

  it('creates a draft from a Python template with starter code, criteria, hints and only the text objectives', async () => {
    const f = await fixture();
    const delivery = await learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'P', templateAssignmentId: f.py.id, language: 'python' } as never) as Record<string, any>;
    const row = await stored(delivery.assignment_id);
    expect(row.constraints).toEqual({ language: 'python', starterCode: 'robot.home()\n', simulationCriteria: criteria, templateId: f.py.id, hints: ['h1', 'h2', 'h3'], hintsEnabled: true });
    expect(row.learning_objectives).toEqual(['Use move_joint', 'End at Home']);
    expect((await db.learning_rubric_criteria.findMany({ where: { assignment_id: row.id }, orderBy: { ordinal: 'asc' } })).map((r) => r.title)).toEqual(['Sequence', 'Safety']);
  });

  it('lets what the instructor sends win over the template, and still inherits what was not sent', async () => {
    const f = await fixture();
    const mine = start({ type: 'so101_home' });
    const delivery = await learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'Mine', templateAssignmentId: f.bl.id, starterWorkspace: mine } as never) as Record<string, any>;
    const row = await stored(delivery.assignment_id);
    expect(row.constraints).toMatchObject({ starterWorkspace: mine, simulationCriteria: criteria });
    const second = await learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'Mine py', templateAssignmentId: f.py.id, simulationCriteria: { version: 1, endsAtHome: false }, starterCode: 'robot.home()\nrobot.wait(1)\n' } as never) as Record<string, any>;
    expect((await stored(second.assignment_id)).constraints).toMatchObject({ simulationCriteria: { version: 1, endsAtHome: false }, starterCode: 'robot.home()\nrobot.wait(1)\n' });
  });

  it('rejects a template of the other language and writes nothing', async () => {
    const f = await fixture();
    const before = await countAssignments(f.x.lesson.id);
    await expect(learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'x', templateAssignmentId: f.bl.id, language: 'python' } as never)).rejects.toMatchObject({ response: { code: 'TEMPLATE_LANGUAGE_MISMATCH' } });
    expect(await countAssignments(f.x.lesson.id)).toBe(before);
  });

  it('fails closed on a template whose stored starter or criteria is invalid, and writes nothing', async () => {
    const f = await fixture();
    const brokenWorkspace = await template(f.x.lesson.id, 'Broken ws', { language: 'blockly', starterWorkspace: { foo: 1 } });
    const brokenCriteria = await template(f.x.lesson.id, 'Broken criteria', { language: 'python', simulationCriteria: { version: 1, finalPose: { shoulder_pan: { target: 400, tolerance: 5 } } } });
    const before = await countAssignments(f.x.lesson.id);
    for (const broken of [brokenWorkspace, brokenCriteria]) {
      await expect(learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'x', templateAssignmentId: broken.id } as never)).rejects.toMatchObject({ response: { code: 'TEMPLATE_CONTENT_INVALID' } });
    }
    expect(await countAssignments(f.x.lesson.id)).toBe(before);
  });

  it('does not accept a template of another module of the same course', async () => {
    const f = await fixture();
    const before = await countAssignments(f.x.lesson.id);
    await expect(learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'x', templateAssignmentId: f.py2.id } as never)).rejects.toMatchObject({ status: 404 });
    expect(await countAssignments(f.x.lesson.id)).toBe(before);
  });

  it('does not accept a quiz, a classroom copy, a challenge assignment, a non-practical or a missing template id', async () => {
    const f = await fixture();
    const before = await countAssignments(f.x.lesson.id);
    for (const id of [f.quiz.id, f.copy.id, f.challengeBound.id, f.other.id, f.noLanguage.id, randomUUID()]) {
      await expect(learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'x', templateAssignmentId: id } as never)).rejects.toMatchObject({ status: 404 });
    }
    expect(await countAssignments(f.x.lesson.id)).toBe(before);
  });

  it('isolates tenants: a foreign template, a foreign module and a foreign classroom are all unreachable', async () => {
    const f = await fixture();
    const beforeA = await countAssignments(f.x.lesson.id); const beforeB = await countAssignments(f.y.lesson.id);
    // Foreign template used in my module.
    await expect(learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'x', templateAssignmentId: f.foreign.id } as never)).rejects.toMatchObject({ status: 404 });
    // Foreign module in my classroom.
    await expect(learning.createAssignment(f.user, f.x.room.id, { lessonId: f.y.lesson.id, title: 'x', templateAssignmentId: f.foreign.id } as never)).rejects.toMatchObject({ status: 404 });
    // My user against the foreign classroom: no access, no discovery, no creation.
    await expect(learning.createAssignment(f.user, f.y.room.id, { lessonId: f.y.lesson.id, title: 'x', templateAssignmentId: f.foreign.id } as never)).rejects.toMatchObject({ status: 404 });
    await expect(learning.deliveryOptions(f.user, f.y.room.id)).rejects.toMatchObject({ status: 404 });
    expect(await countAssignments(f.x.lesson.id)).toBe(beforeA); expect(await countAssignments(f.y.lesson.id)).toBe(beforeB);
  });

  it('refuses a student, and an instructor of a different classroom of the same school, before reading any template', async () => {
    const f = await fixture();
    const student = await createStudent(db, f.x); await joinClassroom(db, student, f.x.room.id);
    await expect(learning.deliveryOptions(asUser(student.user.id), f.x.room.id)).rejects.toMatchObject({ status: 404 });
    await expect(learning.createAssignment(asUser(student.user.id), f.x.room.id, { lessonId: f.x.lesson.id, title: 'x', templateAssignmentId: f.bl.id } as never)).rejects.toMatchObject({ status: 404 });
    const sibling = await createClassroom(db, f.x.org.id, f.x.offering.id, `sib-${f.x.suffix}`);
    await expect(learning.deliveryOptions(f.user, sibling.id)).rejects.toMatchObject({ status: 404 });
  });

  it('copies once: editing the template afterwards does not change the draft, and a published assignment cannot have its starter or criteria changed', async () => {
    const f = await fixture();
    const delivery = await learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'Once', templateAssignmentId: f.py.id } as never) as Record<string, any>;
    await db.learning_assignments.update({ where: { id: f.py.id }, data: { constraints: { language: 'python', starterCode: 'robot.home()\nrobot.wait(9)\n' } } });
    expect((await stored(delivery.assignment_id)).constraints).toMatchObject({ starterCode: 'robot.home()\n' });
    // A draft may still be edited by the instructor.
    await learning.updateAssignment(f.user, f.x.room.id, delivery.assignment_id, { starterCode: 'robot.home()\nrobot.wait(1)\n' } as never);
    expect((await stored(delivery.assignment_id)).constraints).toMatchObject({ starterCode: 'robot.home()\nrobot.wait(1)\n' });
    await learning.publishAssignment(f.user, f.x.room.id, delivery.assignment_id);
    await expect(learning.updateAssignment(f.user, f.x.room.id, delivery.assignment_id, { starterCode: 'robot.home()\n' } as never)).rejects.toMatchObject({ response: { code: 'ASSIGNMENT_NOT_DRAFT' } });
    await expect(learning.updateAssignment(f.user, f.x.room.id, delivery.assignment_id, { simulationCriteria: { version: 1, endsAtHome: false } } as never)).rejects.toMatchObject({ response: { code: 'ASSIGNMENT_NOT_DRAFT' } });
    expect((await stored(delivery.assignment_id)).constraints).toMatchObject({ starterCode: 'robot.home()\nrobot.wait(1)\n', simulationCriteria: criteria });
  });

  it('rejects a quiz that also names a template', async () => {
    const f = await fixture();
    const before = await countAssignments(f.x.lesson.id);
    await expect(learning.createAssignment(f.user, f.x.room.id, { lessonId: f.x.lesson.id, title: 'x', templateAssignmentId: f.py.id, quizPassPercent: 60 } as never)).rejects.toBeDefined();
    expect(await countAssignments(f.x.lesson.id)).toBe(before);
  });
});
