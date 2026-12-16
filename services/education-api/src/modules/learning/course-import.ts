import { activityTypes, validContentRef, validTypeRef, type ContentRef } from './curriculum.service';
import { validateActivityContent } from './activity-content.schema';
import { assertAssignmentMatchesActivityType, validProgrammingAssignment } from './assignment-compat';
import { normalizeAssignmentAcademic, normalizeTags } from './course-academic';
import { practicalConstraintPatch, type PracticalLanguage } from './practical-content';
import { validateQuestionContent } from './question-bank.service';
import { COURSE_PACKAGE_FORMAT, validateCoursePackage } from './course-package';
import { CHALLENGE_LIMITS, planChallenge, type PlanChallenge } from './course-challenge';
import { SYMBOLIC_ACTIONS } from './symbolic-rules/symbolic-rule-compiler.service';

/**
 * Course Import (PR-W8), analysis half. Pure: a parsed JSON document in; a verdict out.
 *
 * `analyzeCoursePackage` is the ONE place that decides whether a package may be imported. The preview endpoint shows its verdict, the import endpoint re-runs it on the
 * bytes it receives and writes only from the plan it returns, so nothing the client checked is trusted. It reuses validateCoursePackage (the W7 format rules) and then the very
 * validators authoring uses (practical content, activity content, question content, academic enums), so imported data meets the same rules as authored data.
 *
 * Nothing here executes package content: starter code and workspaces are only checked as data and stored. Database ids are never read from a package: every reference
 * is a local key, and a UUID-shaped value found anywhere is removed (with a warning), because it could only point at someone else's rows.
 */
export const IMPORT_LIMITS = {
  maxBytes: 1_048_576, maxDepth: 40, maxNodes: 60_000, modules: 100, sectionsPerModule: 100, activitiesPerSection: 100, assignmentsPerModule: 50, objectivesPerModule: 50,
  questions: 1_000, versionsPerQuestion: 20, rubricPerAssignment: 20, quizQuestions: 200, constraintsBytes: 300 * 1024, contentBytes: 256 * 1024,
} as const;

type Obj = Record<string, unknown>;
export interface ImportWarning { code: string; path: string; message: string }
export interface ImportSummary {
  title: string; description: string | null; level: string | null; tags: string[];
  modules: number; sections: number; activities: number; assignments: number; quizzes: number; questions: number; questionVersions: number;
  blocklyPracticals: number; pythonPracticals: number; rubricCriteria: number; resources: number; unresolvedReferences: number; warnings: number; skippedAssignments: number;
}
export interface PlanObjective { key: string; code: string; description: string; ordinal: number; competencies: Array<{ code: string; weight: number }> }
export interface PlanActivity { key: string; title: string; type: string; ordinal: number; required: boolean; status: 'draft' | 'published'; contentRef: ContentRef | { kind: 'assignment'; key: string }; content: unknown; objectiveKeys: string[] }
export interface PlanSection { key: string; title: string; ordinal: number; status: 'draft' | 'published'; activities: PlanActivity[] }
export interface PlanAssignment {
  key: string; kind: 'practical' | 'quiz' | 'other'; challengeKey?: string; title: string; instructions: string; objectives: string[]; difficulty: string | null; assignmentType: string | null; passScore: number | null;
  gradingMethod: string | null; allowedBlocks: unknown[]; constraints: Obj; language: PracticalLanguage | null;
  rubric: Array<{ title: string; description: string | null; maxPoints: number; ordinal: number; descriptors: string[] | null }>;
  quiz: Array<{ questionKey: string; versionKey: string; ordinal: number; points: number }>;
}
export interface PlanModule { key: string; title: string; ordinal: number; content: unknown; objectives: PlanObjective[]; sections: PlanSection[]; assignments: PlanAssignment[]; prerequisites: Array<{ moduleKey: string; required: boolean; minimumScore: number | null }> }
export interface PlanVersion { key: string; versionNumber: number; status: 'draft' | 'in_review' | 'published' | 'archived'; type: string; difficulty: string; cognitiveLevel: string; stem: string; options: unknown[]; answerKey: string[]; explanation: string | null; sourceReference: string | null; objectiveKeys: string[] }
export interface PlanQuestion { key: string; code: string; domain: string | null; moduleKey: string; versions: PlanVersion[] }
export interface ImportPlan { sha256: string; course: { title: string; description: string | null; tags: string[]; levelCode: string | null }; modules: PlanModule[]; questions: PlanQuestion[]; challenges: PlanChallenge[] }
export interface ImportAnalysis { ok: boolean; problems: string[]; warnings: ImportWarning[]; summary: ImportSummary | null; plan: ImportPlan | null }

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const KEY = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const messageOf = (e: unknown) => { const r = (e as { getResponse?: () => unknown }).getResponse?.(); const m = isObj(r) ? r.message : r; return String(Array.isArray(m) ? m.join(' ') : m ?? (e as Error).message ?? e); };
/** A number the database column (numeric(p,2)) can hold exactly: at most two decimals and below the column's range. Anything else would be rounded or refused by the database. */
const fits = (n: number, max: number, minExclusive = false) => Number.isFinite(n) && (minExclusive ? n > 0 : n >= 0) && n <= max && Math.round(n * 100) / 100 === n;
const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v ?? null), 'utf8');

