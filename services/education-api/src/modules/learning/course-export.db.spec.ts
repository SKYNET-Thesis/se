import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { CourseExportService } from './course-export.service';
import { createDb, describeDb, type Db } from './db-test-support';
import { createExportFixture, criteria, workspace } from './course-export.fixture';
import { findSensitiveData, validateCoursePackage, type CoursePackage } from './course-package';
import { LearningScopeService } from './learning-scope.service';

/**
 * Real PostgreSQL checks for PR-W7 (Course Export). The SQL is the production SQL: nothing is mocked, authorization is the real LearningScopeService.
 * Runs only against the disposable loopback database (see db-test-support); it SKIPS everywhere else. The fixture is self-contained (fake data created here);
 * an extra block exports the "SO-101 Demo" course when a disposable database already holds it (seed-practical-demo.ts) and says so when it does not.
 */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const CANARIES = ['CANARY-LEARNER-NAME', 'canary-learner@example.invalid', 'CANARY-SUBMISSION-TEXT', 'CANARY-ROBOT-SERIAL', 'CANARY-SCHOOL-NAME', 'CANARY-ENROLLED'];

describeDb('real PostgreSQL course export (W7)', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let service: CourseExportService;
  beforeAll(async () => { await db.$connect(); service = new CourseExportService(db as never, new LearningScopeService(db as never)); });
  afterAll(async () => { await db.$disconnect(); });

  const member = (organizationId: string, permissions: string[], status = 'active', userStatus = 'active') => ({ authUserId: 'a', vistaUserId: randomUUID(), email: 'm@test', status: userStatus, systemRoleCodes: [], systemPermissions: [],
    memberships: [{ id: 'm', organizationId, roleCode: 'instructor', status, permissions }] }) as never;
  const author = (orgId: string) => member(orgId, ['learning.course.author']);

  const fixture = () => createExportFixture(db);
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
