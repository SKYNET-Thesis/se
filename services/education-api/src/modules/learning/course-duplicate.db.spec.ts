import { randomUUID } from 'node:crypto';
import { CourseExportService } from './course-export.service';
import { CourseImportService } from './course-import.service';
import { createExportFixture } from './course-export.fixture';
import { createDb, describeDb, type Db } from './db-test-support';
import { LearningScopeService } from './learning-scope.service';
import { exampleBook, setCell, workbookOf, type Book } from './course-xlsx.test-support';

/** COURSE-T1 final review: what exactly counts as "the same content" (W8 duplicates(), extended to compare by import plan). Real PostgreSQL, disposable database only. */
describeDb('duplicate detection (COURSE-T1 review)', () => {
  jest.setTimeout(180_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let importer: CourseImportService; let exporter: CourseExportService; let scope: LearningScopeService; let author: never; let other: never; let orgA: string;
  const person = async (org: string) => { const u = await db.users.create({ data: { full_name: 'D', signup_method: 'admin_created', status: 'active' } });
    return { authUserId: 'a', vistaUserId: u.id, email: 'd@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [{ id: randomUUID(), organizationId: org, roleCode: 'instructor', status: 'active', permissions: ['learning.course.author'] }] } as never; };
  const pkgOf = (who: never, book: Book) => { const r = importer.convertWorkbook(who, workbookOf(book)); expect(r.issues).toEqual([]); return JSON.parse(JSON.stringify(r.package)); };
  const book = (title: string) => { const b = exampleBook(); setCell(b, 'Course', 2, 'Title', title); return b; };
  const dupState = async (who: never, pkg: unknown) => { const p = await importer.preview(who, { package: pkg }); return { same: p.duplicates.map((d) => d.sameContent), codes: p.warnings.map((w) => w.code) }; };

  beforeAll(async () => { await db.$connect(); scope = new LearningScopeService(db as never); exporter = new CourseExportService(db as never, scope); importer = new CourseImportService(db as never, scope, exporter);
    orgA = (await db.organizations.create({ data: { name: `dup A ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } })).id; author = await person(orgA);
    other = await person((await db.organizations.create({ data: { name: `dup B ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } })).id); });
  afterAll(async () => { await db.$disconnect(); });

  const title = `Dup ${randomUUID().slice(0, 8)}`;
  let base: any;
  it('1. the same workbook twice is a duplicate (also after the first import, which could not keep the record-only resource)', async () => {
    base = pkgOf(author, book(title));
    expect(await dupState(author, base)).toEqual({ same: [], codes: expect.not.arrayContaining(['SAME_TITLE', 'DUPLICATE_CONTENT']) });
    await importer.importCourse(author, { package: JSON.parse(JSON.stringify(base)), expectedSha256: base.contentSha256 });
    const again = await dupState(author, pkgOf(author, book(title)));
    expect(again.same).toEqual([true]); expect(again.codes).toContain('DUPLICATE_CONTENT');
  });

  const variants: Array<[string, (b: Book) => void]> = [
    ['3. lesson content (reading text)', (b) => setCell(b, 'Activities', 2, 'Reading Text', 'Different lesson text.')],
    ['3b. module summary', (b) => setCell(b, 'Modules', 2, 'Summary', 'Another summary')],
    ['4a. quiz points', (b) => setCell(b, 'Quiz Questions', 2, 'Points', '4')],
    ['4b. answer key', (b) => { setCell(b, 'Question Versions', 2, 'Correct Answer', 'A'); }],
    ['4c. question stem', (b) => setCell(b, 'Question Versions', 2, 'Stem', 'What is a joint, really?')],
    ['4d. rubric points', (b) => setCell(b, 'Rubrics', 2, 'Max Points', '9')],
    ['4e. rubric descriptor', (b) => setCell(b, 'Rubrics', 2, 'Level 2', 'Slightly')],
    ['5a. Python starter', (b) => setCell(b, 'Practical', 3, 'Starter Code', 'robot.home()\n')],
    ['5b. Blockly workspace', (b) => setCell(b, 'Practical', 2, 'Starter Workspace', '{"blocks":{"languageVersion":0,"blocks":[{"type":"so101_start","x":0,"y":0}]}}')],
    ['5c. simulation criteria', (b) => setCell(b, 'Practical', 2, 'Simulation Criteria', '{"version":1,"requiredOps":["home"],"endsAtHome":false,"maxDurationS":30}')],
    ['2. description only', (b) => setCell(b, 'Course', 2, 'Description', 'Another description')],
    ['2b. section title', (b) => setCell(b, 'Sections', 2, 'Title', 'Intro v2')],
  ];
  it.each(variants)('same title, %s changed => NOT the same content (only a same-title warning)', async (_n, edit) => {
    const b = book(title); edit(b); const s = await dupState(author, pkgOf(author, b));
    expect(s.same.length).toBeGreaterThan(0); expect(s.same.every((x) => x === false)).toBe(true); expect(s.codes).toContain('SAME_TITLE'); expect(s.codes).not.toContain('DUPLICATE_CONTENT');
  });

  it('8. media is record-only: adding, removing or renaming a Resources row neither hides a duplicate nor invents one', async () => {
    const noRes = book(title); noRes['Resources'].splice(1); expect((await dupState(author, pkgOf(author, noRes))).same).toEqual([true]);
    const renamed = book(title); setCell(renamed, 'Resources', 2, 'File Name', 'other.png'); expect((await dupState(author, pkgOf(author, renamed))).same).toEqual([true]);
    const edited = book(title); setCell(edited, 'Resources', 2, 'File Name', 'other.png'); setCell(edited, 'Activities', 2, 'Reading Text', 'changed'); expect((await dupState(author, pkgOf(author, edited))).same).toEqual([false]);
  });

  it('6. never compares across tenants: another school sees no duplicate at all, and the import creates its own course', async () => {
    const p = await importer.preview(other, { package: pkgOf(other, book(title)) });
    expect(p.duplicates).toEqual([]); expect(p.warnings.map((w) => w.code)).not.toContain('SAME_TITLE'); expect(p.warnings.map((w) => w.code)).not.toContain('DUPLICATE_CONTENT');
    const pkg = pkgOf(other, book(title)); const r = await importer.importCourse(other, { package: pkg, expectedSha256: pkg.contentSha256 }); expect(r.status).toBe('draft');
  });

  it('7. W8 JSON policy is unchanged: the exported source is a duplicate by checksum, a copy imported from it is one by plan, an edited package is not', async () => {
    const fx = await createExportFixture(db); const a = await person(fx.orgA.id); const pkg = (await exporter.exportCourse(a, fx.course.id)).package as any;
    let p = await importer.preview(a, { package: JSON.parse(JSON.stringify(pkg)) }); expect(p.duplicates).toEqual([expect.objectContaining({ courseId: fx.course.id, sameContent: true })]);
    await importer.importCourse(a, { package: JSON.parse(JSON.stringify(pkg)), expectedSha256: pkg.contentSha256, allowDuplicate: true });
    p = await importer.preview(a, { package: JSON.parse(JSON.stringify(pkg)) }); expect(p.duplicates.filter((d) => d.sameContent)).toHaveLength(2);
    const edited = JSON.parse(JSON.stringify(pkg)); edited.modules[0].title = 'Edited module'; const { createHash } = await import('node:crypto'); const { canonicalJson } = await import('./course-package');
    const { exportedAt: _e, contentSha256: _c, ...rest } = edited; void _e; void _c; edited.contentSha256 = createHash('sha256').update(canonicalJson(rest)).digest('hex');
    p = await importer.preview(a, { package: edited }); expect(p.duplicates.every((d) => !d.sameContent)).toBe(true); expect(p.warnings.map((w) => w.code)).toContain('SAME_TITLE');
    const err = await importer.importCourse(a, { package: JSON.parse(JSON.stringify(pkg)), expectedSha256: pkg.contentSha256 }).then(() => null, (e) => e); expect(err.getResponse()).toMatchObject({ code: 'DUPLICATE_CONTENT' });
  });
});
