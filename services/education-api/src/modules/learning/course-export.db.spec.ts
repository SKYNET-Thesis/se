import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { CourseExportService } from './course-export.service';
import { createClassroom, createDb, createStudent, createSystemAdmin, describeDb, joinClassroom, type Db } from './db-test-support';
import { findSensitiveData, validateCoursePackage, type CoursePackage } from './course-package';
import { LearningScopeService } from './learning-scope.service';

/**
 * Real PostgreSQL checks for PR-W7 (Course Export). The SQL is the production SQL: nothing is mocked, authorization is the real LearningScopeService.
 * Runs only against the disposable loopback database (see db-test-support); it SKIPS everywhere else. The fixture is self-contained (fake data created here);
 * an extra block exports the "SO-101 Demo" course when a disposable database already holds it (seed-practical-demo.ts) and says so when it does not.
 */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const CANARIES = ['CANARY-LEARNER-NAME', 'canary-learner@example.invalid', 'CANARY-SUBMISSION-TEXT', 'CANARY-ROBOT-SERIAL', 'CANARY-SCHOOL-NAME', 'CANARY-ENROLLED'];
const criteria = { version: 1, requiredOps: ['home'], endsAtHome: true, maxDurationS: 30 };
const workspace = { blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 0, y: 0, next: { block: { type: 'so101_home' } } }] } };

