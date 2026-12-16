import { createHash } from 'node:crypto';
import { analyzeCoursePackage, type ImportWarning } from './course-import';
import { buildCoursePackage, type CoursePackage, type ExportRows } from './course-package';
import { ACTIVITY_TYPES, ASSIGNMENT_ACTIVITY_TYPES, ASSIGNMENT_TYPES, COGNITIVE_LEVELS, DIFFICULTIES, EXAMPLE_HEADER, EXAMPLE_MARK, GRADING_METHODS, HINT_MARK, OPTION_COLUMNS, QUESTION_DIFFICULTIES, QUESTION_TYPES, SHEET_DEFS, SHEET_IDS, TEMPLATE_VERSION, VERSION_STATUSES, type SheetId } from './course-template';
import { normalizeTags } from './course-academic';
import { ImportFileError, colName } from './question-import';
import { simulationCriteriaProblem } from '../python-lab/python-evaluation';
import { practicalConstraintPatch } from './practical-content';
import { validateQuestionContent } from './question-bank.service';
import { readWorkbook, type ReadSheet } from './xlsx-workbook';

/**
 * Course Template → `vista-course-package` 1.0 (PR-COURSE-T1). Pure: workbook bytes in; a sealed package or a list of located problems out.
 *
 * The converter does NOT invent a second import system. It reads the template into the very rows the Course Export reads from the database (`ExportRows`) and hands them to
 * W7's `buildCoursePackage`, which sorts, assigns the local keys, and seals the package with W7's own `contentChecksum`. The result then goes through W8's
 * `analyzeCoursePackage` here (so a problem can be shown against its cell) and, later, through the very same preview and import endpoints a JSON file uses.
 * Nothing is executed, fetched or written: starter code, Blockly workspaces and JSON cells are only parsed and stored as data.
 */
export interface WorkbookIssue { /** "Sheet!B7"; "Workbook" or "Package" when no cell applies. */ at: string; sheet: string; cell: string | null; message: string }
export interface WorkbookConversion { ok: boolean; issues: WorkbookIssue[]; warnings: WorkbookIssue[]; truncated: boolean; package: CoursePackage | null; analysisWarnings: ImportWarning[] }

export const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/;
const MAX_ISSUES = 200;
const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
type Json = Record<string, unknown>;

