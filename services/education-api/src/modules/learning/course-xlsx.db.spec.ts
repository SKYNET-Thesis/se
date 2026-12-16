import { randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { CourseExportService } from './course-export.service';
import { CourseImportService } from './course-import.service';
import { createExportFixture } from './course-export.fixture';
import { createDb, describeDb, type Db } from './db-test-support';
import { validateCoursePackage, type CoursePackage } from './course-package';
import { LearningScopeService } from './learning-scope.service';
import { convertCourseWorkbook } from './course-xlsx';
import { buildCourseTemplate } from './course-template';
import { exampleBook, setCell, workbookOf } from './course-xlsx.test-support';

/**
 * Real PostgreSQL checks for PR-COURSE-T1: XLSX template → W7 package → W8 preview/import (production SQL, real triggers) → W7 export. Only the disposable loopback database (db-test-support);
 * SKIPS everywhere else. Nothing is mocked except where a test says it injects a failure.
 */
const strip = (p: CoursePackage) => { const { exportedAt: _a, contentSha256: _b, ...rest } = p; void _a; void _b; return rest as Record<string, unknown>; };
function diff(a: unknown, b: unknown, path = '$', out: string[] = []): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) { a.forEach((x, i) => diff(x, b[i], `${path}[${i}]`, out)); return out; }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, out); return out; }
  out.push(path); return out;
}