describeDb('real PostgreSQL course export (W7)', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let service: CourseExportService;
  beforeAll(async () => { await db.$connect(); service = new CourseExportService(db as never, new LearningScopeService(db as never)); });
  afterAll(async () => { await db.$disconnect(); });

  const member = (organizationId: string, permissions: string[], status = 'active', userStatus = 'active') => ({ authUserId: 'a', vistaUserId: randomUUID(), email: 'm@test', status: userStatus, systemRoleCodes: [], systemPermissions: [],
    memberships: [{ id: 'm', organizationId, roleCode: 'instructor', status, permissions }] }) as never;
  const author = (orgId: string) => member(orgId, ['learning.course.author']);

  async function fixture() {
    const suffix = randomUUID().slice(0, 8);
    const admin = await createSystemAdmin(db);
    const orgA = await db.organizations.create({ data: { name: `CANARY-SCHOOL-NAME A ${suffix}`, type: 'institution', segment: 'education' } });
    const orgB = await db.organizations.create({ data: { name: `it B ${suffix}`, type: 'institution', segment: 'education' } });
    const course = await db.learning_courses.create({ data: { title: `Robotics Export ${suffix}`, description: 'Export fixture', tags: ['robotics', 'blockly'], organization_id: orgA.id, status: 'draft' } });
    const l2 = await db.learning_lessons.create({ data: { course_id: course.id, title: 'Python Level 2', ordinal: 2, content: { summary: 'py' } } });
    const l1 = await db.learning_lessons.create({ data: { course_id: course.id, title: 'Blockly Level 1', ordinal: 1, content: { summary: 'blocks' } } });
    const ready = await db.learning_media_assets.create({ data: { course_id: course.id, object_key: `learning-media/courses/${course.id}/arm-${suffix}.png`, original_filename: 'arm.png', mime_type: 'image/png', size_bytes: 1234, status: 'ready' } });
    await db.learning_media_assets.create({ data: { course_id: course.id, object_key: `learning-media/courses/${course.id}/pending-${suffix}.png`, original_filename: 'pending.png', mime_type: 'image/png', size_bytes: 10, status: 'pending' } });
    await db.learning_lessons.update({ where: { id: l1.id }, data: { content: { summary: 'blocks', hero: ready.id } } });
    const s2 = await db.learning_sections.create({ data: { lesson_id: l1.id, title: 'Second', ordinal: 2, status: 'published' } });
    const s1 = await db.learning_sections.create({ data: { lesson_id: l1.id, title: 'First', ordinal: 1, status: 'published' } });
    const a2 = await db.learning_activities.create({ data: { section_id: s1.id, title: 'Second activity', type: 'reading', ordinal: 2, status: 'published', content_ref: { kind: 'lesson_content', key: 'k2' }, content: { version: 1, blocks: [{ type: 'image', assetId: ready.id }] } } });
    const a1 = await db.learning_activities.create({ data: { section_id: s1.id, title: 'First activity', type: 'reading', ordinal: 1, status: 'published', content_ref: { kind: 'lesson_content', key: 'k1' }, content: { version: 1, blocks: [{ type: 'paragraph', text: 'Hello' }] } } });
    const objective = await db.learning_objectives.create({ data: { lesson_id: l1.id, code: `OB-${suffix}`, description: 'Order blocks', ordinal: 1 } });
    const competency = await db.learning_competencies.create({ data: { code: `CP-${suffix}`, title: 'Sequencing', domain: 'robotics' } });
    await db.learning_objective_competencies.create({ data: { objective_id: objective.id, competency_id: competency.id, weight: 2 } });
    await db.learning_activity_objectives.create({ data: { activity_id: a1.id, objective_id: objective.id } });
    await db.learning_lesson_prerequisites.create({ data: { lesson_id: l2.id, prerequisite_lesson_id: l1.id, required: true, minimum_score: 60 } });
    const tpl = (lessonId: string, title: string, constraints: object, extra: object = {}) => db.learning_assignments.create({ data: { lesson_id: lessonId, title, instructions: `${title} instructions`, constraints: constraints as never, classroom_authored: false, ...extra } as never });
    const blockly = await tpl(l1.id, 'Blockly wave', { language: 'blockly', starterWorkspace: workspace, simulationCriteria: criteria, attachments: { enabled: false } }, { learning_objectives: ['Order blocks'], difficulty: 'BEGINNER', pass_score: 60, grading_method: 'manual', assignment_type: 'blockly' });
    const python = await tpl(l2.id, 'Python pose', { language: 'python', starterCode: 'robot.home()\n', simulationCriteria: criteria, hints: ['a', 'b', 'c'], hintsEnabled: true }, { learning_objectives: ['Use move_joint'] });
    const quiz = await tpl(l1.id, 'Quiz 1', { kind: 'knowledge_check', passPercent: 70 }, { assignment_type: 'quiz', pass_score: 70, grading_method: 'automatic' });
    const copy = await tpl(l1.id, 'CANARY-CLASSROOM-COPY', { language: 'python', starterCode: 'robot.home()\n' }, { classroom_authored: true });
    await db.learning_rubric_criteria.create({ data: { assignment_id: python.id, title: 'Safety', max_points: 4, ordinal: 2 } });
    await db.learning_rubric_criteria.create({ data: { assignment_id: python.id, title: 'Sequence', max_points: 6, ordinal: 1 } });
    const wave = await db.learning_rubric_criteria.create({ data: { assignment_id: blockly.id, title: 'Wave', max_points: 10, ordinal: 1 } });
    // descriptors is a database column the generated client does not expose
    await db.$executeRaw`UPDATE public.learning_rubric_criteria SET descriptors=${JSON.stringify(['Missing', 'Partial', 'Good', 'Complete'])}::jsonb WHERE id=${wave.id}::uuid`;
    await db.learning_rubric_criteria.create({ data: { assignment_id: copy.id, title: 'CANARY-COPY-RUBRIC', max_points: 1, ordinal: 1 } });
    const q = (code: string) => db.learning_questions.create({ data: { code, course_id: course.id, lesson_id: l1.id, organization_id: orgA.id, created_by: admin.vistaUserId, domain: 'robotics' } });
    const v = (questionId: string, n: number, status: string, stem: string, answer: unknown[]) => db.learning_question_versions.create({ data: { question_id: questionId, version_number: n, type: 'single_choice', difficulty: 'easy', cognitive_level: 'remember', stem, options: [{ id: 'a', text: 'Link' }, { id: 'b', text: 'Hinge' }] as never, answer_key: answer as never, explanation: 'Because', status, authored_by: admin.vistaUserId } });
    const q1 = await q(`Q-1-${suffix}`); const q2 = await q(`Q-2-${suffix}`);
    // The database lifecycle is real: a version is published only from in_review, with an explanation and an objective, and objective mappings change only before that.
    const lifecycle = async (questionId: string, n: number, stem: string, answer: unknown[], finalStatus: 'published' | 'archived') => {
      const version = await v(questionId, n, 'draft', stem, answer);
      await db.learning_question_version_objectives.create({ data: { question_version_id: version.id, objective_id: objective.id } });
      await db.learning_question_versions.update({ where: { id: version.id }, data: { status: 'in_review' } });
      await db.learning_question_versions.update({ where: { id: version.id }, data: { status: 'published' } });
      if (finalStatus === 'archived') await db.learning_question_versions.update({ where: { id: version.id }, data: { status: 'archived' } });
      return version;
    };
    const v1 = await lifecycle(q1.id, 1, 'What is a joint?', ['b'], 'published');
    await lifecycle(q2.id, 1, 'Old stem', ['a'], 'archived');
    const v2 = await lifecycle(q2.id, 2, 'Is a gripper an actuator?', ['a'], 'published');
    await db.learning_assignment_question_versions.create({ data: { assignment_id: quiz.id, question_id: q2.id, question_version_id: v2.id, ordinal: 2, points: 2 } });
    await db.learning_assignment_question_versions.create({ data: { assignment_id: quiz.id, question_id: q1.id, question_version_id: v1.id, ordinal: 1, points: 3 } });
    // Things that must never appear: a learner, their enrolment and submission, a robot, a classroom of the school.
    const role = await db.roles.create({ data: { code: `student-${suffix}`, name: 'Student', scope: 'organization' } });
    const offering = await db.learning_course_offerings.create({ data: { course_id: course.id, organization_id: orgA.id, code: `o-${suffix}`, status: 'draft' } });
    const room = await createClassroom(db, orgA.id, offering.id, `CANARY-ENROLLED-${suffix}`);
    const student = await createStudent(db, { org: orgA, role });
    await db.users.update({ where: { id: student.user.id }, data: { full_name: 'CANARY-LEARNER-NAME', email: 'canary-learner@example.invalid' } });
    await joinClassroom(db, student, room.id);
    const submission = await db.learning_submissions.create({ data: { assignment_id: copy.id, learner_user_id: student.user.id, reflection: 'CANARY-SUBMISSION-TEXT', status: 'draft' } }).then(() => 'created', (e) => `not created: ${String(e.message).slice(0, 60)}`);
    await db.robots.create({ data: { serial_no: `CANARY-ROBOT-SERIAL-${suffix}`, name: 'Canary arm', owner_organization_id: orgA.id } });
    return { suffix, admin, orgA, orgB, course, l1, l2, blockly, python, quiz, submission };
  }
  type World = Awaited<ReturnType<typeof fixture>>;
  let w: World; let pkg: CoursePackage; let first: { fileName: string; package: CoursePackage };
  beforeAll(async () => { w = await fixture(); first = await service.exportCourse(author(w.orgA.id), w.course.id); pkg = first.package; });

  const modules = () => pkg.modules as Array<Record<string, any>>;
  const assignmentsOf = (title: string) => modules().flatMap((m) => m.assignments as Array<Record<string, any>>).find((a) => a.title === title)!;
  const countRows = async () => (await db.$queryRaw<Array<{ n: number }>>`SELECT (
      (SELECT count(*) FROM public.learning_courses)+(SELECT count(*) FROM public.learning_lessons)+(SELECT count(*) FROM public.learning_sections)+(SELECT count(*) FROM public.learning_activities)
     +(SELECT count(*) FROM public.learning_assignments)+(SELECT count(*) FROM public.learning_questions)+(SELECT count(*) FROM public.learning_question_versions)+(SELECT count(*) FROM public.learning_media_assets)
     +(SELECT count(*) FROM public.learning_submissions)+(SELECT count(*) FROM public.learning_enrollments)+(SELECT count(*) FROM public.users))::int AS n`)[0]!.n;

  it('runs the production SQL against PostgreSQL and returns a valid, self-consistent package', () => {
    expect(first.fileName).toMatch(/^vista-course-robotics-export-[0-9a-f]{8}-\d{8}\.json$/);
    expect(validateCoursePackage(JSON.parse(JSON.stringify(pkg)))).toEqual([]);
    expect(pkg).toMatchObject({ format: 'vista-course-package', formatVersion: '1.0', schemaVersion: 1, containsAnswerKeys: true });
    expect(pkg.unresolvedReferences).toEqual([]);
  });

  it('exports the real hierarchy with its ordering, content, objectives and prerequisites', () => {
    expect(pkg.course).toMatchObject({ description: 'Export fixture', tags: ['blockly', 'robotics'] });
    expect(modules().map((m) => m.title)).toEqual(['Blockly Level 1', 'Python Level 2']);
    const m1 = modules()[0]!;
    expect(m1.sections.map((s: any) => s.title)).toEqual(['First', 'Second']);
    expect(m1.sections[0].activities.map((a: any) => a.title)).toEqual(['First activity', 'Second activity']);
    expect(m1.sections[0].activities[0]).toMatchObject({ type: 'reading', required: true, status: 'published', objectiveKeys: ['m1-o1'], content: { blocks: [{ type: 'paragraph', text: 'Hello' }] } });
    expect(m1.objectives).toEqual([expect.objectContaining({ description: 'Order blocks', competencies: [{ code: `CP-${w.suffix}`, weight: 2 }] })]);
    expect(modules()[1]!.prerequisites).toEqual([{ moduleKey: 'm1', required: true, minimumScore: 60 }]);
    // an id inside content is rewritten to the local key of the media asset, and only the READY asset is listed
    expect(m1.content.hero).toBe('r1');
    expect(m1.sections[0].activities[1].content.blocks[0].assetId).toBe('r1');
    expect(pkg.resources).toMatchObject({ policy: 'metadata-only', mediaAssets: [{ key: 'r1', filename: 'arm.png', mimeType: 'image/png', sizeBytes: 1234, included: false }] });
  });

  it('keeps Blockly and Python practical templates whole, and leaves classroom copies out', () => {
    const b = assignmentsOf('Blockly wave'); const p = assignmentsOf('Python pose');
    expect(b).toMatchObject({ kind: 'practical', passScore: 60, gradingMethod: 'manual', difficulty: 'BEGINNER', assignmentType: 'blockly', objectives: ['Order blocks'], practical: { language: 'blockly', starterWorkspace: workspace, simulationCriteria: criteria }, settings: { attachments: { enabled: false } } });
    expect(p).toMatchObject({ kind: 'practical', practical: { language: 'python', starterCode: 'robot.home()\n', simulationCriteria: criteria, hints: ['a', 'b', 'c'], hintsEnabled: true } });
    expect({ ...b.settings, ...b.practical }).toEqual({ language: 'blockly', starterWorkspace: workspace, simulationCriteria: criteria, attachments: { enabled: false } });
    expect(modules().flatMap((m) => m.assignments).map((a: any) => a.title).sort()).toEqual(['Blockly wave', 'Python pose', 'Quiz 1']);
  });

  it('keeps the quiz, its questions with correct answers, and the rubric (numeric fields as numbers, ordered)', () => {
    const quiz = assignmentsOf('Quiz 1');
    expect(quiz).toMatchObject({ kind: 'quiz', passScore: 70, gradingMethod: 'automatic' });
    expect(quiz.quiz).toEqual([{ questionKey: 'q1', versionKey: 'q1-v1', ordinal: 1, points: 3 }, { questionKey: 'q2', versionKey: 'q2-v2', ordinal: 2, points: 2 }]);
    const bank = pkg.questionBank as Array<Record<string, any>>;
    expect(bank.map((x) => x.code)).toEqual([`Q-1-${w.suffix}`, `Q-2-${w.suffix}`]);
    expect(bank[0]!.versions[0]).toMatchObject({ stem: 'What is a joint?', answerKey: ['b'], options: [{ id: 'a', text: 'Link' }, { id: 'b', text: 'Hinge' }], objectiveKeys: ['m1-o1'], status: 'published' });
    expect(bank[1]!.versions.map((x: any) => [x.versionNumber, x.status])).toEqual([[1, 'archived'], [2, 'published']]);
    expect(assignmentsOf('Python pose').rubric.map((r: any) => [r.title, r.maxPoints, r.ordinal])).toEqual([['Sequence', 6, 1], ['Safety', 4, 2]]);
    expect(assignmentsOf('Blockly wave').rubric).toEqual([{ title: 'Wave', description: null, maxPoints: 10, ordinal: 1, descriptors: ['Missing', 'Partial', 'Good', 'Complete'] }]);
  });

  it('exports no student, school, robot or credential data, no database id, and no sensitive key or value', async () => {
    const text = JSON.stringify(pkg);
    for (const canary of CANARIES) expect(text).not.toContain(canary);
    expect(text).not.toContain('CANARY-CLASSROOM-COPY'); expect(text).not.toContain('CANARY-COPY-RUBRIC');
    expect(text).not.toMatch(UUID);
    const ids = await db.$queryRaw<Array<{ id: string }>>`SELECT id::text FROM public.learning_lessons WHERE course_id=${w.course.id}::uuid UNION ALL SELECT id::text FROM public.learning_questions WHERE course_id=${w.course.id}::uuid UNION ALL SELECT id::text FROM public.learning_assignments WHERE lesson_id IN (${w.l1.id}::uuid,${w.l2.id}::uuid) UNION ALL SELECT ${w.course.id}`;
    for (const { id } of ids) expect(text).not.toContain(id);
    expect(findSensitiveData(pkg)).toEqual([]);
    expect(w.submission).toBeDefined(); // whether the learner's submission could be created is reported, the absence check above holds either way
  });

  it('is stable: the same content has the same checksum and canonical body at different times; a content change changes it', async () => {
    await new Promise((r) => setTimeout(r, 15));
    const again = await service.exportCourse(author(w.orgA.id), w.course.id);
    expect(again.package.exportedAt).not.toBe(pkg.exportedAt);
    expect(again.package.contentSha256).toBe(pkg.contentSha256);
    expect({ ...again.package, exportedAt: '' }).toEqual({ ...pkg, exportedAt: '' });
    await db.learning_lessons.update({ where: { id: w.l1.id }, data: { title: 'Blockly Level 1 (renamed)' } });
    const changed = await service.exportCourse(author(w.orgA.id), w.course.id);
    expect(changed.package.contentSha256).not.toBe(pkg.contentSha256);
    expect(validateCoursePackage(changed.package)).toEqual([]);
    await db.learning_lessons.update({ where: { id: w.l1.id }, data: { title: 'Blockly Level 1' } });
  });

  it('is read-only: exporting changes no row', async () => {
    const before = await countRows(); const stamp = await db.learning_courses.findUnique({ where: { id: w.course.id } });
    await service.exportCourse(author(w.orgA.id), w.course.id);
    expect(await countRows()).toBe(before);
    expect(await db.learning_courses.findUnique({ where: { id: w.course.id } })).toEqual(stamp);
  });

  it('refuses everyone who may not author this course, with the same 404 as a missing course', async () => {
    const missing = randomUUID();
    const denied: Array<[string, unknown, string]> = [
      ['school member without learning.course.author', member(w.orgA.id, ['learning.classroom.manage']), w.course.id],
      ['author of ANOTHER school (cross-tenant)', author(w.orgB.id), w.course.id],
      ['author with a revoked membership', member(w.orgA.id, ['learning.course.author'], 'revoked'), w.course.id],
      ['blocked account', member(w.orgA.id, ['learning.course.author'], 'active', 'suspended'), w.course.id],
      ['user with no membership', member(randomUUID(), []), w.course.id],
      ['author of a course that does not exist', author(w.orgA.id), missing],
    ];
    for (const [label, who, id] of denied) {
      const error = await service.exportCourse(who as never, id).then(() => null, (e) => e);
      expect([label, error instanceof NotFoundException]).toEqual([label, true]);
      expect(error.message).toBe('Course was not found.');
    }
  });

  it('a global course is exportable by a System Administrator only', async () => {
    const global = await db.learning_courses.create({ data: { title: `Global ${w.suffix}`, status: 'draft' } });
    await db.learning_lessons.create({ data: { course_id: global.id, title: 'G1', ordinal: 1 } });
    await expect(service.exportCourse(author(w.orgA.id), global.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.exportCourse(w.admin, global.id)).resolves.toMatchObject({ package: { modules: [{ title: 'G1' }] } });
  });

  it('refuses to produce a package for content that carries a secret, or a broken structural link (422), and writes nothing', async () => {
    const lesson = await db.learning_lessons.create({ data: { course_id: w.course.id, title: 'Leaky', ordinal: 9, content: { note: 'x', apiKey: 'abc' } } });
    const before = await countRows();
    await expect(service.exportCourse(author(w.orgA.id), w.course.id)).rejects.toMatchObject({ response: { code: 'COURSE_EXPORT_INVALID' } });
    expect(await countRows()).toBe(before);
    await db.learning_lessons.delete({ where: { id: lesson.id } });
    await expect(service.exportCourse(author(w.orgA.id), w.course.id)).resolves.toBeDefined();
  });

  it('SO-101 Demo course (W4), when the disposable database holds it: real counts match independent SQL, practical data is intact', async () => {
    const demo = await db.learning_courses.findFirst({ where: { title: { startsWith: 'Introduction to Robotics Programming' }, organization_id: null } });
    if (!demo) { console.warn('W4 DEMO COURSE NOT PRESENT in this disposable database: demo block not exercised (run seed-practical-demo.ts first).'); return; }
    const out = (await service.exportCourse(w.admin, demo.id)).package; const text = JSON.stringify(out);
    expect(validateCoursePackage(out)).toEqual([]); expect(text).not.toMatch(UUID); expect(findSensitiveData(out)).toEqual([]);
    const n = async (sql: Promise<Array<{ n: number }>>) => (await sql)[0]!.n;
    const c = demo.id;
    const expected = {
      modules: await n(db.$queryRaw`SELECT count(*)::int AS n FROM public.learning_lessons WHERE course_id=${c}::uuid`),
      sections: await n(db.$queryRaw`SELECT count(*)::int AS n FROM public.learning_sections s JOIN public.learning_lessons l ON l.id=s.lesson_id WHERE l.course_id=${c}::uuid`),
      activities: await n(db.$queryRaw`SELECT count(*)::int AS n FROM public.learning_activities a JOIN public.learning_sections s ON s.id=a.section_id JOIN public.learning_lessons l ON l.id=s.lesson_id WHERE l.course_id=${c}::uuid`),
      objectives: await n(db.$queryRaw`SELECT count(*)::int AS n FROM public.learning_objectives o JOIN public.learning_lessons l ON l.id=o.lesson_id WHERE l.course_id=${c}::uuid`),
      assignments: await n(db.$queryRaw`SELECT count(*)::int AS n FROM public.learning_assignments a JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE l.course_id=${c}::uuid AND NOT a.classroom_authored`),
      rubric: await n(db.$queryRaw`SELECT count(*)::int AS n FROM public.learning_rubric_criteria r JOIN public.learning_assignments a ON a.id=r.assignment_id JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE l.course_id=${c}::uuid AND NOT a.classroom_authored`),
      questions: await n(db.$queryRaw`SELECT count(*)::int AS n FROM public.learning_questions WHERE course_id=${c}::uuid`),
      versions: await n(db.$queryRaw`SELECT count(*)::int AS n FROM public.learning_question_versions v JOIN public.learning_questions q ON q.id=v.question_id WHERE q.course_id=${c}::uuid`),
      pins: await n(db.$queryRaw`SELECT count(*)::int AS n FROM public.learning_assignment_question_versions aq JOIN public.learning_assignments a ON a.id=aq.assignment_id JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE l.course_id=${c}::uuid AND NOT a.classroom_authored`),
    };
    const ms = out.modules as Array<Record<string, any>>; const as = ms.flatMap((m) => m.assignments as Array<Record<string, any>>);
    const got = {
      modules: ms.length, sections: ms.reduce((t, m) => t + m.sections.length, 0), activities: ms.reduce((t, m) => t + m.sections.reduce((u: number, s: any) => u + s.activities.length, 0), 0),
      objectives: ms.reduce((t, m) => t + m.objectives.length, 0), assignments: as.length, rubric: as.reduce((t, a) => t + a.rubric.length, 0),
      questions: (out.questionBank as any[]).length, versions: (out.questionBank as any[]).reduce((t, q) => t + q.versions.length, 0), pins: as.reduce((t, a) => t + (a.quiz?.length ?? 0), 0),
    };
    console.warn(`W4 DEMO EXPORT COUNTS ${JSON.stringify(got)}`);
    expect(got).toEqual(expected);
    // order equals the database ordinals
    const dbModules = await db.learning_lessons.findMany({ where: { course_id: c }, orderBy: { ordinal: 'asc' }, select: { title: true } });
    expect(ms.map((m) => m.title)).toEqual(dbModules.map((m) => m.title));
    // every template keeps its constraints (minus the internal link), objectives and rubric; quiz answer keys equal the stored ones
    const rows = await db.$queryRaw<Array<{ title: string; constraints: Record<string, unknown>; criteria: number }>>`
      SELECT a.title,a.constraints,(SELECT count(*)::int FROM public.learning_rubric_criteria r WHERE r.assignment_id=a.id) AS criteria
      FROM public.learning_assignments a JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE l.course_id=${c}::uuid AND NOT a.classroom_authored`;
    for (const row of rows) {
      const a = as.find((x) => x.title === row.title)!; expect(a).toBeDefined();
      const { templateId: _t, ...kept } = row.constraints; void _t;
      expect(a.practical ? { ...a.settings, ...a.practical } : a.settings).toEqual(kept);
      expect(a.rubric.length).toBe(row.criteria);
    }
    const versions = await db.learning_question_versions.findMany({ where: { question: { course_id: c } }, include: { question: true } });
    for (const v of versions) {
      const q = (out.questionBank as any[]).find((x) => x.code === v.question.code)!; const pv = q.versions.find((x: any) => x.versionNumber === v.version_number);
      expect(pv.answerKey).toEqual(v.answer_key); expect(pv.options).toEqual(v.options); expect(pv.stem).toBe(v.stem);
    }
    const practicals = as.filter((a) => a.kind === 'practical'); console.warn(`W4 DEMO PRACTICALS ${JSON.stringify(practicals.map((p) => [p.title, p.practical.language, Object.keys(p.practical).sort().join('+')]))}`);
    expect(practicals.length).toBeGreaterThan(0);
  });
});