/** Shape limits, checked before anything else reads the document: size, depth and node count. Iterative, so a hostile document cannot overflow the stack. */
export function shapeProblems(raw: unknown): string[] {
  let size: number;
  try { size = bytes(raw); } catch { return ['The package cannot be serialised.']; }
  if (size > IMPORT_LIMITS.maxBytes) return [`The package is ${size} bytes; the limit is ${IMPORT_LIMITS.maxBytes}.`];
  const stack: Array<[unknown, number]> = [[raw, 1]]; let nodes = 0;
  while (stack.length) {
    const [value, depth] = stack.pop()!;
    if (++nodes > IMPORT_LIMITS.maxNodes) return [`The package has more than ${IMPORT_LIMITS.maxNodes} values.`];
    if (depth > IMPORT_LIMITS.maxDepth) return [`The package is nested deeper than ${IMPORT_LIMITS.maxDepth} levels.`];
    if (Array.isArray(value)) for (const item of value) stack.push([item, depth + 1]);
    else if (isObj(value)) for (const item of Object.values(value)) stack.push([item, depth + 1]);
  }
  return [];
}

export function analyzeCoursePackage(raw: unknown): ImportAnalysis {
  const warnings: ImportWarning[] = [];
  const problems: string[] = [];
  const fail = (): ImportAnalysis => ({ ok: false, problems, warnings, summary: null, plan: null });
  const warn = (code: string, path: string, message: string) => { warnings.push({ code, path, message }); };
  const check = (path: string, fn: () => void) => { try { fn(); } catch (e) { problems.push(`${path}: ${messageOf(e)}`); } };

  const shape = shapeProblems(raw);
  if (shape.length) { problems.push(...shape); return fail(); }
  if (!isObj(raw) || raw.format !== COURSE_PACKAGE_FORMAT) { problems.push(`This is not a ${COURSE_PACKAGE_FORMAT} file.`); return fail(); }
  problems.push(...validateCoursePackage(raw));
  if (problems.length) return fail(); // the W7 rules (format, version, checksum, keys, references, secrets) are never relaxed

  const pkg = raw;
  const mediaKeys = new Set<string>(list(isObj(pkg.resources) ? pkg.resources.mediaAssets : []).map((m) => str(isObj(m) ? m.key : '')).filter(Boolean));
  const mediaCount = mediaKeys.size;
  const moduleRaws = list(pkg.modules).filter(isObj);
  if (moduleRaws.length > IMPORT_LIMITS.modules) problems.push(`At most ${IMPORT_LIMITS.modules} modules can be imported.`);
  const questionRaws = list(pkg.questionBank).filter(isObj);
  if (questionRaws.length > IMPORT_LIMITS.questions) problems.push(`At most ${IMPORT_LIMITS.questions} questions can be imported.`);

  let removedForeign = 0; let removedMedia = 0;
  /** Removes what a package must not be able to point at (a UUID is someone else's row; a resource key is a file that is not packaged) and returns clean content. */
  const clean = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (UUID.test(value)) { removedForeign += 1; return undefined; }
      if (mediaKeys.has(value) || /^unresolved:\d+$/.test(value)) { removedMedia += 1; return undefined; }
      return value;
    }
    if (Array.isArray(value)) return value.map(clean).filter((v) => v !== undefined);
    if (isObj(value)) { const out: Obj = {}; for (const [k, v] of Object.entries(value)) { const c = clean(v); if (c !== undefined) out[k] = c; } return out; }
    return value;
  };

  // ---- course ----
  const courseRaw = isObj(pkg.course) ? pkg.course : {};
  const title = str(courseRaw.title).trim();
  if (!title || title.length > 200) problems.push('course.title must be 1–200 characters.');
  const description = typeof courseRaw.description === 'string' ? courseRaw.description.trim().slice(0, 4000) : null;
  if (typeof courseRaw.description === 'string' && courseRaw.description.trim().length > 4000) warn('DESCRIPTION_SHORTENED', 'course.description', 'The description is longer than 4000 characters and was shortened.');
  let tags: string[] = [];
  check('course.tags', () => { tags = normalizeTags(courseRaw.tags ?? []); });
  const levelRaw = isObj(courseRaw.level) ? courseRaw.level : null;
  const levelCode = levelRaw ? str(levelRaw.code) || null : null;

  // ---- robot challenges used by assignments ----
  const challengeRaws = list(pkg.challenges);
  if (challengeRaws.length > CHALLENGE_LIMITS.challenges) problems.push(`At most ${CHALLENGE_LIMITS.challenges} robot challenges can be imported.`);
  const challenges = challengeRaws.map((c) => planChallenge(c, clean, problems)).filter((c): c is PlanChallenge => !!c);
  const challengeKeys = new Set(challenges.map((c) => c.key));

  // ---- modules ----
  const modules: PlanModule[] = [];
  const moduleByKey = new Map<string, PlanModule>(); const objectiveModule = new Map<string, string>(); const assignmentByKey = new Map<string, PlanAssignment>(); const skippedAssignments = new Set<string>();
  const usedModuleOrdinals = new Set<number>();
  for (const [mi, m] of moduleRaws.entries()) {
    const key = str(m.key); const where = `modules[${mi}]`;
    if (!KEY.test(key)) { problems.push(`${where}: the key is not valid.`); continue; }
    const mTitle = str(m.title).trim(); if (!mTitle || mTitle.length > 200) problems.push(`${key}: title must be 1–200 characters.`);
    const ordinal = Number(m.ordinal); if (!Number.isInteger(ordinal) || ordinal < 1 || usedModuleOrdinals.has(ordinal)) problems.push(`${key}: ordinal must be a unique positive integer.`); usedModuleOrdinals.add(ordinal);
    const content = clean(m.content ?? {}); if (!isObj(content)) problems.push(`${key}: content must be an object.`); else if (bytes(content) > IMPORT_LIMITS.contentBytes) problems.push(`${key}: content is too large.`);
    const mod: PlanModule = { key, title: mTitle, ordinal, content: isObj(content) ? content : {}, objectives: [], sections: [], assignments: [], prerequisites: [] };
    modules.push(mod); moduleByKey.set(key, mod);

    // objectives
    const objectiveRaws = list(m.objectives).filter(isObj);
    if (objectiveRaws.length > IMPORT_LIMITS.objectivesPerModule) problems.push(`${key}: at most ${IMPORT_LIMITS.objectivesPerModule} learning objectives per module.`);
    const codes = new Set<string>(); const objectiveOrdinals = new Set<number>();
    for (const o of objectiveRaws) {
      const oKey = str(o.key); const code = str(o.code).trim(); const text = str(o.description).trim(); const oOrd = Number(o.ordinal);
      if (!KEY.test(oKey) || !code || code.length > 40 || !text || text.length > 500) { problems.push(`${key}: a learning objective is invalid (key, code ≤ 40, description ≤ 500).`); continue; }
      if (codes.has(code.toLowerCase())) problems.push(`${key}: objective code ${code} is used twice.`); codes.add(code.toLowerCase());
      if (!Number.isInteger(oOrd) || oOrd < 1 || objectiveOrdinals.has(oOrd)) problems.push(`${oKey}: ordinal must be a unique positive integer.`); objectiveOrdinals.add(oOrd);
      const competencies = list(o.competencies).filter(isObj).map((c) => ({ code: str(c.code), weight: Number(c.weight) })).filter((c) => c.code);
      if (competencies.some((c) => !fits(c.weight, 100, true))) problems.push(`${oKey}: competency weights must be between 0 and 100 with at most two decimals.`);
      mod.objectives.push({ key: oKey, code, description: text, ordinal: oOrd, competencies }); objectiveModule.set(oKey, key);
    }

    // assignments (before sections: activities may point at them)
    const assignmentRaws = list(m.assignments).filter(isObj);
    if (assignmentRaws.length > IMPORT_LIMITS.assignmentsPerModule) problems.push(`${key}: at most ${IMPORT_LIMITS.assignmentsPerModule} assignments per module.`);
    let quizzesInModule = 0;
    for (const a of assignmentRaws) {
      const aKey = str(a.key); const kind = str(a.kind); const aTitle = str(a.title).trim();
      if (!KEY.test(aKey) || !aTitle || aTitle.length > 200) { problems.push(`${key}: an assignment has an invalid key or title.`); continue; }
      const challengeKey = challengeKeys.has(str(a.challengeKey)) ? str(a.challengeKey) : undefined;
      // A file made before challenges travelled with the course names one but does not carry it.
      if (kind === 'challenge' && !challengeKey) { skippedAssignments.add(aKey); warn('CHALLENGE_NOT_IMPORTED', aKey, `"${aTitle}" uses a robot challenge from the challenge library. Challenges are not part of a course package, so this assignment was not imported.`); continue; }
      const settingsRaw = isObj(a.settings) ? a.settings : {};
      if (a.settings !== undefined && !isObj(a.settings)) problems.push(`${aKey}: settings must be an object.`);
      const settings = clean(settingsRaw) as Obj;
      delete settings.templateId;
      const instructions = typeof a.instructions === 'string' ? a.instructions : '';
      if (instructions.length > 20_000) problems.push(`${aKey}: instructions are too long.`);
      const plan: PlanAssignment = { key: aKey, kind: 'other', title: aTitle, instructions, objectives: [], difficulty: null, assignmentType: null, passScore: null, gradingMethod: null, allowedBlocks: [], constraints: {}, language: null, rubric: [], quiz: [] };
      check(aKey, () => {
        const academic = normalizeAssignmentAcademic({ difficulty: a.difficulty === null || a.difficulty === undefined ? null : str(a.difficulty), assignmentType: a.assignmentType === null || a.assignmentType === undefined ? null : str(a.assignmentType),
          gradingMethod: a.gradingMethod === null || a.gradingMethod === undefined ? null : str(a.gradingMethod), passScore: a.passScore === null || a.passScore === undefined ? null : Number(a.passScore), learningObjectives: list(a.objectives).map(String) });
        if (academic.pass_score !== null && academic.pass_score !== undefined && !fits(academic.pass_score, 9999.99)) throw new Error('The pass score must be at most 9999.99 with at most two decimals.');
        plan.difficulty = academic.difficulty ?? null; plan.assignmentType = academic.assignment_type ?? null; plan.gradingMethod = academic.grading_method ?? null; plan.passScore = academic.pass_score ?? null; plan.objectives = academic.learning_objectives ?? [];
      });
      if (kind === 'practical') {
        plan.kind = 'practical';
        const pr = isObj(a.practical) ? a.practical : {};
        const language = str(pr.language);
        const extra = Object.keys(pr).filter((k) => !['language', 'starterCode', 'starterWorkspace', 'simulationCriteria', 'hints', 'hintsEnabled'].includes(k));
        if (extra.length) problems.push(`${aKey}: the practical has unsupported fields (${extra.join(', ')}).`);
        if (language !== 'python' && language !== 'blockly') problems.push(`${aKey}: a practical needs language python or blockly.`);
        else {
          plan.language = language;
          const overlap = Object.keys(settings).filter((k) => ['language', 'starterCode', 'starterWorkspace', 'simulationCriteria', 'hints', 'hintsEnabled'].includes(k));
          if (overlap.length) problems.push(`${aKey}: settings repeat practical fields (${overlap.join(', ')}).`);
          if (settings.kind === 'knowledge_check') problems.push(`${aKey}: a practical cannot be a quiz.`);
          const input = { ...(pr.starterCode !== undefined ? { starterCode: pr.starterCode as string | null } : {}), ...(pr.starterWorkspace !== undefined ? { starterWorkspace: pr.starterWorkspace as Obj | null } : {}), ...(pr.simulationCriteria !== undefined ? { simulationCriteria: pr.simulationCriteria as Obj | null } : {}) };
          let patch: Obj = {};
          check(aKey, () => { patch = practicalConstraintPatch(language, input); });
          // starter text and workspaces are validated as DATA by the authoring rules; the cleaned copy is NOT used for them (clean() must not alter code or blocks)
          const kept: Obj = {};
          for (const [k, v] of Object.entries(patch)) if (v !== null) kept[k] = v;
          if (pr.hints !== undefined) {
            const hints = pr.hints;
            if (!Array.isArray(hints) || hints.length > 10 || hints.some((h) => typeof h !== 'string' || h.length > 2000)) problems.push(`${aKey}: hints must be up to 10 texts of at most 2000 characters.`); else kept.hints = hints;
          }
          if (pr.hintsEnabled !== undefined) { if (typeof pr.hintsEnabled !== 'boolean') problems.push(`${aKey}: hintsEnabled must be true or false.`); else kept.hintsEnabled = pr.hintsEnabled; }
          plan.constraints = { ...settings, language, ...kept };
        }
      } else if (kind === 'quiz') {
        plan.kind = 'quiz'; quizzesInModule += 1;
        const pass = Number(settings.passPercent);
        if (!Number.isInteger(pass) || pass < 1 || pass > 100) problems.push(`${aKey}: the quiz passing score must be a whole number from 1 to 100.`);
        plan.constraints = { ...settings, kind: 'knowledge_check', passPercent: pass };
        // The course's default attempt limit: a classroom delivery that gives no limit of its own takes it. Absent or null = unlimited.
        const limit = settings.maxAttempts;
        if (limit === null) delete plan.constraints.maxAttempts;
        else if (limit !== undefined && !(typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= 100)) problems.push(`${aKey}: the quiz attempt limit must be a whole number from 1 to 100.`);
        const pins = list(a.quiz).filter(isObj);
        if (pins.length > IMPORT_LIMITS.quizQuestions) problems.push(`${aKey}: at most ${IMPORT_LIMITS.quizQuestions} questions in a quiz.`);
        const pinOrdinals = new Set<number>(); const pinQuestions = new Set<string>();
        for (const p of pins) {
          const ord = Number(p.ordinal); const pts = Number(p.points);
          if (!Number.isInteger(ord) || ord < 1 || pinOrdinals.has(ord)) problems.push(`${aKey}: quiz ordinals must be unique positive integers.`); pinOrdinals.add(ord);
          if (!fits(pts, 1000, true)) problems.push(`${aKey}: question points must be above 0 and at most 1000, with at most two decimals.`);
          if (pinQuestions.has(str(p.questionKey))) problems.push(`${aKey}: a question is used twice in the quiz.`); pinQuestions.add(str(p.questionKey));
          plan.quiz.push({ questionKey: str(p.questionKey), versionKey: str(p.versionKey), ordinal: ord, points: pts });
        }
      } else if (kind === 'other' || kind === 'challenge') {
        const k = settings.kind;
        const blocks = list(a.allowedBlocks).filter((b): b is string => typeof b === 'string');
        if (k === 'physical_lab') {
          // Only the teaching settings travel. Who may run a robot is decided by sessions and approvals, which are never in a course file.
          const kept: Obj = { kind: 'physical_lab' };
          if (typeof settings.completionAuthority === 'string') kept.completionAuthority = settings.completionAuthority.slice(0, 100);
          if (typeof settings.requiresPriorSymbolicPass === 'boolean') kept.requiresPriorSymbolicPass = settings.requiresPriorSymbolicPass;
          if (Object.keys(settings).some((x) => !(x in kept))) warn('PHYSICAL_LAB_SETTINGS_REMOVED', aKey, `Some settings of "${aTitle}" are not teaching settings and were not imported.`);
          plan.constraints = kept; plan.allowedBlocks = blocks.filter((b) => (SYMBOLIC_ACTIONS as readonly string[]).includes(b));
          warn('PHYSICAL_LAB_NEEDS_POLICY', aKey, `"${aTitle}" is a physical lab: its teaching content is imported, but the activity stays a draft and no robot run is authorised.`);
        } else {
          if (k !== undefined && k !== 'symbolic_program') problems.push(`${aKey}: assignment kind "${String(k)}" is not supported.`);
          if (k === 'symbolic_program') check(aKey, () => { plan.allowedBlocks = validProgrammingAssignment({ title: aTitle, instructions, allowedBlocks: blocks }).allowedBlocks; });
          else if (k === undefined) plan.allowedBlocks = blocks.filter((b) => (SYMBOLIC_ACTIONS as readonly string[]).includes(b));
          plan.constraints = { ...settings };
        }
      } else problems.push(`${aKey}: unknown assignment kind "${kind}".`);
      if (bytes(plan.constraints) > IMPORT_LIMITS.constraintsBytes) problems.push(`${aKey}: the configuration is too large.`);

      if (challengeKey && plan.kind !== 'quiz') plan.challengeKey = challengeKey;
      // rubric
      const rubricRaws = list(a.rubric).filter(isObj);
      if (rubricRaws.length > IMPORT_LIMITS.rubricPerAssignment) problems.push(`${aKey}: at most ${IMPORT_LIMITS.rubricPerAssignment} rubric criteria.`);
      const rubricOrdinals = new Set<number>();
      for (const r of rubricRaws) {
        const rt = str(r.title).trim(); const max = Number(r.maxPoints); const ord = Number(r.ordinal);
        const descriptors = r.descriptors === null || r.descriptors === undefined ? null : r.descriptors;
        if (!rt || rt.length > 200) problems.push(`${aKey}: a rubric criterion needs a title of at most 200 characters.`);
        if (!fits(max, 10000, true)) problems.push(`${aKey}: rubric points must be above 0 and at most 10000, with at most two decimals.`);
        if (!Number.isInteger(ord) || ord < 1 || rubricOrdinals.has(ord)) problems.push(`${aKey}: rubric ordinals must be unique positive integers.`); rubricOrdinals.add(ord);
        if (descriptors !== null && (!Array.isArray(descriptors) || descriptors.length !== 4 || descriptors.some((d) => typeof d !== 'string' || !d.trim() || d.length > 1000))) problems.push(`${aKey}: rubric descriptors must be exactly four non-empty texts.`);
        plan.rubric.push({ title: rt, description: typeof r.description === 'string' ? r.description : null, maxPoints: max, ordinal: ord, descriptors: descriptors as string[] | null });
      }
      mod.assignments.push(plan); assignmentByKey.set(aKey, plan);
    }
    if (quizzesInModule > 1) problems.push(`${key}: a module can have only one quiz.`);

    // sections and activities
    const sectionRaws = list(m.sections).filter(isObj);
    if (sectionRaws.length > IMPORT_LIMITS.sectionsPerModule) problems.push(`${key}: at most ${IMPORT_LIMITS.sectionsPerModule} sections per module.`);
    const sectionOrdinals = new Set<number>();
    for (const s of sectionRaws) {
      const sKey = str(s.key); const sTitle = str(s.title).trim(); const sOrd = Number(s.ordinal);
      if (!KEY.test(sKey) || !sTitle || sTitle.length > 200) { problems.push(`${key}: a section has an invalid key or title.`); continue; }
      if (!Number.isInteger(sOrd) || sOrd < 1 || sectionOrdinals.has(sOrd)) problems.push(`${sKey}: ordinal must be a unique positive integer.`); sectionOrdinals.add(sOrd);
      if (s.status !== 'draft' && s.status !== 'published') problems.push(`${sKey}: status must be draft or published.`);
      const section: PlanSection = { key: sKey, title: sTitle, ordinal: sOrd, status: s.status === 'published' ? 'published' : 'draft', activities: [] };
      const activityRaws = list(s.activities).filter(isObj);
      if (activityRaws.length > IMPORT_LIMITS.activitiesPerSection) problems.push(`${sKey}: at most ${IMPORT_LIMITS.activitiesPerSection} activities per section.`);
      const activityOrdinals = new Set<number>();
      for (const act of activityRaws) {
        const aKey = str(act.key); const aTitle = str(act.title).trim(); const type = str(act.type); const aOrd = Number(act.ordinal);
        if (!KEY.test(aKey) || !aTitle || aTitle.length > 200) { problems.push(`${sKey}: an activity has an invalid key or title.`); continue; }
        if (!activityTypes.has(type)) { problems.push(`${aKey}: unknown activity type "${type}".`); continue; }
        if (!Number.isInteger(aOrd) || aOrd < 1 || activityOrdinals.has(aOrd)) problems.push(`${aKey}: ordinal must be a unique positive integer.`); activityOrdinals.add(aOrd);
        if (typeof act.required !== 'boolean') problems.push(`${aKey}: required must be true or false.`);
        if (act.status !== 'draft' && act.status !== 'published') problems.push(`${aKey}: status must be draft or published.`);
        let status: 'draft' | 'published' = act.status === 'published' ? 'published' : 'draft';

        // content reference: only local keys. A UUID here would point at someone else's row.
        let ref: PlanActivity['contentRef'] = { kind: 'none' };
        const refRaw = act.contentRef;
        if (!isObj(refRaw)) problems.push(`${aKey}: contentRef is invalid.`);
        else if (refRaw.kind === 'assignment') {
          const target = str(refRaw.id);
          if (UUID.test(target)) problems.push(`${aKey}: contentRef must name a local key, not a database id.`);
          else if (skippedAssignments.has(target)) { warn('ACTIVITY_WITHOUT_ASSIGNMENT', aKey, `"${aTitle}" pointed at an assignment that was not imported; it is imported as a draft without a link.`); status = 'draft'; }
          else if (!assignmentByKey.has(target)) problems.push(`${aKey}: contentRef points at "${target}", which is not an assignment of this module.`);
          else { ref = { kind: 'assignment', key: target }; check(aKey, () => assertAssignmentMatchesActivityType(type, assignmentByKey.get(target)!.constraints)); }
        } else check(aKey, () => { ref = validContentRef(refRaw); });
        if (ref.kind !== 'none') check(aKey, () => validTypeRef(type, ref.kind === 'assignment' && 'key' in ref ? { kind: 'assignment', id: '00000000-0000-4000-8000-000000000000' } : ref as ContentRef));

        // content: media cannot be restored, so references to it are removed (and a video, which is nothing without its file, becomes a draft)
        let content: unknown = {};
        const contentRaw = act.content;
        if (contentRaw !== undefined && contentRaw !== null && !isObj(contentRaw)) problems.push(`${aKey}: content must be an object.`);
        else if (isObj(contentRaw)) {
          let working: Obj = structuredClone(contentRaw);
          const before = removedMedia;
          if (type === 'reading') {
            const blocks = list(working.blocks);
            const keptBlocks = blocks.filter((b) => !(isObj(b) && b.type === 'image'));
            if (keptBlocks.length !== blocks.length) { warn('IMAGE_NOT_IMPORTED', aKey, `${blocks.length - keptBlocks.length} image(s) in "${aTitle}" were not imported: media files are not part of a course package.`); }
            working = { ...working, blocks: keptBlocks }; if (working.mediaIds !== undefined) working.mediaIds = [];
          } else if (type === 'video') {
            warn('VIDEO_NOT_IMPORTED', aKey, `The video file of "${aTitle}" is not part of the package. The activity is imported as a draft: upload the video again, then publish it.`);
            working = {}; status = 'draft';
          }
          const cleaned = (type === 'reading' ? working : clean(working)) as Obj;
          if (type === 'reading') { const blocks = clean(cleaned.blocks); cleaned.blocks = blocks; }
          if (removedMedia > before && type !== 'reading' && type !== 'video') warn('MEDIA_REFERENCE_REMOVED', aKey, `"${aTitle}" referred to media files that are not part of the package; the references were removed.`);
          content = cleaned;
          check(aKey, () => { content = validateActivityContent(type, cleaned) ?? {}; });
          if (bytes(content) > IMPORT_LIMITS.contentBytes) problems.push(`${aKey}: content is too large.`);
        }
        if (status === 'published') {
          if (type === 'reading') { const c = content as { blocks?: unknown[]; mediaIds?: unknown[] }; if (!c.blocks?.length && !c.mediaIds?.length) { status = 'draft'; warn('ACTIVITY_DRAFT', aKey, `"${aTitle}" has no text left after media was removed; it is imported as a draft.`); } }
          if (type === 'physical_lab') { status = 'draft'; warn('ACTIVITY_DRAFT', aKey, `"${aTitle}" is a physical lab; it is imported as a draft because physical labs need a course-specific evidence policy.`); }
          if (ref.kind === 'none') { status = 'draft'; warn('ACTIVITY_DRAFT', aKey, `"${aTitle}" has no content reference; it is imported as a draft.`); }
        }
        const objectiveKeys = list(act.objectiveKeys).map(String);
        for (const ok of objectiveKeys) if (objectiveModule.get(ok) !== key) problems.push(`${aKey}: objective ${ok} does not belong to this module.`);
        section.activities.push({ key: aKey, title: aTitle, type, ordinal: aOrd, required: act.required === true, status, contentRef: ref, content, objectiveKeys });
      }
      mod.sections.push(section);
    }
  }
  const moduleKeys = new Set(moduleByKey.keys());
  for (const [mi, m] of moduleRaws.entries()) {
    const mod = moduleByKey.get(str(m.key)); if (!mod) continue;
    for (const p of list(m.prerequisites).filter(isObj)) {
      const to = str(p.moduleKey); const min = p.minimumScore === null || p.minimumScore === undefined ? null : Number(p.minimumScore);
      if (!moduleKeys.has(to) || to === mod.key) problems.push(`modules[${mi}]: a prerequisite points at an unknown module or at itself.`);
      if (min !== null && !fits(min, 100)) problems.push(`${mod.key}: the minimum score must be between 0 and 100.`);
      if (typeof p.required !== 'boolean') problems.push(`${mod.key}: prerequisite "required" must be true or false.`);
      mod.prerequisites.push({ moduleKey: to, required: p.required === true, minimumScore: min });
    }
  }
  // prerequisites must not form a cycle
  const edges = new Map(modules.map((m) => [m.key, m.prerequisites.map((p) => p.moduleKey)])); const state = new Map<string, 1 | 2>();
  const cyclic = (k: string): boolean => { if (state.get(k) === 2) return false; if (state.get(k) === 1) return true; state.set(k, 1); for (const n of edges.get(k) ?? []) if (cyclic(n)) return true; state.set(k, 2); return false; };
  if (modules.some((m) => cyclic(m.key))) problems.push('Module prerequisites form a cycle.');

  // ---- question bank ----
  const questions: PlanQuestion[] = []; const questionByKey = new Map<string, PlanQuestion>(); const versionByKey = new Map<string, { q: PlanQuestion; v: PlanVersion }>(); const codes = new Set<string>();
  for (const q of questionRaws) {
    const qKey = str(q.key); const code = str(q.code).trim(); const moduleKey = str(q.moduleKey);
    if (!KEY.test(qKey) || !code || code.length > 80) { problems.push('A question has an invalid key or code.'); continue; }
    if (codes.has(code.toLowerCase())) problems.push(`${qKey}: question code ${code} is used twice.`); codes.add(code.toLowerCase());
    if (!moduleKeys.has(moduleKey)) { problems.push(`${qKey}: it belongs to an unknown module.`); continue; }
    const question: PlanQuestion = { key: qKey, code, domain: typeof q.domain === 'string' ? q.domain.trim().slice(0, 100) || null : null, moduleKey, versions: [] };
    const numbers = new Set<number>(); const versionRaws = list(q.versions).filter(isObj);
    if (versionRaws.length > IMPORT_LIMITS.versionsPerQuestion) problems.push(`${qKey}: at most ${IMPORT_LIMITS.versionsPerQuestion} versions.`);
    for (const v of versionRaws) {
      const vKey = str(v.key); const n = Number(v.versionNumber); const status = str(v.status) as PlanVersion['status'];
      if (!KEY.test(vKey)) { problems.push(`${qKey}: a version has an invalid key.`); continue; }
      if (!Number.isInteger(n) || n < 1 || numbers.has(n)) problems.push(`${vKey}: version number must be a unique positive integer.`); numbers.add(n);
      if (!['draft', 'in_review', 'published', 'archived'].includes(status)) { problems.push(`${vKey}: unknown version status "${status}".`); continue; }
      const objectiveKeys = list(v.objectiveKeys).map(String);
      for (const ok of objectiveKeys) if (objectiveModule.get(ok) !== moduleKey) problems.push(`${vKey}: objective ${ok} does not belong to the question's module.`);
      const content = { type: str(v.type), difficulty: str(v.difficulty), cognitiveLevel: str(v.cognitiveLevel), stem: str(v.stem), options: list(v.options), answerKey: list(v.answerKey), explanation: typeof v.explanation === 'string' ? v.explanation : undefined, sourceReference: typeof v.sourceReference === 'string' ? v.sourceReference : undefined };
      const publishing = status === 'published' || status === 'archived';
      check(vKey, () => validateQuestionContent(content as never, publishing));
      if (publishing && !objectiveKeys.length) problems.push(`${vKey}: a ${status} version needs at least one learning objective (the database does not allow publishing without one).`);
      if (JSON.stringify(content).match(/unresolved:\d+/)) problems.push(`${vKey}: the question refers to something the package could not carry.`);
      if (str(v.stem).length > 5000 || bytes(content.options) > 20_000) problems.push(`${vKey}: the question is too large.`);
      const pv: PlanVersion = { key: vKey, versionNumber: n, status, type: content.type, difficulty: content.difficulty, cognitiveLevel: content.cognitiveLevel, stem: content.stem.trim(), options: content.options, answerKey: content.answerKey as string[],
        explanation: content.explanation?.trim() || null, sourceReference: content.sourceReference?.trim() || null, objectiveKeys };
      question.versions.push(pv); versionByKey.set(vKey, { q: question, v: pv });
    }
    question.versions.sort((a, b) => a.versionNumber - b.versionNumber);
    questions.push(question); questionByKey.set(qKey, question);
  }
  // quiz pins: the question must be in the quiz's module and the pinned version must be a published (or since archived) one
  for (const mod of modules) for (const a of mod.assignments) for (const pin of a.quiz) {
    const found = versionByKey.get(pin.versionKey);
    if (!found || found.q.key !== pin.questionKey) { problems.push(`${a.key}: a quiz question is not in the question bank.`); continue; }
    if (found.q.moduleKey !== mod.key) problems.push(`${a.key}: it uses a question of another module.`);
    if (found.v.status !== 'published' && found.v.status !== 'archived') problems.push(`${a.key}: it uses question ${found.q.code} v${found.v.versionNumber}, which is ${found.v.status}; only published questions can be in a quiz.`);
  }
  // an activity that publishes a quiz needs a question
  for (const mod of modules) for (const s of mod.sections) for (const act of s.activities) {
    if (act.type === 'knowledge_check' && act.status === 'published' && act.contentRef.kind === 'assignment' && 'key' in act.contentRef) {
      const quiz = assignmentByKey.get(act.contentRef.key);
      if (!quiz?.quiz.length) { act.status = 'draft'; warn('ACTIVITY_DRAFT', act.key, `"${act.title}" is a quiz without questions; it is imported as a draft.`); }
    }
  }

  // ---- warnings that describe what the package could not carry ----
  if (mediaCount) warn('MEDIA_NOT_IMPORTED', 'resources.mediaAssets', `${mediaCount} media file(s) are listed in the package but their files are not included. Nothing was downloaded; upload them again in the Course Builder.`);
  if (removedMedia && !warnings.some((w) => w.code === 'MEDIA_REFERENCE_REMOVED' || w.code === 'IMAGE_NOT_IMPORTED')) warn('MEDIA_REFERENCE_REMOVED', 'content', `${removedMedia} reference(s) to media files were removed.`);
  if (removedForeign) warn('FOREIGN_ID_REMOVED', 'content', `${removedForeign} database identifier(s) found in the content were removed: a package never carries them.`);
  for (const u of list(pkg.unresolvedReferences).filter(isObj)) if (u.required !== true) warn('UNRESOLVED_REFERENCE', str(u.path), str(u.reason));
  if (levelCode) { /* the level code is looked up in the database by the service, which adds a warning when it is unknown */ }
  if (!description) warn('NO_DESCRIPTION', 'course.description', 'The course has no description.');
  if (problems.length) return fail();

  const flat = modules.flatMap((m) => m.assignments);
  const summary: ImportSummary = {
    title, description, level: levelCode, tags, modules: modules.length, sections: modules.reduce((t, m) => t + m.sections.length, 0),
    activities: modules.reduce((t, m) => t + m.sections.reduce((u, s) => u + s.activities.length, 0), 0), assignments: flat.length, quizzes: flat.filter((a) => a.kind === 'quiz').length,
    questions: questions.length, questionVersions: questions.reduce((t, q) => t + q.versions.length, 0), blocklyPracticals: flat.filter((a) => a.language === 'blockly').length, pythonPracticals: flat.filter((a) => a.language === 'python').length,
    rubricCriteria: flat.reduce((t, a) => t + a.rubric.length, 0), resources: mediaCount, unresolvedReferences: list(pkg.unresolvedReferences).length, warnings: warnings.length, skippedAssignments: skippedAssignments.size,
  };
  modules.sort((a, b) => a.ordinal - b.ordinal);
  return { ok: true, problems: [], warnings, summary, plan: { sha256: str(pkg.contentSha256), course: { title, description, tags, levelCode }, modules, questions, challenges } };
}
