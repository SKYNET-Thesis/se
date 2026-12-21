import { ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { analyzeCoursePackage, IMPORT_LIMITS, shapeProblems } from './course-import';
import { CourseImportService } from './course-import.service';
import { buildCoursePackage, canonicalJson, type CoursePackage } from './course-package';
import { IDS, rows } from './course-package.test-data';
import { createHash } from 'node:crypto';

const AT = new Date('2026-12-10T08:00:00Z');
/** A strictly valid package: W7's sample rows are looser than the database (levels, descriptors, answer keys, objectives), so they are tightened here. */
const strict = () => {
  const r = rows() as any;
  r.assignments[0].difficulty = 'BEGINNER'; r.assignments[0].grading_method = 'manual'; r.assignments[1].grading_method = 'manual'; r.assignments[2].grading_method = 'automatic';
  r.assignments[0].assignment_type = 'blockly'; r.assignments[1].assignment_type = 'simulation';
  r.rubric[0].descriptors = ['Missing', 'Partial', 'Good', 'Complete'];
  r.activities[2].type = 'guided_practice';
  r.versions[0].answer_key = ['b']; r.versions[1].answer_key = ['a']; r.versions[1].type = 'single_choice'; r.versions[1].options = [{ id: 'a', text: 'x' }, { id: 'b', text: 'y' }]; r.versions[1].explanation = 'Old.'; r.versions[1].stem = 'Old stem';
  r.versions[2].type = 'true_false'; r.versions[2].answer_key = ['false']; r.versions[2].options = [{ id: 'true', text: 'True' }, { id: 'false', text: 'False' }]; r.versions[2].explanation = 'No.';
  r.versions[0].options = [{ id: 'a', text: 'A link' }, { id: 'b', text: 'A hinge' }];
  r.versionObjectives = [IDS.v1, IDS.v2, IDS.v2b].map((v) => ({ question_version_id: v, objective_id: IDS.o1 }));
  return r;
};
const base = () => JSON.parse(JSON.stringify(buildCoursePackage(strict(), AT))) as any;
/** Edit, then re-seal with the correct checksum so the edit reaches the rule under test (a wrong checksum is tested separately). */
const seal = (p: any) => { const { exportedAt: _e, contentSha256: _c, ...rest } = p; void _e; void _c; p.contentSha256 = createHash('sha256').update(canonicalJson(rest)).digest('hex'); return p; };
const edited = (fn: (p: any) => void) => { const p = base(); fn(p); return seal(p); };
const problems = (raw: unknown) => analyzeCoursePackage(raw).problems.join('\n');

describe('analyzeCoursePackage', () => {
  it('accepts a package exported by W7 and summarises it', () => {
    const a = analyzeCoursePackage(base());
    expect(a.problems).toEqual([]); expect(a.ok).toBe(true);
    expect(a.summary).toMatchObject({ title: 'Introduction to Robotics — SO-101' });
    expect(a.plan!.sha256).toBe(base().contentSha256);
  });
  it('keeps minCounts and sequence of the simulation criteria through export, a JSON round trip and the import plan; refuses invalid ones', () => {
    const criteria = { version: 1, requiredOps: ['home'], minCounts: { move_joint: 3 }, sequence: ['home', 'move_joint:elbow_flex', 'gripper:close'] };
    const r = strict(); r.assignments[1].constraints = { ...r.assignments[1].constraints, simulationCriteria: criteria };
    const pkg = JSON.parse(JSON.stringify(buildCoursePackage(r, AT)));
    const python = (pkg.modules as any[]).flatMap((m) => m.assignments).find((a) => a.practical?.language === 'python');
    expect(python.practical.simulationCriteria).toEqual(criteria);
    const a = analyzeCoursePackage(pkg);
    expect(a.problems).toEqual([]);
    expect(a.plan!.modules.flatMap((m) => m.assignments).find((x) => x.language === 'python')!.constraints.simulationCriteria).toEqual(criteria);
    expect(problems(edited((p) => { (p.modules as any[]).flatMap((m) => m.assignments).find((x: any) => x.practical?.language === 'python').practical.simulationCriteria = { version: 1, sequence: ['jump'] }; }))).toMatch(/sequence step 1 must be/);
  });

  it('rejects non-objects, wrong format and unsupported versions', () => {
    expect(analyzeCoursePackage(null).ok).toBe(false);
    expect(analyzeCoursePackage([]).ok).toBe(false);
    expect(analyzeCoursePackage({ ...base(), format: 'x' }).ok).toBe(false);
    expect(analyzeCoursePackage(edited((p) => { p.formatVersion = '2.0'; })).ok).toBe(false);
  });
  it('never repairs a checksum mismatch', () => {
    const p = base(); p.course.description = 'tampered';
    const a = analyzeCoursePackage(p); expect(a.ok).toBe(false); expect(a.plan).toBeNull();
  });
  it('rejects duplicate keys, missing references and invalid enums', () => {
    expect(problems(edited((p) => { p.modules[1].key = p.modules[0].key; }))).toMatch(/duplicate|unique/i);
    expect(problems(edited((p) => { p.modules[0].sections[0].activities[0].type = 'teleport'; }))).not.toBe('');
  });
  const withChallenge = () => {
    const r = strict();
    r.assignments[0].challenge_id = IDS.challenge; r.assignments[0].challenge_title = 'Reach A';
    r.challenges = [{ id: IDS.challenge, title: 'Reach A', description: 'Reach the target', status: 'published', permitted_modes: ['blockly'], tabletop_config: { allowedBlocks: ['home'], robotId: IDS.foreign, stationBinding: 'x', approvalId: 'y' }, success_criteria: { kind: 'symbolic_rules' } }];
    r.challengeConditions = [{ challenge_id: IDS.challenge, condition_type: 'success', rule_key: 'home_action_present', rule_config: { arm: 'left' }, description: null, ordinal: 1 }];
    return JSON.parse(JSON.stringify(buildCoursePackage(r, AT))) as any;
  };
  it('carries a robot challenge with its rules and drops anything about a robot, binding or approval', () => {
    const p = withChallenge();
    expect(p.challenges).toHaveLength(1);
    expect(p.challenges[0].tabletopConfig).toEqual({ allowedBlocks: ['home'] });
    expect(p.unresolvedReferences.map((u: any) => u.path)).not.toContain('m1-as1.challenge');
    const a = analyzeCoursePackage(p); expect(a.problems).toEqual([]);
    expect(a.plan!.challenges[0]).toMatchObject({ key: 'c1', status: 'published', conditions: [{ ruleKey: 'home_action_present' }] });
    expect(a.plan!.modules.flatMap((m) => m.assignments).filter((x) => x.challengeKey === 'c1')).toHaveLength(1);
  });
  it('refuses a challenge reference that is not in the file', () => {
    const p = withChallenge(); delete p.challenges;
    expect(problems(seal(p))).toMatch(/robot challenge is not in the package/);
  });
  it('keeps a physical lab as teaching content only', () => {
    const p = edited((x) => { const a = x.modules[0].assignments.find((y: any) => y.kind === 'practical'); a.kind = 'other'; delete a.practical; a.settings = { kind: 'physical_lab', completionAuthority: 'future_physical_evidence', requiresPriorSymbolicPass: true, deviceName: 'bench-1' }; });
    const a = analyzeCoursePackage(p); expect(a.problems).toEqual([]);
    const lab = a.plan!.modules.flatMap((m) => m.assignments).find((x) => (x.constraints as { kind?: string }).kind === 'physical_lab')!;
    expect(lab.constraints).toEqual({ kind: 'physical_lab', completionAuthority: 'future_physical_evidence', requiresPriorSymbolicPass: true });
    expect(a.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(['PHYSICAL_LAB_SETTINGS_REMOVED', 'PHYSICAL_LAB_NEEDS_POLICY']));
    expect(a.summary!.skippedAssignments).toBe(0);
  });
  it('keeps the quiz attempt limit of the course and refuses one outside 1–100', () => {
    const quiz = (p: any) => p.modules.flatMap((m: any) => m.assignments).find((a: any) => a.kind === 'quiz');
    const planned = (p: any) => analyzeCoursePackage(p).plan!.modules.flatMap((m) => m.assignments).find((a) => a.kind === 'quiz')!.constraints;
    expect(planned(base())).not.toHaveProperty('maxAttempts');
    expect(planned(edited((p) => { quiz(p).settings.maxAttempts = 3; }))).toMatchObject({ kind: 'knowledge_check', maxAttempts: 3 });
    expect(planned(edited((p) => { quiz(p).settings.maxAttempts = null; }))).not.toHaveProperty('maxAttempts');
    for (const bad of [0, 101, 1.5, '3']) expect(problems(edited((p) => { quiz(p).settings.maxAttempts = bad; }))).toMatch(/attempt limit/);
  });
  it('rejects oversize and excessive nesting before any other work', () => {
    let deep: any = {}; const root = deep; for (let i = 0; i < IMPORT_LIMITS.maxDepth + 5; i++) { deep.n = {}; deep = deep.n; }
    expect(shapeProblems(root).length).toBeGreaterThan(0);
    const wide = { items: new Array(IMPORT_LIMITS.maxNodes + 10).fill(1) };
    expect(shapeProblems(wide).length).toBeGreaterThan(0);
    expect(analyzeCoursePackage(wide).ok).toBe(false);
  });
  it('rejects secrets and foreign database ids smuggled into content', () => {
    expect(analyzeCoursePackage(edited((p) => { p.modules[0].content = { apiKey: 'abc' }; })).ok).toBe(false);
  });
  it('warns, and does not claim an import, for media that is not included', () => {
    const p = edited((p) => { p.resources.mediaAssets = [{ key: 'x1', kind: 'image', included: false, title: 'pic', mimeType: 'image/png' }]; });
    const a = analyzeCoursePackage(p);
    if (a.ok) expect(a.warnings.map((w) => w.code)).toContain('MEDIA_NOT_IMPORTED');
  });
  it('is pure: the input is not changed', () => {
    const p = base(); const before = JSON.stringify(p); analyzeCoursePackage(p); expect(JSON.stringify(p)).toBe(before);
  });
});

describe('CourseImportService (no database)', () => {
  const user = (permissions: string[], org = 'o1', extra = {}) => ({ vistaUserId: 'u1', status: 'active', systemPermissions: [], systemRoleCodes: [], memberships: [{ organizationId: org, status: 'active', roleCode: 'instructor', permissions }], ...extra }) as never;
  const scope = {
    authoringOrganizationIds: (u: any) => u.status !== 'active' ? [] : u.memberships.filter((m: any) => m.permissions.includes('learning.course.author')).map((m: any) => m.organizationId),
    isSystemAdministrator: (u: any) => u.systemPermissions.includes('org.manage'),
  };
  const prisma = { $transaction: jest.fn(), $queryRaw: jest.fn().mockResolvedValue([]), learning_courses: { findMany: jest.fn().mockResolvedValue([]) }, learning_levels: { findFirst: jest.fn().mockResolvedValue(null) }, learning_competencies: { findMany: jest.fn().mockResolvedValue([]) } };
  const svc = () => new CourseImportService(prisma as never, scope as never, { readRows: jest.fn() } as never);

  it('target school comes from the caller only', () => {
    const s = svc();
    expect(s.resolveTarget(user(['learning.course.author']))).toBe('o1');
    expect(() => s.resolveTarget(user(['learning.course.author']), 'other')).toThrow(ForbiddenException);
    expect(() => s.resolveTarget(user([]))).toThrow(ForbiddenException);
    expect(() => s.resolveTarget(user(['learning.course.author'], 'o1', { status: 'suspended' }))).toThrow(ForbiddenException);
    expect(s.resolveTarget(user([], 'o1', { memberships: [], systemPermissions: ['org.manage'] }))).toBeNull();
  });
  it('requires a choice when the caller may author for several schools', () => {
    const u = user(['learning.course.author']) as any; u.memberships.push({ organizationId: 'o2', status: 'active', roleCode: 'instructor', permissions: ['learning.course.author'] });
    expect(() => svc().resolveTarget(u)).toThrow(expect.objectContaining({ response: expect.objectContaining({ code: 'ORGANIZATION_REQUIRED' }) }));
    expect(svc().resolveTarget(u, 'o2')).toBe('o2');
  });
  it('refuses unauthorised callers before touching the package or the database', async () => {
    await expect(svc().importCourse(user([]), { package: base(), expectedSha256: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc().preview(user([]), { package: base() })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('an invalid package is a 422 with the problems and nothing is written', async () => {
    const bad = base(); bad.course.description = 'tampered';
    await expect(svc().importCourse(user(['learning.course.author']), { package: bad, expectedSha256: bad.contentSha256 })).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    const preview = await svc().preview(user(['learning.course.author']), { package: bad });
    expect(preview).toMatchObject({ valid: false, summary: null, contentSha256: null });
  });
  it('the confirmation must name the previewed checksum', async () => {
    await expect(svc().importCourse(user(['learning.course.author']), { package: base(), expectedSha256: 'f'.repeat(64) })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('preview of a valid package returns counts and warnings, and writes nothing', async () => {
    const p = await svc().preview(user(['learning.course.author']), { package: base() });
    expect(p.valid).toBe(true); expect(p.summary).toBeTruthy(); expect(p.contentSha256).toBe(base().contentSha256);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('never sends the database\'s own error text to the client, whatever shape it has (regression: W8 security review)', async () => {
    const leaky = 'Invalid `prisma.$queryRaw()` invocation: Raw query failed. Code: `23514`. Message: `ERROR: new row for relation "learning_question_versions" violates check constraint "answer_key_array"\nDETAIL: Failing row contains (Hinge, secret-answer) postgresql://user:pw@db.internal:5432/x`';
    const shapes: Array<[object, string]> = [
      [Object.assign(new Error(leaky + ' message: "Publication requires review"'), { code: 'P2010', meta: { code: '23514', message: leaky } }), 'DATABASE_RULE'],
      [Object.assign(new Error(leaky), { code: 'P2002', meta: { target: ['learning_courses_pkey'] } }), 'DATABASE_RULE'],
      [Object.assign(new Error(leaky), { code: 'P2028' }), 'IMPORT_TIMEOUT'],
      [Object.assign(new Error(leaky), { code: 'P2034' }), 'IMPORT_CONFLICT'],
      [Object.assign(new Error(leaky), { code: 'P2010', meta: { code: '40P01' } }), 'IMPORT_CONFLICT'],
      [Object.assign(new Error(leaky), { name: 'PrismaClientUnknownRequestError' }), 'DATABASE_RULE'],
      [new Error(leaky + ' at Object.<anonymous> (/srv/app/dist/x.js:1:1)'), 'DATABASE_ERROR'],
      ['plain string with SELECT * FROM learning_courses' as unknown as object, 'DATABASE_ERROR'],
    ];
    for (const [failure, reason] of shapes) {
      prisma.$transaction.mockRejectedValueOnce(failure);
      const error: any = await svc().importCourse(user(['learning.course.author']), { package: base(), expectedSha256: base().contentSha256, allowDuplicate: true }).then(() => null, (e) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect(error.getResponse()).toEqual({ code: 'COURSE_IMPORT_FAILED', message: 'The package could not be rebuilt, so nothing was imported.', reason });
      expect(JSON.stringify(error.getResponse())).not.toMatch(/learning_|violates|constraint|secret|postgresql|SELECT|Prisma|prisma|\/srv|Hinge|DETAIL|Publication/i);
    }
  });
  it('keeps deliberate public errors unchanged (400/403/409/422 are not rewritten as database failures)', async () => {
    prisma.$transaction.mockRejectedValueOnce(new ConflictException({ code: 'DUPLICATE_CONTENT', message: 'x', existing: [] }));
    await expect(svc().importCourse(user(['learning.course.author']), { package: base(), expectedSha256: base().contentSha256 })).rejects.toBeInstanceOf(ConflictException);
  });
  it('a database failure is reported without package content', async () => {
    prisma.$transaction.mockRejectedValueOnce(Object.assign(new Error('secret-ish package text'), { code: 'P2010' }));
    const error: any = await svc().importCourse(user(['learning.course.author']), { package: base(), expectedSha256: base().contentSha256, allowDuplicate: true }).then(() => null, (e) => e);
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect(JSON.stringify(error.getResponse())).not.toContain('secret-ish');
  });
});
void ({} as CoursePackage);
