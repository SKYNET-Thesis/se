import { convertCourseWorkbook } from './course-xlsx';
import { buildCourseTemplate, TEMPLATE_FILENAME } from './course-template';
import { exampleBook, setCell, workbookOf, type Book } from './course-xlsx.test-support';
import { analyzeCoursePackage } from './course-import';
import { validateCoursePackage } from './course-package';
import { readWorkbook } from './xlsx-workbook';

const AT = new Date('2026-12-10T08:00:00Z');
const run = (book: Book) => convertCourseWorkbook(workbookOf(book), AT);
const messages = (r: ReturnType<typeof run>) => r.issues.map((i) => `${i.at} — ${i.message}`);

describe('Course Template', () => {
  it('has the documented filename and every sheet, and is a readable workbook', () => {
    expect(TEMPLATE_FILENAME).toBe('vista-course-template-v1.xlsx');
    const names = readWorkbook(buildCourseTemplate()).sheets.map((s) => s.name);
    expect(names).toEqual(['README', 'Course', 'Modules', 'Objectives', 'Sections', 'Activities', 'Assignments', 'Practical', 'Rubrics', 'Questions', 'Question Versions', 'Quiz Questions', 'Resources']);
  });

  it('as shipped (rows marked EXAMPLE) is ignored: the parser asks for a course instead of importing the example', () => {
    const r = convertCourseWorkbook(buildCourseTemplate(), AT);
    expect(r.ok).toBe(false);
    expect(messages(r).some((m) => m.startsWith('Course!') && /no course row/.test(m))).toBe(true);
    expect(messages(r).some((m) => m.startsWith('Modules!') && /no module/.test(m))).toBe(true);
  });

  it('filled in as the README says (EXAMPLE markers cleared) it passes the parser, W7 validation and W8 analysis', () => {
    const r = run(exampleBook());
    expect(messages(r)).toEqual([]);
    expect(r.ok).toBe(true);
    const pkg = r.package!;
    expect(validateCoursePackage(pkg)).toEqual([]);
    const analysis = analyzeCoursePackage(JSON.parse(JSON.stringify(pkg)));
    expect(analysis.problems).toEqual([]);
    expect(analysis.summary).toMatchObject({ title: 'Robot Arm Basics (example)', modules: 2, sections: 3, activities: 4, assignments: 3, quizzes: 1, questions: 2, questionVersions: 3, blocklyPracticals: 1, pythonPracticals: 1, rubricCriteria: 3, resources: 1 });
    expect(pkg.format).toBe('vista-course-package'); expect(pkg.formatVersion).toBe('1.0'); expect(pkg.schemaVersion).toBe(1);
  });
});

import { patchWorkbook } from './course-xlsx.test-support';
const at = (r: ReturnType<typeof run>, cell: string) => r.issues.find((i) => i.at === cell);
const expectIssue = (r: ReturnType<typeof run>, cell: string, text: RegExp) => { const hit = at(r, cell); expect(hit ? hit.message : messages(r)).toMatch(text); };