describeDb('real PostgreSQL course template import (COURSE-T1)', () => {
  jest.setTimeout(180_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let exporter: CourseExportService; let importer: CourseImportService; let scope: LearningScopeService;
  beforeAll(async () => { await db.$connect(); scope = new LearningScopeService(db as never); exporter = new CourseExportService(db as never, scope); importer = new CourseImportService(db as never, scope, exporter); });
  afterAll(async () => { await db.$disconnect(); });

  const person = async (organizationId: string | null, permissions: string[], extra: Record<string, unknown> = {}) => {
    const row = await db.users.create({ data: { full_name: 'Importer', signup_method: 'admin_created', status: 'active' } });
    return { authUserId: 'a', vistaUserId: row.id, email: 'i@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: organizationId ? [{ id: randomUUID(), organizationId, roleCode: 'instructor', status: 'active', permissions }] : [], ...extra } as never;
  };
  const tables = ['learning_courses', 'learning_lessons', 'learning_sections', 'learning_activities', 'learning_assignments', 'learning_rubric_criteria', 'learning_questions', 'learning_question_versions',
    'learning_assignment_question_versions', 'learning_objectives', 'learning_lesson_prerequisites', 'learning_activity_objectives', 'learning_question_version_objectives', 'learning_submissions', 'learning_enrollments',
    'learning_classrooms', 'learning_course_offerings', 'users', 'memberships', 'robots', 'learning_media_assets'];
  const counts = async () => { const out: Record<string, number> = {}; for (const t of tables) out[t] = (await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int n FROM public.${t}`))[0]!.n; return out; };
  const exportOf = async (user: never, courseId: string) => (await exporter.exportCourse(user, courseId)).package;

  describe('A. XLSX → import → export (round trip)', () => {
    let author: never; let orgId: string; let fromXlsx: CoursePackage; let imported: Awaited<ReturnType<CourseImportService['importCourse']>>; let exported: CoursePackage;
    beforeAll(async () => {
      orgId = (await db.organizations.create({ data: { name: `t1 ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } })).id;
      author = await person(orgId, ['learning.course.author']);
      const conversion = importer.convertWorkbook(author, workbookOf(exampleBook()));
      expect(conversion.issues).toEqual([]); fromXlsx = conversion.package!;
    });

    it('previews the converted package through W8 (counts, warnings, no write)', async () => {
      const before = await counts();
      const preview = await importer.preview(author, { package: JSON.parse(JSON.stringify(fromXlsx)) });
      expect(preview).toMatchObject({ valid: true, problems: [], contentSha256: fromXlsx.contentSha256, summary: { modules: 2, sections: 3, activities: 4, assignments: 3, quizzes: 1, questions: 2, questionVersions: 3, blocklyPracticals: 1, pythonPracticals: 1, rubricCriteria: 3, resources: 1 } });
      expect(preview.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(['MEDIA_NOT_IMPORTED']));
      expect(await counts()).toEqual(before);
    });

    it('imports as a NEW DRAFT of the caller\'s school, never published, with no classroom, enrolment, account or robot', async () => {
      const before = await counts();
      imported = await importer.importCourse(author, { package: JSON.parse(JSON.stringify(fromXlsx)), expectedSha256: fromXlsx.contentSha256 });
      expect(imported).toMatchObject({ status: 'draft', title: 'Robot Arm Basics (example)' });
      const course = await db.learning_courses.findUnique({ where: { id: imported.courseId } });
      expect(course).toMatchObject({ status: 'draft', organization_id: orgId });
      const after = await counts();
      for (const t of ['learning_submissions', 'learning_enrollments', 'learning_classrooms', 'learning_course_offerings', 'users', 'memberships', 'robots', 'learning_media_assets']) expect(after[t]).toBe(before[t]);
      expect(after.learning_courses).toBe(before.learning_courses! + 1);
      expect(after.learning_lessons).toBe(before.learning_lessons! + 2);
      expect(after.learning_sections).toBe(before.learning_sections! + 3);
      expect(after.learning_activities).toBe(before.learning_activities! + 4);
      expect(after.learning_assignments).toBe(before.learning_assignments! + 3);
      expect(after.learning_rubric_criteria).toBe(before.learning_rubric_criteria! + 3);
      expect(after.learning_questions).toBe(before.learning_questions! + 2);
      expect(after.learning_question_versions).toBe(before.learning_question_versions! + 3);
      expect(after.learning_assignment_question_versions).toBe(before.learning_assignment_question_versions! + 2);
      const lessons = await db.learning_lessons.findMany({ where: { course_id: imported.courseId }, include: { learning_sections: { include: { learning_activities: true } } } });
      for (const l of lessons) for (const s of l.learning_sections) for (const a of s.learning_activities) expect(['draft', 'published']).toContain(a.status);
    });

    it('exports the imported course as a valid package that matches what the workbook said', async () => {
      exported = await exportOf(author, imported.courseId);
      expect(validateCoursePackage(JSON.parse(JSON.stringify(exported)))).toEqual([]);
      const differences = diff(strip(fromXlsx), strip(exported)).sort();
      // Only the record-only resource list differs (a file cannot travel); everything else equals what the template said.
      expect(differences).toEqual(['$.resources.mediaAssets']);
      // metadata
      expect(exported.course).toEqual(fromXlsx.course);
      // module / section / activity order, lesson content
      const mods = exported.modules as any[];
      expect(mods.map((m) => m.title)).toEqual(['Blockly Level 1', 'Python Level 2']);
      expect(mods[0].content).toEqual({ summary: 'Snap blocks together to move the arm.' });
      expect(mods[0].sections.map((s: any) => s.title)).toEqual(['Introduction', 'Practice']);
      expect(mods[0].sections[0].activities[0].content.blocks).toEqual([{ type: 'heading', text: 'Joints and links' }, { type: 'paragraph', text: 'A robot arm is a chain of links connected by joints.' }, { type: 'paragraph', text: 'Each joint turns by an angle.' }, { type: 'bullet_list', items: ['The base turns left and right.', 'The gripper opens and closes.'] }]);
      expect(mods[0].sections[1].activities.map((a: any) => a.title)).toEqual(['Blockly wave', 'Quiz: joints']);
      expect(mods[1].prerequisites).toEqual([{ moduleKey: 'm1', required: true, minimumScore: 60 }]);
      // Blockly and Python practicals, starter content and simulation criteria
      const blockly = mods[0].assignments.find((a: any) => a.kind === 'practical'); const python = mods[1].assignments[0];
      expect(blockly.practical.language).toBe('blockly'); expect(blockly.practical.starterWorkspace.blocks.blocks[0].type).toBe('so101_start'); expect(blockly.practical.simulationCriteria).toEqual({ version: 1, requiredOps: ['home'], endsAtHome: true, maxDurationS: 30 });
      expect(python.practical.language).toBe('python'); expect(python.practical.starterCode).toBe('# Move the shoulder, then stop.\nrobot.home()\nrobot.move_joint("shoulder_pan", 30)\n'); expect(python.practical.hints).toHaveLength(2);
      // rubrics with and without descriptors
      expect(blockly.rubric[0].descriptors).toEqual(['Not done', 'Partly', 'Mostly', 'Complete']); expect(python.rubric.map((r: any) => r.title)).toEqual(['Correct pose', 'Safe motion']); expect(python.rubric[1].descriptors).toBeNull();
      // quiz, question versions (history kept), answer keys
      const quiz = mods[0].assignments.find((a: any) => a.kind === 'quiz'); expect(quiz.quiz.map((p: any) => [p.versionKey, p.points])).toEqual([['q1-v1', 3], ['q2-v2', 2]]);
      const bank = exported.questionBank as any[]; expect(bank.map((q) => q.versions.map((v: any) => [v.versionNumber, v.status, v.answerKey]))).toEqual([[[1, 'published', ['b']]], [[1, 'archived', ['a']], [2, 'published', ['false']]]]);
    });

    it('stores the Blockly/Python templates as data in the database (constraints, never executed)', async () => {
      const rows = await db.$queryRaw<Array<{ title: string; constraints: any; pass_score: any; difficulty: string | null; assignment_type: string | null; grading_method: string | null }>>`
        SELECT a.title, a.constraints, a.pass_score, a.difficulty, a.assignment_type, a.grading_method FROM public.learning_assignments a JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE l.course_id=${imported.courseId}::uuid ORDER BY a.title`;
      expect(rows.map((r) => r.title)).toEqual(['Blockly 1 — Wave', 'Python 1 — Pose', 'Quiz 1']);
      expect(rows[0]!.constraints).toMatchObject({ language: 'blockly', simulationCriteria: { version: 1 } }); expect(rows[1]!.constraints).toMatchObject({ language: 'python', hintsEnabled: true }); expect(rows[2]!.constraints).toEqual({ kind: 'knowledge_check', passPercent: 70, maxAttempts: 3 });
      expect(rows[0]).toMatchObject({ difficulty: 'BEGINNER', assignment_type: 'blockly', grading_method: 'manual' });
    });

    it('a second import of the same workbook is a duplicate until the user confirms another copy', async () => {
      const preview = await importer.preview(author, { package: JSON.parse(JSON.stringify(fromXlsx)) });
      expect(preview.warnings.map((w) => w.code)).toContain('DUPLICATE_CONTENT'); expect(preview.duplicates).toEqual([expect.objectContaining({ courseId: imported.courseId, sameContent: true })]);
      const before = await counts();
      const error = await importer.importCourse(author, { package: JSON.parse(JSON.stringify(fromXlsx)), expectedSha256: fromXlsx.contentSha256 }).then(() => null, (e) => e);
      expect(error).toBeInstanceOf(ConflictException); expect(error.getResponse()).toMatchObject({ code: 'DUPLICATE_CONTENT' });
      expect(await counts()).toEqual(before);
      const again = await importer.importCourse(author, { package: JSON.parse(JSON.stringify(fromXlsx)), expectedSha256: fromXlsx.contentSha256, allowDuplicate: true, title: 'Template copy' });
      expect(again.courseId).not.toBe(imported.courseId); expect(again.status).toBe('draft');
    });

    it('two simultaneous submissions of the same workbook create exactly one course', async () => {
      const book = exampleBook(); setCell(book, 'Course', 2, 'Title', `Parallel ${randomUUID().slice(0, 8)}`);
      const pkg = importer.convertWorkbook(author, workbookOf(book)).package!;
      const before = (await counts()).learning_courses!;
      const results = await Promise.allSettled([1, 2].map(() => importer.importCourse(author, { package: JSON.parse(JSON.stringify(pkg)), expectedSha256: pkg.contentSha256 })));
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((await counts()).learning_courses).toBe(before + 1);
    });

    it('one workbook with two modules and a quiz in each builds everything, and survives export → import → export', async () => {
      const book = exampleBook();
      setCell(book, 'Course', 2, 'Title', `Two quizzes ${randomUUID().slice(0, 8)}`);
      const add = (sheet: string, values: Record<string, string>) => { book[sheet].push(book[sheet][0].map(() => '')); for (const [h, v] of Object.entries(values)) setCell(book, sheet, book[sheet].length, h, v); };
      add('Activities', { 'Activity Key': 'A05', 'Section Key': 'S03', Title: 'Quiz: Python', Type: 'knowledge_check', 'Assignment Key': 'AS04' });
      add('Assignments', { 'Assignment Key': 'AS04', 'Module Key': 'M02', Kind: 'quiz', Title: 'Quiz 2', 'Quiz Pass Percent': '60', 'Quiz Max Attempts': '1' });
      add('Questions', { 'Question Key': 'Q03', 'Module Key': 'M02', Code: 'RB-Q3' });
      add('Question Versions', { 'Version Key': 'QV04', 'Question Key': 'Q03', Status: 'published', Type: 'multiple_choice', Difficulty: 'medium', 'Cognitive Level': 'apply', Stem: 'Which calls move the arm?', 'Option A': 'robot.home()', 'Option B': 'print()', 'Option C': 'robot.move_joint()', 'Correct Answer': 'A,C', Explanation: 'Both send motion.', 'Objective Keys': 'O02' });
      add('Quiz Questions', { 'Assignment Key': 'AS04', 'Version Key': 'QV04', Points: '4' });
      const conversion = importer.convertWorkbook(author, workbookOf(book)); expect(conversion.issues).toEqual([]);
      const pkg = conversion.package!;
      const first = await importer.importCourse(author, { package: JSON.parse(JSON.stringify(pkg)), expectedSha256: pkg.contentSha256 });
      expect(first.summary).toMatchObject({ modules: 2, quizzes: 2, questions: 3, questionVersions: 4 });
      const a = await exportOf(author, first.courseId);
      const quizzes = (a.modules as any[]).flatMap((m) => m.assignments).filter((x: any) => x.kind === 'quiz');
      expect(quizzes.map((q: any) => [q.title, q.settings.passPercent, q.settings.maxAttempts, q.quiz.map((p: any) => p.points)])).toEqual([['Quiz 1', 70, 3, [3, 2]], ['Quiz 2', 60, 1, [4]]]);
      const second = await importer.importCourse(author, { package: JSON.parse(JSON.stringify(a)), expectedSha256: a.contentSha256, allowDuplicate: true });
      expect((await exportOf(author, second.courseId)).contentSha256).toBe(a.contentSha256);
    });

    it('B. JSON → import → export still works unchanged (regression through the same W8 pipeline)', async () => {
      const fx = await createExportFixture(db); const jsonAuthor = await person(fx.orgA.id, ['learning.course.author']);
      const pkgA = await exportOf(jsonAuthor, fx.course.id);
      const result = await importer.importCourse(jsonAuthor, { package: JSON.parse(JSON.stringify(pkgA)), expectedSha256: pkgA.contentSha256, allowDuplicate: true });
      const pkgB = await exportOf(jsonAuthor, result.courseId);
      expect(diff(strip(pkgA), strip(pkgB)).sort()).toEqual(['$.modules[0].content.hero', '$.modules[0].sections[0].activities[1].content.blocks', '$.modules[0].sections[0].activities[1].status', '$.resources.mediaAssets'].sort());
    });
  });

  describe('C. an invalid workbook creates nothing', () => {
    it('lists the cells and writes no row of any kind (conversion is pure; the importer is never reached)', async () => {
      const author = await person((await db.organizations.create({ data: { name: `t1c ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } })).id, ['learning.course.author']);
      const before = await counts();
      const book = exampleBook(); setCell(book, 'Activities', 3, 'Type', 'hologram'); setCell(book, 'Quiz Questions', 3, 'Version Key', 'QV09'); setCell(book, 'Practical', 2, 'Starter Workspace', '{bad');
      const r = importer.convertWorkbook(author, workbookOf(book));
      expect(r.ok).toBe(false); expect(r.package).toBeNull();
      expect(r.issues.map((i) => i.at).sort()).toEqual(['Activities!E3', 'Practical!E2', 'Quiz Questions!C3']);
      const shipped = importer.convertWorkbook(author, buildCourseTemplate()); expect(shipped.ok).toBe(false);
      expect(await counts()).toEqual(before);
    });

    it('a package edited after conversion is refused by W8 (the browser cannot skip the checksum)', async () => {
      const org = await db.organizations.create({ data: { name: `t1t ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } });
      const author = await person(org.id, ['learning.course.author']); const pkg = importer.convertWorkbook(author, workbookOf(exampleBook())).package!;
      const tampered = JSON.parse(JSON.stringify(pkg)); tampered.course.title = 'Tampered'; const before = await counts();
      const preview = await importer.preview(author, { package: tampered }); expect(preview.valid).toBe(false); expect(preview.problems.join()).toMatch(/contentSha256/);
      const refused = await importer.importCourse(author, { package: tampered, expectedSha256: pkg.contentSha256 }).then(() => null, (e) => e);
      expect(refused).toBeInstanceOf(UnprocessableEntityException);
      expect(await counts()).toEqual(before);
    });
  });

  describe('D. a database failure rolls everything back', () => {
    it('injects a failure at the quiz pins, the objective links and the very last row: no course, lesson, rubric, question or pin remains', async () => {
      const org = await db.organizations.create({ data: { name: `t1d ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } });
      const author = await person(org.id, ['learning.course.author']); const book = exampleBook(); setCell(book, 'Course', 2, 'Title', `Rollback ${randomUUID().slice(0, 8)}`);
      const pkg = importer.convertWorkbook(author, workbookOf(book)).package!; const before = await counts();
      const failAt = (model: string, method: string) => {
        const wrap = (tx: any) => new Proxy(tx, { get(target, prop) { const value = target[prop]; if (prop === model) return new Proxy(value, { get: (m, name) => (name === method ? async () => { throw new Error(`injected failure at ${model}.${method}`); } : m[name]) }); return typeof value === 'function' ? value.bind(target) : value; } });
        const prisma = new Proxy(db as any, { get: (t, prop) => (prop === '$transaction' ? (fn: any, o: any) => t.$transaction((tx: any) => fn(wrap(tx)), o) : typeof t[prop] === 'function' ? t[prop].bind(t) : t[prop]) });
        return new CourseImportService(prisma, scope, exporter);
      };
      for (const [model, method] of [['learning_assignment_question_versions', 'create'], ['learning_lesson_prerequisites', 'create'], ['learning_activity_objectives', 'create']] as const) {
        const error = await failAt(model, method).importCourse(author, { package: JSON.parse(JSON.stringify(pkg)), expectedSha256: pkg.contentSha256 }).then(() => null, (e) => e);
        expect(error).toBeInstanceOf(UnprocessableEntityException); expect(error.getResponse()).toMatchObject({ code: 'COURSE_IMPORT_FAILED' });
        expect(JSON.stringify(error.getResponse())).not.toMatch(/injected|learning_|SELECT|Hinge/);
        expect(await counts()).toEqual(before);
      }
      const left = await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int n FROM public.learning_courses WHERE title=${String((pkg.course as any).title)}`; expect(left[0]!.n).toBe(0);
    });
  });

  describe('tenant and permission', () => {
    it('refuses (before reading the file) anyone who may not author for the school, and downloads need the same permission', async () => {
      const orgA = await db.organizations.create({ data: { name: `t1a ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } });
      const orgB = await db.organizations.create({ data: { name: `t1b ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } });
      const author = await person(orgA.id, ['learning.course.author']); const otherSchool = await person(orgB.id, ['learning.course.author']);
      const noPermission = await person(orgA.id, ['learning.classroom.manage']); const blocked = await person(orgA.id, ['learning.course.author'], { status: 'suspended' }); const nobody = await person(null, []);
      const garbage = Buffer.from('not even a workbook');
      for (const [who, org] of [[noPermission, undefined], [otherSchool, orgA.id], [author, orgB.id], [blocked, undefined], [nobody, undefined]] as const) {
        expect(() => importer.convertWorkbook(who, garbage, org)).toThrow(ForbiddenException);   // forbidden, not "invalid file": the file is never read
      }
      for (const who of [noPermission, blocked, nobody]) expect(() => importer.templateFile(who)).toThrow(ForbiddenException);
      expect(importer.templateFile(author).length).toBeGreaterThan(1000);
      const before = await counts();
      const pkg = importer.convertWorkbook(author, workbookOf(exampleBook())).package!;
      for (const [who, org] of [[otherSchool, orgA.id], [author, orgB.id], [noPermission, undefined]] as const) {
        const error = await importer.importCourse(who, { package: JSON.parse(JSON.stringify(pkg)), expectedSha256: pkg.contentSha256, organizationId: org, allowDuplicate: true }).then(() => null, (e) => e);
        expect(error).toBeInstanceOf(ForbiddenException);
      }
      expect(await counts()).toEqual(before);
    });

    it('the school and owner come from the account: a workbook cannot name them, and the course lands in the caller\'s school', async () => {
      const orgA = await db.organizations.create({ data: { name: `t1o ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } });
      const author = await person(orgA.id, ['learning.course.author']);
      const book = exampleBook(); book['Course'][0].push('Organization Id', 'Created By'); book['Course'][1].push(randomUUID(), randomUUID());
      const conversion = importer.convertWorkbook(author, workbookOf(book));
      expect(conversion.ok).toBe(false); // a UUID in any cell is refused outright
      const clean = exampleBook(); setCell(clean, 'Course', 2, 'Title', `Owner ${randomUUID().slice(0, 8)}`);
      const pkg = importer.convertWorkbook(author, workbookOf(clean)).package!; expect(JSON.stringify(pkg)).not.toMatch(/organization|createdBy|created_by/i);
      const result = await importer.importCourse(author, { package: pkg, expectedSha256: pkg.contentSha256 });
      expect(await db.learning_courses.findUnique({ where: { id: result.courseId } })).toMatchObject({ organization_id: orgA.id, status: 'draft' });
    });

    it('a System Administrator imports a global draft; the template converts for them without choosing a school', async () => {
      const admin = await person(null, [], { systemRoleCodes: ['system_admin'], systemPermissions: ['org.manage'] });
      const book = exampleBook(); setCell(book, 'Course', 2, 'Title', `Global ${randomUUID().slice(0, 8)}`);
      const pkg = importer.convertWorkbook(admin, workbookOf(book)).package!;
      const result = await importer.importCourse(admin, { package: pkg, expectedSha256: pkg.contentSha256 });
      expect(await db.learning_courses.findUnique({ where: { id: result.courseId } })).toMatchObject({ organization_id: null, status: 'draft' });
    });
  });

  it('never prints answer keys or starter code into the conversion failure message', () => {
    const author = { authUserId: 'a', vistaUserId: randomUUID(), email: 'i@test', status: 'active', systemRoleCodes: ['system_admin'], systemPermissions: ['org.manage'], memberships: [] } as never;
    const book = exampleBook(); setCell(book, 'Question Versions', 2, 'Correct Answer', 'D');
    const r = convertCourseWorkbook(workbookOf(book)); expect(JSON.stringify(r.issues)).not.toMatch(/A hinge that turns/);
    expect(importer.convertWorkbook(author, workbookOf(book)).ok).toBe(false);
  });
});
