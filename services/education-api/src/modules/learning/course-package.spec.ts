import { buildCoursePackage, canonicalJson, findSensitiveData, validateCoursePackage, COURSE_PACKAGE_FORMAT, COURSE_PACKAGE_FORMAT_VERSION, type CoursePackage } from './course-package';
import { CRITERIA, IDS, rows, WORKSPACE } from './course-package.test-data';

const AT = new Date('2026-12-10T08:00:00Z');
const build = (mutate?: (r: ReturnType<typeof rows>) => void, at = AT) => { const r = rows(); mutate?.(r); return buildCoursePackage(r, at); };
const find = <T extends Record<string, any>>(items: unknown[], key: string) => (items as T[]).find((x) => x.key === key)!;

describe('Course package: structure', () => {
  const pkg = build();
  it('has the versioned header, course metadata and a valid, self-consistent document', () => {
    expect(pkg).toMatchObject({ format: COURSE_PACKAGE_FORMAT, formatVersion: COURSE_PACKAGE_FORMAT_VERSION, schemaVersion: 1, containsAnswerKeys: true, exportedAt: '2026-12-10T08:00:00.000Z' });
    expect(pkg.course).toEqual({ title: 'Introduction to Robotics — SO-101', description: 'Learn robot programming.', tags: ['blockly', 'robotics'], level: { code: 'L1', title: 'Beginner' } });
    expect(pkg.contentSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(validateCoursePackage(pkg)).toEqual([]);
  });
  it('keeps modules, sections, activities and questions in their order, whatever order the rows arrive in', () => {
    expect(pkg.modules.map((m: any) => [m.key, m.title])).toEqual([['m1', 'Blockly Level 1'], ['m2', 'Python Level 2']]);
    const m1: any = pkg.modules[0];
    expect(m1.sections.map((s: any) => [s.key, s.title])).toEqual([['m1-s1', 'First'], ['m1-s2', 'Second']]);
    expect(m1.sections[0].activities.map((a: any) => [a.key, a.title])).toEqual([['m1-s1-a1', 'First activity'], ['m1-s1-a2', 'Second activity']]);
    expect((pkg.questionBank as any[]).map((q) => q.code)).toEqual(['Q-1', 'Q-2']);
    expect(m1.sections[0].activities[0].objectiveKeys).toEqual(['m1-o1']);
    expect(m1.objectives[0].competencies).toEqual([{ code: 'SEQ', weight: 1 }]);
    expect((pkg.modules[1] as any).prerequisites).toEqual([{ moduleKey: 'm1', required: true, minimumScore: 60 }]);
  });
  it('identifies everything by local keys: no database identifier survives anywhere in the document', () => {
    const text = JSON.stringify(pkg);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    // ids inside content are rewritten to the local key, so links survive
    expect((find(pkg.modules, 'm1') as any).content.hero).toBe('r1');
    expect(find((find(pkg.modules, 'm1') as any).sections[0].activities, 'm1-s1-a2').content.blocks[0].assetId).toBe('r1');
    expect(find((find(pkg.modules, 'm2') as any).sections[0].activities, 'm2-s1-a1').contentRef).toEqual({ kind: 'assignment', id: 'm2-as1' });
  });
  it('lists media as metadata only and says so', () => {
    expect(pkg.resources).toMatchObject({ policy: 'metadata-only', mediaAssets: [{ key: 'r1', filename: 'arm.png', mimeType: 'image/png', sizeBytes: 1234, included: false }] });
  });
});

describe('Course package: practical templates, quiz and rubric', () => {
  const pkg = build();
  const assignments = (pkg.modules as any[]).flatMap((m) => m.assignments);
  const blockly = assignments.find((a) => a.title.startsWith('Blockly'));
  const python = assignments.find((a) => a.title.startsWith('Python'));
  const quiz = assignments.find((a) => a.kind === 'quiz');
  it('a Blockly template keeps language, starter workspace, criteria, instructions, objectives and rubric; the internal template link is dropped', () => {
    expect(blockly).toMatchObject({ kind: 'practical', instructions: 'Finish the wave.', objectives: ['Order blocks'], passScore: 60, gradingMethod: 'rubric', difficulty: 'easy' });
    expect(blockly.practical).toEqual({ language: 'blockly', starterWorkspace: WORKSPACE, simulationCriteria: CRITERIA });
    expect(blockly.settings).toEqual({ attachments: { enabled: false } });
    expect(JSON.stringify(blockly)).not.toContain('templateId');
    expect(blockly.rubric).toEqual([{ title: 'Wave', description: null, maxPoints: 10, ordinal: 1, descriptors: ['Missing', 'Partial', 'Complete'] }]);
  });
  it('a Python template keeps starter code, criteria, hints and a rubric in ordinal order', () => {
    expect(python.practical).toEqual({ language: 'python', starterCode: 'robot.home()\n', simulationCriteria: CRITERIA, hints: ['a', 'b', 'c'], hintsEnabled: true });
    expect(python.rubric.map((r: any) => [r.title, r.maxPoints])).toEqual([['Sequence', 6], ['Safety', 4]]);
  });
  it('recomposing settings and practical gives back the original constraints (what an importer does)', () => {
    expect({ ...blockly.settings, ...blockly.practical }).toEqual({ language: 'blockly', starterWorkspace: WORKSPACE, simulationCriteria: CRITERIA, attachments: { enabled: false } });
  });
  it('a quiz refers to its questions by key, in order, with points; the question bank carries stems, options, answer keys and versions', () => {
    expect(quiz.quiz).toEqual([{ questionKey: 'q1', versionKey: 'q1-v1', ordinal: 1, points: 3 }, { questionKey: 'q2', versionKey: 'q2-v2', ordinal: 2, points: 2 }]);
    const q1: any = (pkg.questionBank as any[])[0];
    expect(q1.versions[0]).toMatchObject({ key: 'q1-v1', stem: 'What is a joint?', answerKey: { correct: ['b'] }, status: 'published', objectiveKeys: ['m1-o1'] });
    const q2: any = (pkg.questionBank as any[])[1];
    expect(q2.versions.map((v: any) => [v.key, v.status])).toEqual([['q2-v1', 'archived'], ['q2-v2', 'published']]);
  });
});

describe('Course package: what is never exported', () => {
  // excludedData names these categories on purpose, so it is left out of the scan.
  const text = JSON.stringify({ ...build(), excludedData: [] });
  it('has no student, account, school, robot or credential field', () => {
    for (const forbidden of ['submission', 'grade', 'enrol', 'password', 'token', 'secret', 'apiKey', 'serial', 'deviceId', 'robotId', 'organization_id', 'organizationId', 'created_by', 'userId', 'email']) expect(text.toLowerCase()).not.toContain(forbidden.toLowerCase().replace('enrol', 'enrolled_at'));
    expect(findSensitiveData(JSON.parse(text))).toEqual([]);
  });
  it('states what is left out', () => { expect(build().excludedData.join(' ')).toMatch(/submissions/); });
  it('finds sensitive keys and secret-looking values wherever they hide, naming the path and never the value', () => {
    expect(findSensitiveData({ a: { b: [{ password: 'x' }] }, c: { robotId: 'r', serial_no: 's' } })).toEqual(['$.a.b[0].password', '$.c.robotId', '$.c.serial_no']);
    const jwt = ['eyJhbGciOiJub25lIn0', 'eyJzdWIiOiJ4eHh4eHh4In0', 'sig'].join('.');
    const hits = findSensitiveData({ note: `token ${jwt}` });
    expect(hits).toEqual(['$.note (secret-looking value)']); expect(hits.join()).not.toContain('eyJ');
  });
  it('refuses a package whose content smuggles one', () => {
    const pkg = build((r) => { r.activities[0]!.content = { version: 1, blocks: [{ type: 'paragraph', password: 'hunter2' }] }; });
    expect(validateCoursePackage(pkg).join('\n')).toMatch(/sensitive data: .*password/);
  });
});

describe('Course package: references and validation', () => {
  it('a structural link to something outside the course blocks the export; a stray id inside free content is listed but does not', () => {
    const blocked = build((r) => { r.activities[2]!.content_ref = { kind: 'assignment', id: IDS.foreign }; });
    expect(blocked.unresolvedReferences).toEqual([expect.objectContaining({ path: 'm2-s1-a1.contentRef.id', required: true })]);
    expect(validateCoursePackage(blocked).join('\n')).toContain('required reference cannot be packaged: m2-s1-a1.contentRef.id');
    expect(JSON.stringify(blocked)).not.toContain(IDS.foreign); // the foreign id itself never leaves
    const soft = build((r) => { r.lessons[0]!.content = { summary: 'x', see: IDS.foreign }; });
    expect(soft.unresolvedReferences).toEqual([expect.objectContaining({ required: false })]);
    expect(validateCoursePackage(soft)).toEqual([]);
  });
  it('records a robot challenge and prerequisite courses as not packaged', () => {
    const pkg = build((r) => { r.course.prerequisiteCourseCount = 2; r.assignments[0]!.challenge_id = IDS.challenge; r.assignments[0]!.challenge_title = 'Pick the cube'; r.assignments[0]!.constraints = {}; });
    expect(pkg.unresolvedReferences.map((u) => u.path).sort()).toEqual(['course.prerequisites', 'm1-as1.challenge']);
    expect(JSON.stringify(pkg)).not.toContain(IDS.challenge);
  });
  it('rejects a foreign format, an unsupported major version, structural damage and a tampered body', () => {
    const pkg: any = JSON.parse(JSON.stringify(build()));
    expect(validateCoursePackage({ ...pkg, format: 'other' })).toEqual(['format must be "vista-course-package"']);
    expect(validateCoursePackage({ ...pkg, formatVersion: '2.0' })[0]).toContain('unsupported formatVersion 2.0');
    expect(validateCoursePackage({ ...pkg, formatVersion: '1.7' }).join()).not.toContain('unsupported'); // a later minor version is still readable
    expect(validateCoursePackage(null)).toEqual(['format must be "vista-course-package"']);
    const broken = JSON.parse(JSON.stringify(pkg)); broken.modules[0].sections[0].activities[0].objectiveKeys = ['nope']; broken.course.title = '';
    expect(validateCoursePackage(broken).join('\n')).toMatch(/unknown objective nope[\s\S]*course.title is required|course.title is required[\s\S]*unknown objective nope/);
    const tampered = JSON.parse(JSON.stringify(pkg)); tampered.course.description = 'changed';
    expect(validateCoursePackage(tampered)).toContain('contentSha256 does not match the content');
    const quiz = JSON.parse(JSON.stringify(pkg)); quiz.modules[0].assignments.find((a: any) => a.kind === 'quiz').quiz[0].versionKey = 'q9-v9';
    expect(validateCoursePackage(quiz).join()).toContain('quiz question is not in the question bank');
  });
  it('rejects a practical without a language', () => {
    const pkg: any = JSON.parse(JSON.stringify(build())); delete pkg.modules[0].assignments.find((a: any) => a.kind === 'practical').practical.language;
    expect(validateCoursePackage(pkg).join()).toContain('a practical needs language');
  });
});

describe('Course package: stable format', () => {
  it('the same content always has the same checksum and the same canonical text, whatever the row order or export time', () => {
    const a = build(undefined, AT);
    const reversed = build((r) => { for (const k of Object.keys(r) as Array<keyof typeof r>) if (Array.isArray(r[k])) (r[k] as unknown[]).reverse(); }, new Date('2030-01-01T00:00:00Z'));
    expect(reversed.contentSha256).toBe(a.contentSha256);
    expect(canonicalJson({ ...reversed, exportedAt: '' })).toBe(canonicalJson({ ...a, exportedAt: '' }));
  });
  it('a content change changes the checksum', () => { expect(build((r) => { r.lessons[0]!.title = 'Other'; }).contentSha256).not.toBe(build().contentSha256); });
  it('survives a JSON round trip unchanged and still validates', () => {
    const pkg = build(); const again = JSON.parse(JSON.stringify(pkg)) as CoursePackage;
    expect(again).toEqual(pkg); expect(validateCoursePackage(again)).toEqual([]);
  });
  it('an empty course is a valid package', () => {
    const pkg = build((r) => { for (const k of Object.keys(r) as Array<keyof typeof r>) if (Array.isArray(r[k])) (r[k] as unknown[]).length = 0; });
    expect(pkg.modules).toEqual([]); expect(validateCoursePackage(pkg)).toEqual([]);
  });
});