const uid = (kind: string, key: string) => { const h = createHash('sha1').update(`${kind}:${key}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const norm = (s: string) => s.normalize('NFC').replace(/\r\n?/g, '\n');
const normHeader = (s: string) => norm(s).replace(/\s+/g, ' ').trim().toLowerCase();
const exceptionMessage = (e: unknown): string => {
  const r = (e as { getResponse?: () => unknown }).getResponse?.(); const m = r && typeof r === 'object' ? (r as { message?: unknown }).message : r;
  return String(Array.isArray(m) ? m.join(' ') : m ?? (e as Error).message ?? e);
};

class Row {
  constructor(readonly sheet: string, readonly n: number, private readonly cells: string[], private readonly index: Map<string, number>, private readonly keyHeader: string) {}
  /** Trimmed text of a column ('' when the column is absent or blank). */
  v(header: string): string { const i = this.index.get(normHeader(header)); return i === undefined ? '' : norm(this.cells[i] ?? '').trim(); }
  /** Text exactly as typed (line breaks normalised), for code and long text; '' when only whitespace. */
  raw(header: string): string { const i = this.index.get(normHeader(header)); const t = i === undefined ? '' : norm(this.cells[i] ?? ''); return t.trim() ? t : ''; }
  keyAt(): string { return this.at(this.keyHeader); }
  at(header: string): string { const i = this.index.get(normHeader(header)) ?? this.index.get(normHeader(this.keyHeader)) ?? 0; return `${colName(i)}${this.n}`; }
}

export function convertCourseWorkbook(buf: Buffer, now: Date = new Date()): WorkbookConversion {
  const issues: WorkbookIssue[] = []; const warnings: WorkbookIssue[] = [];
  const result = (extra: Partial<WorkbookConversion> = {}): WorkbookConversion => ({ ok: false, issues: issues.slice(0, MAX_ISSUES), warnings: warnings.slice(0, MAX_ISSUES), truncated: issues.length > MAX_ISSUES, package: null, analysisWarnings: [], ...extra });
  const push = (list: WorkbookIssue[], sheet: string, cell: string | null, message: string) => { list.push({ at: cell ? `${sheet}!${cell}` : sheet, sheet, cell, message }); };
  const error = (r: Row, header: string, message: string) => push(issues, r.sheet, r.at(header), message);
  const warn = (r: Row, header: string, message: string) => push(warnings, r.sheet, r.at(header), message);

  let book;
  try { book = readWorkbook(buf); } catch (e) {
    if (e instanceof ImportFileError) { push(issues, 'Workbook', null, e.message); return result(); }
    throw e;
  }

  // ---- identity, formulas, forbidden text ----
  const readme = book.byName.get('README');
  if (readme) {
    const marker = readme.rows.flatMap((r) => r.cells).find((c) => /^vista-course-template-v\d+$/i.test(c.trim()));
    if (marker && marker.trim() !== TEMPLATE_VERSION) push(issues, 'README', 'B2', `This workbook was made with ${marker.trim()}, but this version reads ${TEMPLATE_VERSION}. Download the current template.`);
  }
  for (const sheet of book.sheets) {
    for (const at of sheet.formulas) { const [s, cell] = at.split('!'); push(issues, s, cell, 'Formulas are not allowed. Formulas are never evaluated: replace the cell with its plain value.'); }
    for (const at of sheet.errorCells) { const [s, cell] = at.split('!'); push(issues, s, cell, 'The cell holds a spreadsheet error value. Replace it with a plain value.'); }
  }

  // ---- tables ----
  const tables = {} as Record<SheetId, { rows: Row[]; present: boolean }>;
  for (const id of SHEET_IDS) {
    const def = SHEET_DEFS[id]; const sheet: ReadSheet | undefined = book.byName.get(def.name);
    tables[id] = { rows: [], present: !!sheet };
    if (!sheet) { push(issues, def.name, null, `The sheet "${def.name}" is missing. Download the template again and keep every sheet.`); continue; }
    const header = sheet.rows.find((r) => r.cells.some((c) => c.trim() !== ''));
    if (!header) { push(issues, def.name, 'A1', 'The header row is empty.'); continue; }
    const index = new Map<string, number>();
    header.cells.forEach((h, i) => { const k = normHeader(h); if (!k) return; if (index.has(k)) push(issues, def.name, `${colName(i)}${header.n}`, `Column "${h.trim()}" appears twice.`); else index.set(k, i); });
    const known = new Set([normHeader(EXAMPLE_HEADER), ...def.columns.map((c) => normHeader(c.header))]);
    for (const [k, i] of index) if (!known.has(k)) push(warnings, def.name, `${colName(i)}${header.n}`, `Column "${header.cells[i].trim()}" is not part of the template and is ignored.`);
    for (const c of def.columns) if (c.required && !index.has(normHeader(c.header))) push(issues, def.name, `A${header.n}`, `Column "${c.header}" is missing from the header row.`);
    const exampleCol = index.get(normHeader(EXAMPLE_HEADER));
    for (const r of sheet.rows) {
      if (r.n <= header.n || r.cells.every((c) => c.trim() === '')) continue;
      const mark = exampleCol === undefined ? '' : (r.cells[exampleCol] ?? '').trim().toUpperCase();
      if (mark === EXAMPLE_MARK || mark === HINT_MARK) continue;
      r.cells.forEach((c, i) => {
        if (/^[=@]/.test(c.trim())) push(issues, def.name, `${colName(i)}${r.n}`, 'Text that starts with = or @ is not allowed (a spreadsheet could read it as a formula).');
        else if (UUID_TEXT.test(c)) push(issues, def.name, `${colName(i)}${r.n}`, 'Database identifiers (UUIDs) are not allowed: a template only uses the keys you choose. Remove it.');
      });
      tables[id].rows.push(new Row(def.name, r.n, r.cells, index, def.columns[0].header));
    }
  }
  if (issues.length) return result();

  // ---- helpers over the rows ----
  const origins = new Map<string, { at: string; key: string }>();     // synthetic id -> where the row came from
  const seenKeys = new Map<string, string>();                          // lower-cased key -> "Sheet!B7"
  const claimKey = (r: Row, header: string, kind: string, optional = false): string | null => {
    const key = r.v(header);
    if (!key) { if (!optional) error(r, header, `${header} is required.`); return null; }
    if (!KEY_PATTERN.test(key)) { error(r, header, `${header} "${key}" is not valid. Use letters, digits and . _ - only (up to 81 characters).`); return null; }
    const prior = seenKeys.get(key.toLowerCase());
    if (prior) { error(r, header, `Duplicate key "${key}" (already used in ${prior}). Keys must be unique across the whole workbook.`); return null; }
    seenKeys.set(key.toLowerCase(), `${r.sheet}!${r.at(header)}`);
    origins.set(uid(kind, key), { at: `${r.sheet}!${r.at(header)}`, key });
    return key;
  };
  const known = <T>(map: Map<string, T>, r: Row, header: string, what: string): T | null => {
    const key = r.v(header);
    if (!key) { error(r, header, `${header} is required.`); return null; }
    const found = map.get(key);
    if (!found) { error(r, header, `${what} "${key}" was not found.`); return null; }
    return found;
  };
  const text = (r: Row, header: string, max: number, required = false): string | null => {
    const t = r.raw(header).trim();
    if (!t) { if (required) error(r, header, `${header} is required.`); return null; }
    if (t.length > max) { error(r, header, `${header} is longer than ${max} characters.`); return null; }
    return t;
  };
  const num = (r: Row, header: string, opts: { min?: number; max?: number; int?: boolean; gt0?: boolean; required?: boolean; decimals?: number } = {}): number | null => {
    const s = r.v(header);
    if (!s) { if (opts.required) error(r, header, `${header} is required.`); return null; }
    const n = Number(s);
    const ok = Number.isFinite(n) && (!opts.int || Number.isInteger(n)) && (opts.min === undefined || n >= opts.min) && (opts.max === undefined || n <= opts.max) && (!opts.gt0 || n > 0) && (!opts.decimals && opts.decimals !== 0 ? true : Math.round(n * 10 ** opts.decimals) / 10 ** opts.decimals === n);
    if (!ok) { error(r, header, `${header} "${s}" is not valid${opts.int ? ' (a whole number' + (opts.min !== undefined ? ` ≥ ${opts.min}` : '') + ')' : opts.gt0 ? ' (a number above 0)' : ''}.`); return null; }
    return n;
  };
  const pick = <T extends string>(r: Row, header: string, allowed: readonly T[], opts: { required?: boolean; fallback?: T | null } = {}): T | null => {
    const s = r.v(header);
    if (!s) { if (opts.required) { error(r, header, `${header} is required (${allowed.join(', ')}).`); return null; } return opts.fallback ?? null; }
    const hit = allowed.find((a) => a.toLowerCase() === s.toLowerCase());
    if (!hit) { error(r, header, `${header} "${s}" is not supported. Use one of: ${allowed.join(', ')}.`); return null; }
    return hit;
  };
  const bool = (r: Row, header: string, fallback: boolean | null): boolean | null => {
    const s = r.v(header).toUpperCase(); if (!s) return fallback;
    if (s === 'TRUE') return true; if (s === 'FALSE') return false;
    error(r, header, `${header} must be TRUE or FALSE.`); return fallback;
  };
  const list = (s: string, sep = /[,;\n]/): string[] => s.split(sep).map((x) => x.trim()).filter(Boolean);
  const json = (r: Row, header: string): { ok: true; value: Json | null } | { ok: false } => {
    const s = r.v(header); if (!s) return { ok: true, value: null };
    try { const value = JSON.parse(s) as unknown; if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object'); return { ok: true, value: value as Json }; } catch { error(r, header, `${header} is not valid JSON (it must be one object, e.g. {"version":1}).`); return { ok: false }; }
  };
  /** Order: explicit, or the position among the siblings. Two siblings with the same order are an error at the later row. */
  const orderer = () => { const used = new Map<string, Set<number>>(); const counts = new Map<string, number>();
    return (r: Row, parent: string, header = 'Order'): number => {
      const explicit = num(r, header, { int: true, min: 1 }); const c = (counts.get(parent) ?? 0) + 1; counts.set(parent, c);
      const value = explicit ?? c; const set = used.get(parent) ?? new Set<number>(); used.set(parent, set);
      if (set.has(value)) push(issues, r.sheet, explicit === null ? r.keyAt() : r.at(header), `Order ${value} is used twice inside the same parent.`); set.add(value); return value;
    }; };

  const rows: ExportRows = { course: { title: '', description: null, tags: [], level: null, prerequisiteCourseCount: 0 }, lessons: [], prerequisites: [], objectives: [], competencies: [], sections: [], activities: [], activityObjectives: [],
    assignments: [], rubric: [], questions: [], versions: [], versionObjectives: [], quizQuestions: [], media: [] };

  // ---- Course ----
  const courseRows = tables.course.rows;
  if (courseRows.length !== 1) push(issues, 'Course', courseRows[1] ? courseRows[1].at('Title') : 'A2', courseRows.length ? 'The Course sheet must have exactly one row.' : 'The Course sheet has no course row. Fill in row 2 (or remove the EXAMPLE marker of the example row).');
  else {
    const r = courseRows[0];
    rows.course.title = text(r, 'Title', 200, true) ?? '';
    rows.course.description = text(r, 'Description', 4000);
    const level = r.v('Level Code'); if (level) rows.course.level = { code: level, title: level };
    try { rows.course.tags = normalizeTags(list(r.v('Tags'), /,/)); } catch (e) { error(r, 'Tags', exceptionMessage(e)); }
  }

  // ---- Modules ----
  const modules = new Map<string, { id: string; row: Row }>(); const moduleOrder = orderer();
  for (const r of tables.modules.rows) {
    const key = claimKey(r, 'Module Key', 'module'); const title = text(r, 'Title', 200, true); const ordinal = moduleOrder(r, '');
    if (!key) continue;
    const summary = text(r, 'Summary', 4000); const id = uid('module', key);
    modules.set(key, { id, row: r });
    rows.lessons.push({ id, title: title ?? key, content: summary ? { summary } : {}, ordinal });
  }
  if (tables.modules.present && !modules.size && !issues.some((i) => i.sheet === 'Modules')) push(issues, 'Modules', 'A2', 'The workbook has no module. Add at least one row to the Modules sheet (rows marked EXAMPLE are ignored).');
  for (const r of tables.modules.rows) {
    const m = modules.get(r.v('Module Key')); if (!m) continue;
    const required = bool(r, 'Prerequisite Required', true); const min = num(r, 'Prerequisite Minimum Score', { min: 0, max: 100, decimals: 2 });
    for (const target of list(r.v('Prerequisite Module Keys'), /[,;\s]+/)) {
      const t = modules.get(target);
      if (!t) error(r, 'Prerequisite Module Keys', `Module "${target}" was not found.`);
      else if (t.id === m.id) error(r, 'Prerequisite Module Keys', 'A module cannot be its own prerequisite.');
      else rows.prerequisites.push({ lesson_id: m.id, prerequisite_lesson_id: t.id, required: required ?? true, minimum_score: min });
    }
  }

  // ---- Objectives ----
  const objectives = new Map<string, { id: string; moduleKey: string }>(); const objectiveOrder = orderer();
  for (const r of tables.objectives.rows) {
    const key = claimKey(r, 'Objective Key', 'objective'); const mod = known(modules, r, 'Module Key', 'Module');
    const code = text(r, 'Code', 40, true); const description = text(r, 'Description', 500, true);
    const ordinal = objectiveOrder(r, r.v('Module Key'));
    if (!key || !mod || !code || !description) continue;
    const id = uid('objective', key); objectives.set(key, { id, moduleKey: r.v('Module Key') });
    rows.objectives.push({ id, lesson_id: mod.id, code, description, ordinal });
    for (const pair of list(r.v('Competencies'), /;/)) {
      const [c, w] = pair.split('=').map((x) => x.trim()); const weight = Number(w);
      if (!c || !Number.isFinite(weight) || weight <= 0 || weight > 100 || Math.round(weight * 100) / 100 !== weight) error(r, 'Competencies', `"${pair}" must look like CODE=weight (weight above 0 up to 100).`);
      else rows.competencies.push({ objective_id: id, code: c, weight });
    }
  }
  const objectivesOf = (r: Row, header: string, moduleKey: string): string[] => {
    const out: string[] = [];
    for (const k of list(r.v(header), /[,;\s]+/)) { const o = objectives.get(k); if (!o) error(r, header, `Objective "${k}" was not found.`); else if (o.moduleKey !== moduleKey) error(r, header, `Objective "${k}" belongs to module ${o.moduleKey}, not ${moduleKey}.`); else out.push(o.id); }
    return out;
  };

  // ---- Sections ----
  const sections = new Map<string, { id: string; moduleKey: string }>(); const sectionOrder = orderer();
  for (const r of tables.sections.rows) {
    const key = claimKey(r, 'Section Key', 'section'); const mod = known(modules, r, 'Module Key', 'Module');
    const title = text(r, 'Title', 200, true); const status = pick(r, 'Status', ['draft', 'published'], { fallback: 'published' }); const ordinal = sectionOrder(r, r.v('Module Key'));
    if (!key || !mod || !title) continue;
    const id = uid('section', key); sections.set(key, { id, moduleKey: r.v('Module Key') });
    rows.sections.push({ id, lesson_id: mod.id, title, ordinal, status: status ?? 'published' });
  }

  // ---- Assignments ----
  const assignments = new Map<string, { id: string; moduleKey: string; kind: 'practical' | 'quiz'; row: Row; language: 'python' | 'blockly' | null }>();
  for (const r of tables.assignments.rows) {
    const key = claimKey(r, 'Assignment Key', 'assignment'); const mod = known(modules, r, 'Module Key', 'Module'); const kind = pick(r, 'Kind', ['practical', 'quiz'], { required: true });
    const title = text(r, 'Title', 200, true); const instructions = text(r, 'Instructions', 20_000);
    const difficulty = pick(r, 'Difficulty', DIFFICULTIES); const assignmentType = pick(r, 'Assignment Type', ASSIGNMENT_TYPES); const grading = pick(r, 'Grading Method', GRADING_METHODS);
    const pass = num(r, 'Pass Score', { min: 0, max: 9999.99, decimals: 2 });
    const objectivesText = list(r.raw('Learning Objectives'), /\n/);
    if (objectivesText.length > 12) error(r, 'Learning Objectives', 'At most 12 learning objectives.'); else if (objectivesText.some((o) => o.length > 300)) error(r, 'Learning Objectives', 'A learning objective is at most 300 characters.');
    if (!key || !mod || !kind || !title) continue;
    const id = uid('assignment', key);
    assignments.set(key, { id, moduleKey: r.v('Module Key'), kind, row: r, language: null });
    const constraints: Json = kind === 'quiz' ? { kind: 'knowledge_check', passPercent: num(r, 'Quiz Pass Percent', { int: true, min: 1, max: 100, required: true }) ?? 0 } : {};
    const attempts = kind === 'quiz' ? num(r, 'Quiz Max Attempts', { int: true, min: 1, max: 100 }) : null;
    if (attempts !== null) constraints.maxAttempts = attempts;
    rows.assignments.push({ id, lesson_id: mod.id, title, instructions, allowed_blocks: [], constraints, difficulty, assignment_type: assignmentType, pass_score: pass, grading_method: grading, learning_objectives: objectivesText, challenge_id: null, challenge_title: null });
  }

  // ---- Practical ----
  const seenPractical = new Set<string>();
  for (const r of tables.practical.rows) {
    const a = known(assignments, r, 'Assignment Key', 'Assignment'); const language = pick(r, 'Language', ['blockly', 'python'], { required: true });
    if (!a || !language) continue;
    if (a.kind !== 'practical') { error(r, 'Assignment Key', `Assignment "${r.v('Assignment Key')}" is a quiz, not a practical.`); continue; }
    if (seenPractical.has(r.v('Assignment Key'))) { error(r, 'Assignment Key', `Assignment "${r.v('Assignment Key')}" already has a row in the Practical sheet.`); continue; }
    seenPractical.add(r.v('Assignment Key')); a.language = language;
    const target = rows.assignments.find((x) => x.id === a.id)!; const constraints = target.constraints as Json;
    constraints.language = language;
    const starterCode = r.raw('Starter Code'); const wsText = r.v('Starter Workspace'); const criteriaText = r.v('Simulation Criteria');
    if (language === 'python') {
      if (wsText) error(r, 'Starter Workspace', 'A Python practical takes starter code, not a Blockly workspace.');
      if (starterCode) { try { practicalConstraintPatch('python', { starterCode }); constraints.starterCode = starterCode; } catch (e) { error(r, 'Starter Code', exceptionMessage(e)); } }
    } else {
      if (starterCode) error(r, 'Starter Code', 'A Blockly practical takes a starter workspace, not starter code.');
      const ws = json(r, 'Starter Workspace');
      if (ws.ok && ws.value) { try { practicalConstraintPatch('blockly', { starterWorkspace: ws.value }); constraints.starterWorkspace = ws.value; } catch (e) { error(r, 'Starter Workspace', `Invalid Blockly workspace: ${exceptionMessage(e)}`); } }
    }
    if (criteriaText) {
      const c = json(r, 'Simulation Criteria');
      if (c.ok && c.value) { const problem = simulationCriteriaProblem(c.value); if (problem) error(r, 'Simulation Criteria', `Invalid simulation criteria: ${problem}.`); else constraints.simulationCriteria = c.value; }
    }
    const hints = list(r.raw('Hints'), /\n/);
    if (hints.length > 10 || hints.some((h) => h.length > 2000)) error(r, 'Hints', 'Up to 10 hints of at most 2000 characters, one per line.'); else if (hints.length) constraints.hints = hints;
    const enabled = bool(r, 'Hints Enabled', null); if (enabled !== null) constraints.hintsEnabled = enabled;
  }
  for (const [key, a] of assignments) if (a.kind === 'practical' && !a.language) error(a.row, 'Kind', `Practical "${key}" has no row in the Practical sheet (language, starter, criteria).`);

  // ---- Activities ----
  const activityOrder = orderer(); const activities = new Map<string, string>();
  for (const r of tables.activities.rows) {
    const key = claimKey(r, 'Activity Key', 'activity'); const sec = known(sections, r, 'Section Key', 'Section'); const title = text(r, 'Title', 200, true);
    const type = pick(r, 'Type', ACTIVITY_TYPES, { required: true }); const required = bool(r, 'Required', true); const status = pick(r, 'Status', ['draft', 'published'], { fallback: 'published' });
    const ordinal = activityOrder(r, r.v('Section Key'));
    if (!key || !sec || !title || !type) continue;
    const id = uid('activity', key); activities.set(key, id);
    const assignmentKey = r.v('Assignment Key'); let contentRef: unknown = { kind: 'lesson_content', key: `lc.${key}` };
    const evaluated = (ASSIGNMENT_ACTIVITY_TYPES as readonly string[]).includes(type);
    if (evaluated) {
      const a = assignments.get(assignmentKey);
      if (!assignmentKey) error(r, 'Assignment Key', `A ${type} activity needs an Assignment Key.`);
      else if (!a) error(r, 'Assignment Key', `Assignment "${assignmentKey}" was not found.`);
      else if (a.moduleKey !== sec.moduleKey) error(r, 'Assignment Key', `Assignment "${assignmentKey}" belongs to module ${a.moduleKey}, but this activity is in module ${sec.moduleKey}.`);
      else if (type === 'knowledge_check' && a.kind !== 'quiz') error(r, 'Assignment Key', 'A knowledge_check activity must use a quiz assignment.');
      else if (type !== 'knowledge_check' && a.kind !== 'practical') error(r, 'Assignment Key', `A ${type} activity must use a practical assignment, not a quiz.`);
      else contentRef = { kind: 'assignment', id: a.id };
    } else if (assignmentKey) error(r, 'Assignment Key', `An activity of type ${type} does not use an assignment. Clear this cell.`);
    const readingText = r.raw('Reading Text'); let content: unknown = {};
    if (type === 'reading') content = { version: 1, blocks: readingBlocks(readingText) };
    else if (readingText) warn(r, 'Reading Text', `Reading Text is only used by "reading" activities and is ignored for ${type}.`);
    rows.activities.push({ id, section_id: sec.id, title, type, ordinal, required: required ?? true, content_ref: contentRef, content, status: status ?? 'published' });
    for (const o of objectivesOf(r, 'Objective Keys', sec.moduleKey)) rows.activityObjectives.push({ activity_id: id, objective_id: o });
  }

  // ---- Rubrics ----
  const rubricOrder = orderer();
  for (const r of tables.rubrics.rows) {
    const a = known(assignments, r, 'Assignment Key', 'Assignment'); const title = text(r, 'Criterion', 200, true); const description = text(r, 'Description', 2000);
    const max = num(r, 'Max Points', { gt0: true, max: 10000, decimals: 2, required: true }); const ordinal = rubricOrder(r, r.v('Assignment Key'));
    const levels = ['Level 1', 'Level 2', 'Level 3', 'Level 4'].map((h) => r.raw(h).trim());
    const filled = levels.filter(Boolean).length;
    if (filled !== 0 && filled !== 4) error(r, levels.findIndex((l) => !l) >= 0 ? `Level ${levels.findIndex((l) => !l) + 1}` : 'Level 1', 'Fill all four level descriptors or none of them.');
    else if (levels.some((l) => l.length > 1000)) error(r, 'Level 1', 'A level descriptor is at most 1000 characters.');
    if (!a || !title || max === null) continue;
    rows.rubric.push({ assignment_id: a.id, title, description, max_points: max, ordinal, descriptors: filled === 4 ? levels : null });
  }

  // ---- Questions and versions ----
  const questions = new Map<string, { id: string; moduleKey: string; versions: number }>();
  for (const r of tables.questions.rows) {
    const key = claimKey(r, 'Question Key', 'question'); const mod = known(modules, r, 'Module Key', 'Module'); const code = text(r, 'Code', 80, true); const domain = text(r, 'Domain', 100);
    if (!key || !mod || !code) continue;
    const id = uid('question', key); questions.set(key, { id, moduleKey: r.v('Module Key'), versions: 0 });
    rows.questions.push({ id, code, lesson_id: mod.id, domain });
  }
  const versions = new Map<string, { id: string; questionKey: string; status: string }>(); const versionNumbers = new Map<string, Set<number>>();
  for (const r of tables.versions.rows) {
    const key = claimKey(r, 'Version Key', 'version'); const q = known(questions, r, 'Question Key', 'Question'); const status = pick(r, 'Status', VERSION_STATUSES, { required: true });
    const type = pick(r, 'Type', QUESTION_TYPES, { required: true }); const difficulty = pick(r, 'Difficulty', QUESTION_DIFFICULTIES, { required: true }); const level = pick(r, 'Cognitive Level', COGNITIVE_LEVELS, { required: true });
    const stem = text(r, 'Stem', 5000, true);
    if (!key || !q || !status || !type || !difficulty || !level || !stem) continue;
    let options: Array<{ id: string; text: string }> = []; let answerKey: string[] = [];
    if (type === 'true_false') {
      options = [{ id: 'true', text: 'True' }, { id: 'false', text: 'False' }];
      if (OPTION_COLUMNS.some((h) => r.v(h))) warn(r, 'Option A', 'true_false questions have fixed True/False options; the option cells are ignored.');
      const a = r.v('Correct Answer').toLowerCase();
      if (a !== 'true' && a !== 'false') error(r, 'Correct Answer', 'For a true_false question write true or false.'); else answerKey = [a];
    } else {
      options = OPTION_COLUMNS.flatMap((h, i) => (r.raw(h).trim() ? [{ id: 'abcdef'[i], text: r.raw(h).trim() }] : []));
      if (options.length < 2) error(r, 'Option A', 'A single_choice or multiple_choice question needs at least two options.');
      const letters = list(r.v('Correct Answer').toLowerCase(), /[,;\s/]+/);
      if (!letters.length) error(r, 'Correct Answer', 'Correct Answer is required (option letters such as B or A,C).');
      for (const l of letters) if (!options.some((o) => o.id === l)) error(r, 'Correct Answer', `Option "${l.toUpperCase()}" is not filled in on this row.`);
      if (new Set(letters).size !== letters.length) error(r, 'Correct Answer', 'An option letter appears twice.');
      answerKey = letters;
    }
    const number = num(r, 'Version Number', { int: true, min: 1 }) ?? q.versions + 1; q.versions = Math.max(q.versions, number);
    const used = versionNumbers.get(r.v('Question Key')) ?? new Set<number>(); versionNumbers.set(r.v('Question Key'), used);
    if (used.has(number)) error(r, 'Version Number', `Version ${number} of question ${r.v('Question Key')} is used twice.`); used.add(number);
    const explanation = text(r, 'Explanation', 5000); const source = text(r, 'Source Reference', 300);
    const publishing = status === 'published' || status === 'archived';
    const objectiveIds = objectivesOf(r, 'Objective Keys', q.moduleKey);
    if (publishing && !objectiveIds.length && r.v('Objective Keys') === '') error(r, 'Objective Keys', `A ${status} version needs at least one learning objective.`);
    if (publishing && !explanation) error(r, 'Explanation', `An explanation is required before a version is ${status}.`);
    const answerOk = answerKey.length > 0 && answerKey.every((a) => options.some((o) => o.id === a));
    if (answerOk) { try { validateQuestionContent({ type, difficulty, cognitiveLevel: level, stem, options, answerKey, explanation: explanation ?? undefined, sourceReference: source ?? undefined } as never, publishing && !!explanation); } catch (e) { error(r, 'Correct Answer', exceptionMessage(e)); } }
    const id = uid('version', key); versions.set(key, { id, questionKey: r.v('Question Key'), status });
    rows.versions.push({ id, question_id: q.id, version_number: number, type, difficulty, cognitive_level: level, stem, options, answer_key: answerKey, explanation, source_reference: source, status });
    for (const o of objectiveIds) rows.versionObjectives.push({ question_version_id: id, objective_id: o });
  }
  for (const [key, q] of questions) if (!rows.versions.some((v) => v.question_id === q.id)) { const r = tables.questions.rows.find((x) => x.v('Question Key') === key); if (r) error(r, 'Question Key', `Question "${key}" has no version on the Question Versions sheet.`); }

  // ---- Quiz questions ----
  const quizOrder = orderer(); const quizPins = new Map<string, Set<string>>();
  for (const r of tables.quiz.rows) {
    const a = known(assignments, r, 'Assignment Key', 'Assignment'); const v = known(versions, r, 'Version Key', 'Question version');
    const points = num(r, 'Points', { gt0: true, max: 1000, decimals: 2, required: true }); const ordinal = quizOrder(r, r.v('Assignment Key'));
    if (!a || !v) continue;
    if (a.kind !== 'quiz') { error(r, 'Assignment Key', `Assignment "${r.v('Assignment Key')}" is not a quiz.`); continue; }
    const q = questions.get(v.questionKey)!;
    if (q.moduleKey !== a.moduleKey) { error(r, 'Version Key', `Version "${r.v('Version Key')}" belongs to a question of module ${q.moduleKey}; this quiz is in module ${a.moduleKey}.`); continue; }
    if (v.status !== 'published' && v.status !== 'archived') error(r, 'Version Key', `Version "${r.v('Version Key')}" is ${v.status}. Only published or archived versions can be in a quiz.`);
    const seen = quizPins.get(r.v('Assignment Key')) ?? new Set<string>(); quizPins.set(r.v('Assignment Key'), seen);
    if (seen.has(v.questionKey)) error(r, 'Version Key', `Question ${v.questionKey} is already in this quiz (use one version per question).`); seen.add(v.questionKey);
    if (points === null) continue;
    rows.quizQuestions.push({ assignment_id: a.id, question_id: q.id, question_version_id: v.id, ordinal, points });
  }

  // ---- Resources (record only) ----
  tables.resources.rows.forEach((r, i) => {
    const key = r.v('Resource Key') ? claimKey(r, 'Resource Key', 'resource', true) : null; const name = text(r, 'File Name', 255, true); const mime = text(r, 'MIME Type', 100, true); const size = num(r, 'Size Bytes', { int: true, min: 0 });
    if (r.v('Resource Key') && !key) return;
    if (!name || !mime) return;
    if (/[\\/]|^[a-z][a-z0-9+.-]*:/i.test(name)) { error(r, 'File Name', 'File Name must be a plain file name, not a path or a link.'); return; }
    if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(mime)) { error(r, 'MIME Type', `MIME Type "${mime}" is not valid (for example image/png).`); return; }
    rows.media.push({ id: uid('resource', key ?? `${name}#${i}`), original_filename: name, mime_type: mime, size_bytes: size ?? 0 });
  });
  if (rows.media.length) push(warnings, 'Resources', null, `${rows.media.length} resource(s) are recorded only. The files are not imported: upload them again in the Course Builder.`);

  if (issues.length) return result();

  // ---- W7 builder (sorts, keys, seals with contentChecksum) and W8 analyzer (the one verdict) ----
  const pkg = buildCoursePackage(rows, now);
  const analysis = analyzeCoursePackage(pkg);
  if (!analysis.ok) {
    const where = packageKeyOrigins(rows, origins);
    for (const problem of analysis.problems) {
      const m = /^([A-Za-z0-9][A-Za-z0-9._-]*):\s*([\s\S]*)$/.exec(problem); const hit = m ? where.get(m[1]) : undefined;
      if (hit) { const [sheet, cell] = hit.at.split('!'); issues.push({ at: hit.at, sheet, cell, message: `${hit.key}: ${m![2]}` }); }
      else issues.push({ at: 'Package', sheet: 'Package', cell: null, message: problem });
    }
    return result();
  }
  return result({ ok: true, package: pkg, analysisWarnings: analysis.warnings });
}

