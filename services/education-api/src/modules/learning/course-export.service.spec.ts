import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { Response } from 'express';
import { CourseExportController } from './course-export.controller';
import { CourseExportService, exportFileName } from './course-export.service';
import { IDS, rows } from './course-package.test-data';
import { LearningScopeService } from './learning-scope.service';
import { validateCoursePackage } from './course-package';

const COURSE = '11111111-1111-4111-8111-111111111111';
const SCHOOL = '22222222-2222-4222-8222-222222222222';
const OTHER_SCHOOL = '33333333-3333-4333-8333-333333333333';
const base = { authUserId: 'a', vistaUserId: 'u', email: 'x@example.test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [] };
const authorUser = { ...base, memberships: [{ organizationId: SCHOOL, status: 'active', permissions: ['learning.course.author'] }] };
const author = authorUser as never;
const teacherOnly = { ...base, memberships: [{ organizationId: SCHOOL, status: 'active', permissions: ['learning.classroom.manage'] }] } as never;
const otherSchoolAuthor = { ...base, memberships: [{ organizationId: OTHER_SCHOOL, status: 'active', permissions: ['learning.course.author'] }] } as never;
const sysAdmin = { ...base, systemPermissions: ['org.manage'] } as never;

/** A fake database: answers each raw query by the table it reads, and records every statement so the test can prove nothing is written. */
function fakeDb(owner: string | null | 'missing', data = rows()) {
  const statements: string[] = [];
  const answer = (sql: string): unknown[] => {
    if (/FROM public\.learning_courses WHERE id=/.test(sql) && /SELECT organization_id/.test(sql)) return owner === 'missing' ? [] : [{ organization_id: owner }];
    if (/FROM public\.learning_courses c LEFT JOIN/.test(sql)) return [{ title: data.course.title, description: data.course.description, tags: data.course.tags, level_code: 'L1', level_title: 'Beginner', prerequisite_count: 0 }];
    const map: Array<[RegExp, unknown[]]> = [
      [/FROM public\.learning_challenges ch WHERE/, data.challenges ?? []], [/FROM public\.learning_challenge_conditions/, data.challengeConditions ?? []], [/FROM public\.learning_challenge_objects/, data.challengeObjects ?? []],
      [/FROM public\.learning_lesson_prerequisites/, data.prerequisites], [/FROM public\.learning_lessons WHERE/, data.lessons],
      [/FROM public\.learning_objective_competencies/, data.competencies], [/FROM public\.learning_objectives/, data.objectives],
      [/FROM public\.learning_activity_objectives/, data.activityObjectives], [/FROM public\.learning_activities/, data.activities], [/FROM public\.learning_sections/, data.sections],
      [/FROM public\.learning_rubric_criteria/, data.rubric], [/FROM public\.learning_assignments a/, data.assignments],
      [/FROM public\.learning_question_version_objectives/, data.versionObjectives], [/FROM public\.learning_question_versions/, data.versions],
      [/FROM public\.learning_questions/, data.questions], [/FROM public\.learning_assignment_question_versions/, data.quizQuestions], [/FROM public\.learning_media_assets/, data.media],
    ];
    const hit = map.find(([re]) => re.test(sql));
    if (!hit) throw new Error(`unexpected query: ${sql.slice(0, 80)}`);
    return hit[1];
  };
  const queryRaw = jest.fn(async (strings: TemplateStringsArray) => { const sql = strings.join('?'); statements.push(sql); return answer(sql); });
  const tx = { $queryRaw: queryRaw };
  const transaction = jest.fn(async (fn: (t: typeof tx) => unknown, options?: unknown) => { void options; return fn(tx); });
  const prisma = { $queryRaw: queryRaw, $transaction: transaction, $executeRaw: jest.fn(), $executeRawUnsafe: jest.fn() };
  return { prisma, statements, transaction };
}
const make = (owner: string | null | 'missing', data = rows()) => { const db = fakeDb(owner, data); const scope = new LearningScopeService(db.prisma as never); return { ...db, service: new CourseExportService(db.prisma as never, scope) }; };

describe('CourseExportService', () => {
  it('exports a course to an author of the owning school: a valid package, a clear file name, a read-only snapshot', async () => {
    const { service, statements, transaction, prisma } = make(SCHOOL);
    const { fileName, package: pkg } = await service.exportCourse(author, COURSE);
    expect(fileName).toMatch(/^vista-course-introduction-to-robotics-so-101-\d{8}\.json$/);
    expect(validateCoursePackage(pkg)).toEqual([]);
    expect(pkg.modules).toHaveLength(2);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'RepeatableRead' });
    // read-only: every statement is a SELECT, and no write helper was touched
    expect(statements.every((s) => /^\s*SELECT/i.test(s))).toBe(true);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });
  it('never reads student, account, enrolment, robot or credential tables, and leaves classroom copies out', async () => {
    const { service, statements } = make(SCHOOL);
    await service.exportCourse(author, COURSE);
    const sql = statements.join('\n');
    for (const table of ['learning_submissions', 'learning_attempts', 'learning_grades', 'learning_enrollments', 'learning_classroom_members', 'users', 'memberships', 'robot_devices', 'robot_resources', 'python_lab_jobs', 'python_robot_executions', 'station']) expect(sql).not.toContain(table);
    expect(sql).toContain('NOT a.classroom_authored');
    expect(statements.filter((s) => /learning_(assignments|rubric_criteria|assignment_question_versions)/.test(s)).every((s) => s.includes('NOT a.classroom_authored'))).toBe(true);
  });
  it('lets a System Administrator export a global course, and only them', async () => {
    await expect(make(null).service.exportCourse(sysAdmin, COURSE)).resolves.toBeDefined();
    await expect(make(null).service.exportCourse(author, COURSE)).rejects.toBeInstanceOf(NotFoundException);
  });
  it('blocks, with the same 404 as a missing course and before any content is read: a school member without author permission, another school, a missing course, an inactive account', async () => {
    for (const [who, owner] of [[teacherOnly, SCHOOL], [otherSchoolAuthor, SCHOOL], [author, 'missing'], [{ ...authorUser, status: 'suspended' }, SCHOOL]] as const) {
      const { service, transaction } = make(owner);
      await expect(service.exportCourse(who as never, COURSE)).rejects.toThrow(new NotFoundException('Course was not found.'));
      expect(transaction).not.toHaveBeenCalled();
    }
  });
  it('refuses to report success for an incomplete package: a required reference outside the course gives 422 and no file', async () => {
    const data = rows(); data.activities[2]!.content_ref = { kind: 'assignment', id: IDS.foreign };
    const { service } = make(SCHOOL, data);
    const failure = await service.exportCourse(author, COURSE).catch((e) => e);
    expect(failure).toBeInstanceOf(UnprocessableEntityException);
    expect(failure.getResponse()).toMatchObject({ code: 'COURSE_EXPORT_INVALID', problems: [expect.stringContaining('required reference cannot be packaged')] });
    expect(JSON.stringify(failure.getResponse())).not.toContain(IDS.foreign);
  });
  it('refuses a course whose content carries a secret', async () => {
    const data = rows(); data.lessons[0]!.content = { note: 'x', apiKey: 'abc' };
    await expect(make(SCHOOL, data).service.exportCourse(author, COURSE)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});

describe('exportFileName', () => {
  const day = new Date('2026-12-10T23:30:00Z');
  it('is ASCII, lower case, dated and safe in a header', () => {
    expect(exportFileName('Lập trình Robot — Đại cương', day)).toBe('vista-course-lap-trinh-robot-dai-cuong-20261210.json');
    expect(exportFileName('A "quoted" /name\\ with\r\nbreaks', day)).toBe('vista-course-a-quoted-name-with-breaks-20261210.json');
  });
  it('falls back for a title with no usable letters and caps the length', () => {
    expect(exportFileName('日本語', day)).toBe('vista-course-course-20261210.json');
    expect(exportFileName('x'.repeat(200), day).length).toBeLessThan(90);
  });
});

describe('CourseExportController', () => {
  it('sends the package as a never-cached attachment under the server file name', async () => {
    const pkg = { format: 'vista-course-package' };
    const exportCourse = jest.fn().mockResolvedValue({ fileName: 'vista-course-x-20261210.json', package: pkg });
    const res = { setHeader: jest.fn() } as unknown as Response;
    const body = await new CourseExportController({ exportCourse } as never).exportCourse(author, COURSE, res);
    expect(body).toBe(pkg);
    expect(exportCourse).toHaveBeenCalledWith(author, COURSE);
    expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', 'attachment; filename="vista-course-x-20261210.json"');
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });
  it('sets no header when the export fails', async () => {
    const res = { setHeader: jest.fn() } as unknown as Response;
    await expect(new CourseExportController({ exportCourse: jest.fn().mockRejectedValue(new NotFoundException()) } as never).exportCourse(author, COURSE, res)).rejects.toBeInstanceOf(NotFoundException);
    expect(res.setHeader).not.toHaveBeenCalled();
  });
});