describe('Course Template parser — rejections are located and nothing is half-built', () => {
  it('a missing sheet is named', () => {
    const b = exampleBook(); delete b['Rubrics'];
    const r = run(b); expect(r.ok).toBe(false); expect(r.package).toBeNull(); expectIssue(r, 'Rubrics', /sheet "Rubrics" is missing/);
  });
  it('a missing required column is reported on its header row', () => {
    const b = exampleBook(); b['Modules'][0] = b['Modules'][0].map((h) => (h === 'Title' ? 'Name' : h));
    const r = run(b); expect(r.ok).toBe(false); expectIssue(r, 'Modules!A1', /Column "Title" is missing/);
  });
  it('an unknown extra column is ignored with a warning', () => {
    const b = exampleBook(); b['Modules'][0].push('My notes'); b['Modules'][1].push('hello');
    const r = run(b); expect(r.ok).toBe(true); expect(r.warnings.some((w) => /"My notes" is not part of the template/.test(w.message))).toBe(true);
  });
  it('columns are found by name, so a reordered sheet still imports', () => {
    const b = exampleBook(); b['Modules'] = b['Modules'].map((row) => { const [a, key, title, ...rest] = row; return [a, title, key, ...rest]; });
    const r = run(b); expect(messages(r)).toEqual([]); expect(r.ok).toBe(true);
  });
  it('an invalid key is rejected at its cell', () => {
    const b = exampleBook(); setCell(b, 'Modules', 2, 'Module Key', 'M 01!');
    expectIssue(run(b), 'Modules!B2', /Module Key "M 01!" is not valid/);
  });
  it('a duplicate key is rejected, even across sheets and in a different case', () => {
    const b = exampleBook(); setCell(b, 'Modules', 3, 'Module Key', 'M01'); expectIssue(run(b), 'Modules!B3', /Duplicate key "M01" \(already used in Modules!B2\)/);
    const c = exampleBook(); setCell(c, 'Sections', 2, 'Section Key', 'm01'); expectIssue(run(c), 'Sections!B2', /Duplicate key "m01"/);
  });
  it('a section that points at a missing module is rejected', () => {
    const b = exampleBook(); setCell(b, 'Sections', 3, 'Module Key', 'M99'); expectIssue(run(b), 'Sections!C3', /Module "M99" was not found/);
  });
  it('an activity that points at a missing section, and an orphan assignment reference, are rejected', () => {
    const b = exampleBook(); setCell(b, 'Activities', 2, 'Section Key', 'S99'); expectIssue(run(b), 'Activities!C2', /Section "S99" was not found/);
    const c = exampleBook(); setCell(c, 'Activities', 3, 'Assignment Key', 'AS99'); expectIssue(run(c), 'Activities!I3', /Assignment "AS99" was not found/);
  });
  it('an unsupported activity type is rejected with the allowed list', () => {
    const b = exampleBook(); setCell(b, 'Activities', 3, 'Type', 'hologram'); expectIssue(run(b), 'Activities!E3', /Type "hologram" is not supported\. Use one of: reading, video/);
  });
  it('an invalid assignment type, kind, difficulty and grading method are rejected', () => {
    const b = exampleBook(); setCell(b, 'Assignments', 2, 'Assignment Type', 'exam'); setCell(b, 'Assignments', 2, 'Difficulty', 'EXPERT'); setCell(b, 'Assignments', 3, 'Kind', 'essay');
    const r = run(b); expectIssue(r, 'Assignments!H2', /Assignment Type "exam"/); expectIssue(r, 'Assignments!G2', /Difficulty "EXPERT"/); expectIssue(r, 'Assignments!D3', /Kind "essay"/);
  });
  it('an activity cannot point at an assignment of another module or of the wrong kind', () => {
    const b = exampleBook(); setCell(b, 'Activities', 3, 'Assignment Key', 'AS03'); expectIssue(run(b), 'Activities!I3', /belongs to module M02/);
    const c = exampleBook(); setCell(c, 'Activities', 4, 'Assignment Key', 'AS01'); expectIssue(run(c), 'Activities!I4', /knowledge_check activity must use a quiz assignment/);
  });
  it('an invalid Blockly workspace is rejected at the Starter Workspace cell', () => {
    const b = exampleBook(); setCell(b, 'Practical', 2, 'Starter Workspace', '{"blocks":{"languageVersion":0,"blocks":[{"type":"so101_start","next":{"block":{"type":"os_exec"}}}]}}');
    expectIssue(run(b), 'Practical!E2', /Invalid Blockly workspace/);
    const c = exampleBook(); setCell(c, 'Practical', 2, 'Starter Workspace', '{not json'); expectIssue(run(c), 'Practical!E2', /not valid JSON/);
  });
  it('an invalid Python starter is rejected (wrong language, too large, NUL)', () => {
    const b = exampleBook(); setCell(b, 'Practical', 2, 'Starter Code', 'robot.home()'); expectIssue(run(b), 'Practical!D2', /Blockly practical takes a starter workspace/);
    const c = exampleBook(); setCell(c, 'Practical', 3, 'Starter Code', 'é'.repeat(16_400)); expectIssue(run(c), 'Practical!D3', /larger than the 32 KB/);
    const d = exampleBook(); setCell(d, 'Practical', 3, 'Starter Workspace', '{"blocks":{}}'); expectIssue(run(d), 'Practical!E3', /Python practical takes starter code/);
  });
  it('invalid simulation criteria are rejected at the cell', () => {
    const b = exampleBook(); setCell(b, 'Practical', 2, 'Simulation Criteria', '{"version":1,"requiredOps":["teleport"]}'); expectIssue(run(b), 'Practical!F2', /Invalid simulation criteria: requiredOps must be/);
    const c = exampleBook(); setCell(c, 'Practical', 3, 'Simulation Criteria', '{"version":1,"finalPose":{"shoulder_pan":{"target":999,"tolerance":2}}}'); expectIssue(run(c), 'Practical!F3', /finalPose\.shoulder_pan\.target must be within/);
  });
  it('minCounts and sequence go through the workbook into the package and the import plan unchanged; invalid ones are rejected at the cell', () => {
    const criteria = { version: 1, requiredOps: ['move_joint'], minCounts: { move_joint: 2, gripper: 2 }, sequence: ['home', 'gripper:open', 'move_joint:shoulder_pan', 'gripper:close', 'wait'] };
    const b = exampleBook(); setCell(b, 'Practical', 3, 'Simulation Criteria', JSON.stringify(criteria));
    const r = run(b);
    expect(messages(r)).toEqual([]);
    const practical = (r.package!.modules as any[])[1].assignments[0].practical;
    expect(practical.simulationCriteria).toEqual(criteria);
    const plan = analyzeCoursePackage(JSON.parse(JSON.stringify(r.package))).plan!;
    expect(plan.modules.flatMap((m) => m.assignments).find((a) => a.language === 'python')!.constraints.simulationCriteria).toEqual(criteria);
    const bad = exampleBook(); setCell(bad, 'Practical', 3, 'Simulation Criteria', '{"version":1,"minCounts":{"move_joint":0}}'); expectIssue(run(bad), 'Practical!F3', /Invalid simulation criteria: minCounts must map/);
    const order = exampleBook(); setCell(order, 'Practical', 3, 'Simulation Criteria', '{"version":1,"sequence":["home","gripper:half"]}'); expectIssue(run(order), 'Practical!F3', /Invalid simulation criteria: sequence step 2 must be/);
  });

  it('a practical without a Practical row, and a practical row for a quiz, are rejected', () => {
    const b = exampleBook(); b['Practical'].splice(2, 1); expectIssue(run(b), 'Assignments!D4', /Practical "AS03" has no row in the Practical sheet/);
    const c = exampleBook(); setCell(c, 'Practical', 3, 'Assignment Key', 'AS02'); expectIssue(run(c), 'Practical!B3', /is a quiz, not a practical/);
  });
  it('invalid quiz references are rejected (unknown assignment, not a quiz, unknown or unpublished version, other module, duplicate question)', () => {
    const a = exampleBook(); setCell(a, 'Quiz Questions', 2, 'Assignment Key', 'AS99'); expectIssue(run(a), 'Quiz Questions!B2', /Assignment "AS99" was not found/);
    const b = exampleBook(); setCell(b, 'Quiz Questions', 2, 'Assignment Key', 'AS01'); expectIssue(run(b), 'Quiz Questions!B2', /is not a quiz/);
    const c = exampleBook(); setCell(c, 'Quiz Questions', 3, 'Version Key', 'QV09'); expectIssue(run(c), 'Quiz Questions!C3', /Question version "QV09" was not found/);
    const d = exampleBook(); setCell(d, 'Question Versions', 4, 'Status', 'draft'); expectIssue(run(d), 'Quiz Questions!C3', /is draft\. Only published or archived versions/);
    const e = exampleBook(); setCell(e, 'Quiz Questions', 3, 'Version Key', 'QV01'); expectIssue(run(e), 'Quiz Questions!C3', /already in this quiz/);
  });
  it('invalid question versions are rejected (answer letters, explanation, objective, true_false, duplicate version number)', () => {
    const a = exampleBook(); setCell(a, 'Question Versions', 2, 'Correct Answer', 'D'); expectIssue(run(a), 'Question Versions!P2', /Option "D" is not filled in/);
    const b = exampleBook(); setCell(b, 'Question Versions', 2, 'Explanation', ''); expectIssue(run(b), 'Question Versions!Q2', /explanation is required before a version is published/);
    const c = exampleBook(); setCell(c, 'Question Versions', 2, 'Objective Keys', ''); expectIssue(run(c), 'Question Versions!S2', /needs at least one learning objective/);
    const d = exampleBook(); setCell(d, 'Question Versions', 4, 'Correct Answer', 'maybe'); expectIssue(run(d), 'Question Versions!P4', /write true or false/);
    const e = exampleBook(); setCell(e, 'Question Versions', 4, 'Version Number', '1'); expectIssue(run(e), 'Question Versions!D4', /Version 1 of question Q02 is used twice/);
  });
  it('an invalid rubric is rejected (three of four levels, zero points)', () => {
    const a = exampleBook(); setCell(a, 'Rubrics', 2, 'Level 4', ''); expectIssue(run(a), 'Rubrics!J2', /Fill all four level descriptors or none/);
    const b = exampleBook(); setCell(b, 'Rubrics', 2, 'Max Points', '0'); expectIssue(run(b), 'Rubrics!E2', /Max Points "0" is not valid/);
  });
  it('an invalid objective mapping is rejected (unknown objective, objective of another module)', () => {
    const a = exampleBook(); setCell(a, 'Activities', 2, 'Objective Keys', 'O99'); expectIssue(run(a), 'Activities!K2', /Objective "O99" was not found/);
    const b = exampleBook(); setCell(b, 'Activities', 2, 'Objective Keys', 'O02'); expectIssue(run(b), 'Activities!K2', /Objective "O02" belongs to module M02, not M01/);
    const c = exampleBook(); setCell(c, 'Question Versions', 2, 'Objective Keys', 'O02'); expectIssue(run(c), 'Question Versions!S2', /belongs to module M02/);
  });
  it('invalid ordering is rejected (zero, text, duplicates among siblings)', () => {
    const a = exampleBook(); setCell(a, 'Modules', 2, 'Order', '0'); expectIssue(run(a), 'Modules!D2', /Order "0" is not valid/);
    const b = exampleBook(); setCell(b, 'Sections', 3, 'Order', '1'); expectIssue(run(b), 'Sections!E3', /Order 1 is used twice/);
    const c = exampleBook(); setCell(c, 'Modules', 3, 'Order', '1'); expectIssue(run(c), 'Modules!D3', /Order 1 is used twice/);
  });
  it('blank orders follow the row order and an explicit order wins', () => {
    const b = exampleBook(); setCell(b, 'Modules', 2, 'Order', ''); setCell(b, 'Modules', 3, 'Order', '');
    const r = run(b); expect(r.ok).toBe(true); expect((r.package!.modules as any[]).map((m) => m.title)).toEqual(['Blockly Level 1', 'Python Level 2']);
    const c = exampleBook(); setCell(c, 'Modules', 2, 'Order', '2'); setCell(c, 'Modules', 3, 'Order', '1');
    expect(((run(c).package!.modules) as any[]).map((m) => m.title)).toEqual(['Python Level 2', 'Blockly Level 1']);
  });
  it('a course needs exactly one row and a module', () => {
    const a = exampleBook(); a['Course'].push(['', 'Second', '', '', '']); expectIssue(run(a), 'Course!B3', /exactly one row/);
    const b = exampleBook(); b['Modules'].splice(1); expectIssue(run(b), 'Modules!A2', /no module/);
  });
});