/** Blocks of a reading lesson from plain text: blank line = paragraph break, "# " heading, "- " bullets, ``` fenced code. */
export function readingBlocks(text: string): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = []; let para: string[] = []; let bullets: string[] = []; let code: string[] | null = null;
  const flush = () => { if (para.length) blocks.push({ type: 'paragraph', text: para.join('\n') }); if (bullets.length) blocks.push({ type: 'bullet_list', items: bullets }); para = []; bullets = []; };
  for (const line of text.split('\n')) {
    if (line.trim().startsWith('```')) { if (code) { blocks.push({ type: 'code', text: code.join('\n') }); code = null; } else { flush(); code = []; } continue; }
    if (code) { code.push(line); continue; }
    if (!line.trim()) { flush(); continue; }
    if (/^#{1,3}\s+/.test(line)) { flush(); blocks.push({ type: 'heading', text: line.replace(/^#{1,3}\s+/, '').trim() }); continue; }
    if (/^[-*•]\s+/.test(line)) { if (para.length) flush(); bullets.push(line.replace(/^[-*•]\s+/, '').trim()); continue; }
    if (bullets.length) flush();
    para.push(line.trimEnd());
  }
  if (code) blocks.push({ type: 'code', text: code.join('\n') });
  flush();
  return blocks;
}