describe('Course Template parser — quiz attempt limit', () => {
  const quizOf = (r: ReturnType<typeof run>) => (r.package!.modules as any[]).flatMap((m) => m.assignments).find((a: any) => a.kind === 'quiz');
  it('carries the Quiz Max Attempts cell into the quiz settings; blank means unlimited', () => {
    expect(quizOf(run(exampleBook())).settings).toMatchObject({ passPercent: 70, maxAttempts: 3 });
    const b = exampleBook(); setCell(b, 'Assignments', 3, 'Quiz Max Attempts', '');
    expect(quizOf(run(b)).settings).not.toHaveProperty('maxAttempts');
  });
  it('locates an invalid attempt limit at its cell and builds nothing', () => {
    for (const bad of ['0', '101', '2.5', 'many']) {
      const b = exampleBook(); setCell(b, 'Assignments', 3, 'Quiz Max Attempts', bad);
      const r = run(b); expect(r.package).toBeNull(); expectIssue(r, 'Assignments!M3', /Quiz Max Attempts/);
    }
  });
});

describe('Course Template parser — hostile and unusual workbooks', () => {
  it('rejects a workbook over 1 MB without reading it', () => {
    const big = Buffer.alloc(1024 * 1024 + 1, 0x50); const r = convertCourseWorkbook(big, AT);
    expect(r.ok).toBe(false); expect(r.issues[0]).toMatchObject({ at: 'Workbook' }); expect(r.issues[0].message).toMatch(/larger than 1 MB/);
  });
  it('rejects a file that is not a workbook', () => {
    expect(convertCourseWorkbook(Buffer.from('{"format":"vista-course-package"}'), AT).issues[0].message).toMatch(/not an \.xlsx workbook/);
    expect(convertCourseWorkbook(Buffer.alloc(0), AT).issues[0].message).toMatch(/empty/);
  });
  it('rejects a real formula and reports its cell, and never evaluates it', () => {
    const buf = patchWorkbook(workbookOf(exampleBook()), (p) => { const k = [...p.keys()].find((n) => n.endsWith('sheet3.xml'))!; p.set(k, p.get(k)!.replace(/<c r="C2"[^>]*>.*?<\/c>/, '<c r="C2"><f>HYPERLINK("http://evil.example","x")</f><v>x</v></c>')); });
    const r = convertCourseWorkbook(buf, AT); expect(r.ok).toBe(false); expect(r.package).toBeNull();
    expect(r.issues.map((i) => `${i.at} — ${i.message}`)).toEqual([expect.stringMatching(/^Modules!C2 — Formulas are not allowed/)]);
  });
  it('refuses text that starts with = or @ (formula injection)', () => {
    const b = exampleBook(); setCell(b, 'Modules', 2, 'Title', '=CMD|\' /C calc\'!A0'); setCell(b, 'Course', 2, 'Description', '@SUM(1+1)');
    const r = run(b); expectIssue(r, 'Modules!C2', /starts with = or @/); expectIssue(r, 'Course!C2', /starts with = or @/);
  });
  it('refuses macros, external links and a newer template version', () => {
    const macro = patchWorkbook(workbookOf(exampleBook()), () => undefined, [{ name: 'xl/vbaProject.bin', data: 'x' }]);
    expect(convertCourseWorkbook(macro, AT).issues[0].message).toMatch(/macros, external links/);
    const link = patchWorkbook(workbookOf(exampleBook()), () => undefined, [{ name: 'xl/externalLinks/externalLink1.xml', data: '<x/>' }]);
    expect(convertCourseWorkbook(link, AT).issues[0].message).toMatch(/macros, external links/);
    const v = patchWorkbook(workbookOf(exampleBook()), (p) => { p.set('xl/worksheets/sheet1.xml', p.get('xl/worksheets/sheet1.xml')!.replace('vista-course-template-v1', 'vista-course-template-v9')); });
    expect(convertCourseWorkbook(v, AT).issues[0].message).toMatch(/vista-course-template-v9, but this version reads vista-course-template-v1/);
  });
  it('keeps Vietnamese and other Unicode text, leading zeros in keys, and composes decomposed accents', () => {
    const b = exampleBook(); setCell(b, 'Course', 2, 'Title', 'Cánh tay robot — Nhập môn 🤖'); setCell(b, 'Modules', 2, 'Module Key', '007'); setCell(b, 'Sections', 2, 'Module Key', '007'); setCell(b, 'Sections', 3, 'Module Key', '007');
    setCell(b, 'Objectives', 2, 'Module Key', '007'); setCell(b, 'Assignments', 2, 'Module Key', '007'); setCell(b, 'Assignments', 3, 'Module Key', '007'); setCell(b, 'Questions', 2, 'Module Key', '007'); setCell(b, 'Questions', 3, 'Module Key', '007'); setCell(b, 'Modules', 3, 'Prerequisite Module Keys', '007');
    setCell(b, 'Modules', 2, 'Summary', 'Cánh tay'); // decomposed ă/á
    const r = run(b); expect(messages(r)).toEqual([]); expect(r.ok).toBe(true);
    expect(r.package!.course.title).toBe('Cánh tay robot — Nhập môn 🤖');
    expect((r.package!.modules as any[])[0].content.summary).toBe('Cánh tay'); // NFC
  });
  it('keeps multi-line cells, paragraphs, headings, lists and fenced code in reading text', () => {
    const b = exampleBook(); setCell(b, 'Activities', 2, 'Reading Text', '# Tiêu đề\nĐoạn một\ndòng hai\n\n- một\n- hai\n\n```\nrobot.home()\n```');
    const r = run(b); expect(r.ok).toBe(true);
    const blocks = ((r.package!.modules as any[])[0].sections[0].activities[0].content.blocks);
    expect(blocks).toEqual([{ type: 'heading', text: 'Tiêu đề' }, { type: 'paragraph', text: 'Đoạn một\ndòng hai' }, { type: 'bullet_list', items: ['một', 'hai'] }, { type: 'code', text: 'robot.home()' }]);
  });
  it('keeps multi-line starter code exactly (CRLF becomes LF) and hints one per line', () => {
    const b = exampleBook(); setCell(b, 'Practical', 3, 'Starter Code', 'robot.home()\r\nrobot.wait(1)\r\n'); setCell(b, 'Practical', 3, 'Hints', 'một\r\nhai');
    const r = run(b); expect(messages(r)).toEqual([]);
    const practical = (r.package!.modules as any[])[1].assignments[0].practical; expect(practical.starterCode).toBe('robot.home()\nrobot.wait(1)\n'); expect(practical.hints).toEqual(['một', 'hai']);
  });
  it('tells empty from invalid: blank optional cells are accepted, blank required cells are named', () => {
    const b = exampleBook(); setCell(b, 'Sections', 2, 'Status', ''); setCell(b, 'Activities', 2, 'Title', '');
    const r = run(b); expectIssue(r, 'Activities!D2', /Title is required/); expect(at(r, 'Sections!F2')).toBeUndefined();
  });
  it('JSON cells that are not an object are rejected', () => {
    const b = exampleBook(); setCell(b, 'Practical', 2, 'Simulation Criteria', '[1,2]'); expectIssue(run(b), 'Practical!F2', /not valid JSON/);
  });
  it('rows marked EXAMPLE or HINT are skipped; a filled row beside them is used', () => {
    const b = exampleBook(true); b['Course'].push(['', 'Real course', '', '', '']); b['Modules'].push(['', 'MX', 'Real module', '', '', '', '', '']); b['Modules'].splice(1, 0, ['HINT', 'h', 'h', 'h', 'h', 'h', 'h', 'h']);
    for (const s of Object.keys(b)) if (!['Course', 'Modules'].includes(s)) b[s] = [b[s][0]];
    const r = run(b); expect(r.ok).toBe(true); expect(r.package!.course.title).toBe('Real course'); expect((r.package!.modules as any[]).map((m) => m.title)).toEqual(['Real module']);
  });
  it('Resources are record-only: listed as metadata, warned about, never fetched, and a link as file name is refused', () => {
    const r = run(exampleBook()); expect(r.package!.resources.mediaAssets).toHaveLength(1); expect(r.warnings.some((w) => w.sheet === 'Resources' && /recorded only/.test(w.message))).toBe(true);
    const b = exampleBook(); setCell(b, 'Resources', 2, 'File Name', 'https://evil.example/x.png'); expectIssue(run(b), 'Resources!C2', /plain file name/);
  });
  it('never takes an organisation, owner or database id from the file: a UUID in a cell is removed or refused by the shared analyzer', () => {
    const b = exampleBook(); setCell(b, 'Activities', 2, 'Reading Text', 'see 11111111-2222-4333-8444-555555555555'); const r = run(b);
    expect(r.ok).toBe(false); expect(messages(r).join()).toMatch(/Database identifiers/);
    const pkg = run(exampleBook()).package as any; expect(Object.keys(pkg)).not.toEqual(expect.arrayContaining(['organizationId', 'createdBy']));
  });
});

describe('XLSX → package equals the W7 builder', () => {
  it('seals with the W7 checksum, never a new algorithm, and is stable for the same workbook', () => {
    const a = run(exampleBook()).package!; const b = run(exampleBook()).package!;
    expect(a.contentSha256).toMatch(/^[0-9a-f]{64}$/); expect(a.contentSha256).toBe(b.contentSha256);
    expect(validateCoursePackage(a)).toEqual([]); // includes the checksum rule
    const changed = exampleBook(); setCell(changed, 'Course', 2, 'Title', 'Other'); expect(run(changed).package!.contentSha256).not.toBe(a.contentSha256);
  });
});