/** Re-derives the local keys W7's builder gives rows, so a problem the analyzer reports against "m1-as1" can be shown against the cell the row came from. */
function packageKeyOrigins(rows: ExportRows, origins: Map<string, { at: string; key: string }>): Map<string, { at: string; key: string }> {
  const out = new Map<string, { at: string; key: string }>();
  const set = (pkgKey: string, id: string) => { const o = origins.get(id); if (o) out.set(pkgKey, o); };
  const byOrd = <T extends { ordinal: number; id: string }>(xs: T[]) => [...xs].sort((a, b) => a.ordinal - b.ordinal || a.id.localeCompare(b.id));
  byOrd(rows.lessons).forEach((l, i) => {
    const m = `m${i + 1}`; set(m, l.id);
    byOrd(rows.objectives.filter((o) => o.lesson_id === l.id)).forEach((o, j) => set(`${m}-o${j + 1}`, o.id));
    byOrd(rows.sections.filter((s) => s.lesson_id === l.id)).forEach((s, j) => { set(`${m}-s${j + 1}`, s.id); byOrd(rows.activities.filter((a) => a.section_id === s.id)).forEach((a, k) => set(`${m}-s${j + 1}-a${k + 1}`, a.id)); });
    [...rows.assignments.filter((a) => a.lesson_id === l.id)].sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)).forEach((a, j) => set(`${m}-as${j + 1}`, a.id));
  });
  [...rows.questions].sort((a, b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id)).forEach((q, i) => { set(`q${i + 1}`, q.id); rows.versions.filter((v) => v.question_id === q.id).forEach((v) => set(`q${i + 1}-v${v.version_number}`, v.id)); });
  return out;
}
