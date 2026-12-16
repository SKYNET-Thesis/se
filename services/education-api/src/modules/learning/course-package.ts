import { createHash } from 'node:crypto';
import { withoutOperationalKeys } from './course-challenge';

/**
 * Course Export package ("vista-course-package"), format 1.0. Pure functions: rows in, a self-contained JSON document out.
 *
 * What it is: the TRAINING CONTENT of one course (modules, sections, activities, objectives, quizzes with their questions and answer keys, rubrics, Blockly and
 * Python practical templates). What it is not: a database dump. Student work, grades, enrolments, accounts, classrooms, offerings, robots, devices, secrets and
 * every database identifier stay out. Rows are identified by LOCAL KEYS ("m1", "m1-s2-a3", "q4-v1") that exist only inside the package, so a later import can
 * rebuild the course without depending on (or colliding with) any original id. The document layout is described in docs/operations/COURSE_PACKAGE_FORMAT.md.
 */
export const COURSE_PACKAGE_FORMAT = 'vista-course-package';
export const COURSE_PACKAGE_FORMAT_VERSION = '1.0';
export const COURSE_PACKAGE_SCHEMA_VERSION = 1;

/** The only practical fields that live in `practical`; everything else of `constraints` stays in `settings`. Recompose with `{ ...settings, ...practical }`. */
export const PRACTICAL_FIELDS = ['language', 'starterCode', 'starterWorkspace', 'simulationCriteria', 'hints', 'hintsEnabled'] as const;

export const EXCLUDED_DATA = [
  'student submissions and attempts', 'grades and feedback', 'enrolments, classrooms and offerings', 'user accounts, memberships and credentials',
  'access tokens, API keys and school secrets', 'robot resources, serial numbers, Edge devices and Station Binding', 'physical execution history and lab sessions',
  'authorization records and database identifiers', 'media files (metadata only)',
] as const;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Row = Record<string, unknown>;

export interface ExportRows {
  course: { title: string; description: string | null; tags: string[]; level: { code: string; title: string } | null; prerequisiteCourseCount: number };
  lessons: Array<{ id: string; title: string; content: unknown; ordinal: number }>;
  prerequisites: Array<{ lesson_id: string; prerequisite_lesson_id: string; required: boolean; minimum_score: number | null }>;
  objectives: Array<{ id: string; lesson_id: string; code: string; description: string; ordinal: number }>;
  competencies: Array<{ objective_id: string; code: string; weight: number }>;
  sections: Array<{ id: string; lesson_id: string; title: string; ordinal: number; status: string }>;
  activities: Array<{ id: string; section_id: string; title: string; type: string; ordinal: number; required: boolean; content_ref: unknown; content: unknown; status: string }>;
  activityObjectives: Array<{ activity_id: string; objective_id: string }>;
  assignments: Array<{ id: string; lesson_id: string; title: string; instructions: string | null; allowed_blocks: unknown; constraints: unknown; difficulty: string | null; assignment_type: string | null;
    pass_score: number | null; grading_method: string | null; learning_objectives: unknown; challenge_id: string | null; challenge_title: string | null }>;
  rubric: Array<{ assignment_id: string; title: string; description: string | null; max_points: number; ordinal: number; descriptors: unknown }>;
  questions: Array<{ id: string; code: string; lesson_id: string; domain: string | null }>;
  versions: Array<{ id: string; question_id: string; version_number: number; type: string; difficulty: string; cognitive_level: string; stem: string; options: unknown; answer_key: unknown;
    explanation: string | null; source_reference: string | null; status: string }>;
  versionObjectives: Array<{ question_version_id: string; objective_id: string }>;
  quizQuestions: Array<{ assignment_id: string; question_id: string; question_version_id: string; ordinal: number; points: number }>;
  media: Array<{ id: string; original_filename: string; mime_type: string; size_bytes: number }>;
  /** Robot challenges the course's assignments use, with their rules and scene. Absent when no assignment uses one. */
  challenges?: Array<{ id: string; title: string; description: string | null; status: string; permitted_modes: string[]; tabletop_config: unknown; success_criteria: unknown }>;
  challengeConditions?: Array<{ challenge_id: string; condition_type: string; rule_key: string; rule_config: unknown; description: string | null; ordinal: number }>;
  challengeObjects?: Array<{ challenge_id: string; object_key: string; object_type: string; label: string | null; properties: unknown; initial_pose: unknown; target_pose: unknown; metadata: unknown }>;
}

export interface UnresolvedReference { path: string; reason: string; required: boolean }

export interface CoursePackage {
  format: typeof COURSE_PACKAGE_FORMAT;
  formatVersion: string;
  schemaVersion: number;
  exportedAt: string;
  contentSha256: string;
  containsAnswerKeys: true;
  course: { title: string; description: string | null; tags: string[]; level: { code: string; title: string } | null };
  modules: Json[];
  questionBank: Json[];
  challenges?: Json[];
  resources: { mediaAssets: Json[]; policy: 'metadata-only'; note: string };
  unresolvedReferences: UnresolvedReference[];
  excludedData: readonly string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asObject = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const byOrdinal = <T extends { ordinal: number; id: string }>(rows: T[]) => [...rows].sort((a, b) => a.ordinal - b.ordinal || a.id.localeCompare(b.id));
const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/** Stable text of any JSON value: object keys sorted at every depth. The checksum is taken over it, so the same content always has the same checksum. */
export function canonicalJson(value: unknown): string {
  const walk = (v: unknown): unknown => Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Row).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, walk(x)])) : v;
  return JSON.stringify(walk(value));
}

export function contentChecksum(pkg: Omit<CoursePackage, 'exportedAt' | 'contentSha256'> | CoursePackage): string {
  const { exportedAt: _at, contentSha256: _sha, ...rest } = pkg as CoursePackage;
  void _at; void _sha;
  return createHash('sha256').update(canonicalJson(rest)).digest('hex');
}

/** Builds the package. Never throws on content: anything it cannot map is listed in `unresolvedReferences` (validateCoursePackage decides whether that blocks). */
export function buildCoursePackage(rows: ExportRows, exportedAt: Date = new Date()): CoursePackage {
  const ids = new Map<string, string>();
  const unresolved: UnresolvedReference[] = [];

  const lessons = byOrdinal(rows.lessons);
  lessons.forEach((l, i) => ids.set(l.id, `m${i + 1}`));
  const moduleKey = (lessonId: string) => ids.get(lessonId);

  const objectivesByLesson = new Map<string, ExportRows['objectives']>();
  for (const objective of byOrdinal(rows.objectives)) objectivesByLesson.set(objective.lesson_id, [...(objectivesByLesson.get(objective.lesson_id) ?? []), objective]);
  const sectionsByLesson = new Map<string, ExportRows['sections']>();
  for (const section of byOrdinal(rows.sections)) sectionsByLesson.set(section.lesson_id, [...(sectionsByLesson.get(section.lesson_id) ?? []), section]);
  const activitiesBySection = new Map<string, ExportRows['activities']>();
  for (const activity of byOrdinal(rows.activities)) activitiesBySection.set(activity.section_id, [...(activitiesBySection.get(activity.section_id) ?? []), activity]);
  const assignmentsByLesson = new Map<string, ExportRows['assignments']>();
  for (const assignment of [...rows.assignments].sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id))) assignmentsByLesson.set(assignment.lesson_id, [...(assignmentsByLesson.get(assignment.lesson_id) ?? []), assignment]);

  for (const lesson of lessons) {
    (objectivesByLesson.get(lesson.id) ?? []).forEach((o, i) => ids.set(o.id, `${ids.get(lesson.id)}-o${i + 1}`));
    (sectionsByLesson.get(lesson.id) ?? []).forEach((s, i) => {
      ids.set(s.id, `${ids.get(lesson.id)}-s${i + 1}`);
      (activitiesBySection.get(s.id) ?? []).forEach((a, j) => ids.set(a.id, `${ids.get(s.id)}-a${j + 1}`));
    });
    (assignmentsByLesson.get(lesson.id) ?? []).forEach((a, i) => ids.set(a.id, `${ids.get(lesson.id)}-as${i + 1}`));
  }
  const questions = [...rows.questions].sort((a, b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id));
  questions.forEach((q, i) => ids.set(q.id, `q${i + 1}`));
  for (const q of questions) {
    [...rows.versions.filter((v) => v.question_id === q.id)].sort((a, b) => a.version_number - b.version_number).forEach((v) => ids.set(v.id, `${ids.get(q.id)}-v${v.version_number}`));
  }
  const media = [...rows.media].sort((a, b) => a.original_filename.localeCompare(b.original_filename) || a.id.localeCompare(b.id));
  media.forEach((m, i) => ids.set(m.id, `r${i + 1}`));

  /** Replaces every UUID-shaped string that names a row of this course by its local key; any other UUID-shaped string is a reference the package cannot carry. */
  const remap = (value: unknown, path: string, required: boolean): Json => {
    if (typeof value === 'string') {
      if (!UUID.test(value)) return value;
      const key = ids.get(value);
      if (key) return key;
      unresolved.push({ path, reason: 'It refers to something outside this course, which a package does not carry.', required });
      return `unresolved:${unresolved.length}`;
    }
    if (Array.isArray(value)) return value.map((item, i) => remap(item, `${path}[${i}]`, required));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Row).map(([k, v]) => [k, remap(v, `${path}.${k}`, required)]));
    return (value ?? null) as Json;
  };

  const challengeRows = [...(rows.challenges ?? [])].sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  challengeRows.forEach((c, i) => ids.set(c.id, `c${i + 1}`));

  const rubricOf = (assignmentId: string) => [...rows.rubric.filter((r) => r.assignment_id === assignmentId)].sort((a, b) => a.ordinal - b.ordinal)
    .map((r) => ({ title: r.title, description: r.description, maxPoints: Number(r.max_points), ordinal: r.ordinal, descriptors: remap(r.descriptors ?? null, 'rubric.descriptors', false) }));
  const competenciesOf = (objectiveId: string) => rows.competencies.filter((c) => c.objective_id === objectiveId).sort((a, b) => a.code.localeCompare(b.code)).map((c) => ({ code: c.code, weight: Number(c.weight) }));

  const modules: Json[] = lessons.map((lesson) => {
    const mKey = ids.get(lesson.id)!;
    const objectives = (objectivesByLesson.get(lesson.id) ?? []).map((o) => ({ key: ids.get(o.id)!, code: o.code, description: o.description, ordinal: o.ordinal, competencies: competenciesOf(o.id) }));
    const sections = (sectionsByLesson.get(lesson.id) ?? []).map((section) => ({
      key: ids.get(section.id)!, title: section.title, ordinal: section.ordinal, status: section.status,
      activities: (activitiesBySection.get(section.id) ?? []).map((activity) => {
        const aKey = ids.get(activity.id)!;
        return {
          key: aKey, title: activity.title, type: activity.type, ordinal: activity.ordinal, required: activity.required, status: activity.status,
          contentRef: remap(activity.content_ref ?? {}, `${aKey}.contentRef`, true), content: remap(activity.content ?? {}, `${aKey}.content`, false),
          objectiveKeys: rows.activityObjectives.filter((x) => x.activity_id === activity.id).map((x) => ids.get(x.objective_id)).filter((k): k is string => Boolean(k)).sort(),
        };
      }),
    }));
    const assignments = (assignmentsByLesson.get(lesson.id) ?? []).map((a) => {
      const aKey = ids.get(a.id)!;
      const constraints = { ...asObject(a.constraints) };
      delete constraints.templateId; // an id of a row, never part of the content
      const kind = constraints.kind === 'knowledge_check' ? 'quiz' : constraints.language === 'python' || constraints.language === 'blockly' ? 'practical' : a.challenge_id ? 'challenge' : 'other';
      const practical: Record<string, unknown> = {}; const settings: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(constraints)) (kind === 'practical' && (PRACTICAL_FIELDS as readonly string[]).includes(k) ? practical : settings)[k] = v;
      const challengeKey = a.challenge_id ? ids.get(a.challenge_id) : undefined;
      if (a.challenge_id && !challengeKey) unresolved.push({ path: `${aKey}.challenge`, reason: `The assignment uses the robot challenge "${a.challenge_title ?? 'unnamed'}", which belongs to the challenge library and is not part of a course package.`, required: false });
      return {
        key: aKey, kind, title: a.title, instructions: a.instructions ?? '', objectives: stringList(a.learning_objectives), difficulty: a.difficulty, assignmentType: a.assignment_type,
        passScore: a.pass_score === null ? null : Number(a.pass_score), gradingMethod: a.grading_method, allowedBlocks: remap(a.allowed_blocks ?? [], `${aKey}.allowedBlocks`, false),
        challengeTitle: a.challenge_title, ...(challengeKey ? { challengeKey } : {}),
        settings: remap(settings, `${aKey}.settings`, false), ...(kind === 'practical' ? { practical: remap(practical, `${aKey}.practical`, false) } : {}),
        rubric: rubricOf(a.id),
        ...(kind === 'quiz' ? { quiz: [...rows.quizQuestions.filter((x) => x.assignment_id === a.id)].sort((x, y) => x.ordinal - y.ordinal).map((x) => ({ questionKey: ids.get(x.question_id) ?? null, versionKey: ids.get(x.question_version_id) ?? null, ordinal: x.ordinal, points: Number(x.points) })) } : {}),
      };
    });
    return {
      key: mKey, title: lesson.title, ordinal: lesson.ordinal, content: remap(lesson.content ?? {}, `${mKey}.content`, false), objectives, sections, assignments,
      prerequisites: rows.prerequisites.filter((p) => p.lesson_id === lesson.id).map((p) => ({ moduleKey: moduleKey(p.prerequisite_lesson_id) ?? null, required: p.required, minimumScore: p.minimum_score === null ? null : Number(p.minimum_score) })).filter((p) => p.moduleKey !== null),
    };
  });

  const questionBank: Json[] = questions.map((q) => ({
    key: ids.get(q.id)!, code: q.code, domain: q.domain, moduleKey: moduleKey(q.lesson_id) ?? null,
    versions: [...rows.versions.filter((v) => v.question_id === q.id)].sort((a, b) => a.version_number - b.version_number).map((v) => ({
      key: ids.get(v.id)!, versionNumber: v.version_number, status: v.status, type: v.type, difficulty: v.difficulty, cognitiveLevel: v.cognitive_level, stem: v.stem,
      options: remap(v.options ?? null, `${ids.get(v.id)}.options`, false), answerKey: remap(v.answer_key ?? null, `${ids.get(v.id)}.answerKey`, false), explanation: v.explanation, sourceReference: v.source_reference,
      objectiveKeys: rows.versionObjectives.filter((x) => x.question_version_id === v.id).map((x) => ids.get(x.objective_id)).filter((k): k is string => Boolean(k)).sort(),
    })),
  }));

  const teaching = (value: unknown, path: string) => remap(withoutOperationalKeys(value ?? {}), path, false);
  const challenges: Json[] = challengeRows.map((c) => ({
    key: ids.get(c.id)!, title: c.title, description: c.description, status: c.status, permittedModes: [...c.permitted_modes].sort(),
    tabletopConfig: teaching(c.tabletop_config, `${ids.get(c.id)}.tabletopConfig`), successCriteria: teaching(c.success_criteria, `${ids.get(c.id)}.successCriteria`),
    conditions: (rows.challengeConditions ?? []).filter((x) => x.challenge_id === c.id).sort((a, b) => a.ordinal - b.ordinal)
      .map((x) => ({ type: x.condition_type, ruleKey: x.rule_key, ruleConfig: teaching(x.rule_config, `${ids.get(c.id)}.rule`), description: x.description, ordinal: x.ordinal })),
    objects: (rows.challengeObjects ?? []).filter((x) => x.challenge_id === c.id).sort((a, b) => a.object_key.localeCompare(b.object_key))
      .map((x) => ({ objectKey: x.object_key, objectType: x.object_type, label: x.label, properties: teaching(x.properties, `${ids.get(c.id)}.object`), initialPose: teaching(x.initial_pose, `${ids.get(c.id)}.object`), targetPose: x.target_pose === null ? null : teaching(x.target_pose, `${ids.get(c.id)}.object`), metadata: teaching(x.metadata, `${ids.get(c.id)}.object`) })),
  }));

  if (rows.course.prerequisiteCourseCount > 0) unresolved.push({ path: 'course.prerequisites', reason: `${rows.course.prerequisiteCourseCount} prerequisite course(s) are other courses and are not part of the package.`, required: false });

  const base = {
    format: COURSE_PACKAGE_FORMAT, formatVersion: COURSE_PACKAGE_FORMAT_VERSION, schemaVersion: COURSE_PACKAGE_SCHEMA_VERSION, containsAnswerKeys: true as const,
    course: { title: rows.course.title, description: rows.course.description, tags: [...rows.course.tags].sort(), level: rows.course.level },
    modules, questionBank, ...(challenges.length ? { challenges } : {}),
    resources: { mediaAssets: media.map((m) => ({ key: ids.get(m.id)!, filename: m.original_filename, mimeType: m.mime_type, sizeBytes: Number(m.size_bytes), included: false })), policy: 'metadata-only' as const,
      note: 'Media files are not packaged. A module or activity that points to one carries its local key (rN); the importer must bring the file separately or leave the reference empty.' },
    unresolvedReferences: unresolved, excludedData: EXCLUDED_DATA,
  };
  const withoutHash = base as Omit<CoursePackage, 'exportedAt' | 'contentSha256'>;
  return { ...withoutHash, exportedAt: exportedAt.toISOString(), contentSha256: contentChecksum(withoutHash) };
}

/** Keys that must never appear anywhere in a package, whatever the content: credentials, personal and operational identifiers. */
const SENSITIVE_KEY = /^(password|passwd|secret|client_?secret|api_?key|access_?token|refresh_?token|id_?token|authorization|private_?key|service_?role|serial|serial_?no|follower_?serial|device_?id|robot_?id|station_?binding|user_?id|learner_?user_?id|created_?by|authored_?by|reviewed_?by|published_?by|organization_?id|email)$/i;
const SECRET_VALUE = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*|\bAKIA[0-9A-Z]{16}\b|\bsk-[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;

/** Paths of sensitive keys or secret-looking values found anywhere in `value` (never the values themselves). */
export function findSensitiveData(value: unknown, path = '$'): string[] {
  const found: string[] = [];
  const walk = (v: unknown, p: string) => {
    if (typeof v === 'string') { if (SECRET_VALUE.test(v)) found.push(`${p} (secret-looking value)`); return; }
    if (Array.isArray(v)) { v.forEach((item, i) => walk(item, `${p}[${i}]`)); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v as Row)) { if (SENSITIVE_KEY.test(k)) found.push(`${p}.${k}`); walk(x, `${p}.${k}`); }
  };
  walk(value, path);
  return found;
}

/** Structural validation of a package (the same check a W8 importer runs first). Returns every problem found; an empty list means the package is sound. */
export function validateCoursePackage(pkg: unknown): string[] {
  const problems: string[] = [];
  const p = asObject(pkg);
  if (p.format !== COURSE_PACKAGE_FORMAT) return [`format must be "${COURSE_PACKAGE_FORMAT}"`];
  const major = typeof p.formatVersion === 'string' ? Number(p.formatVersion.split('.')[0]) : NaN;
  if (major !== Number(COURSE_PACKAGE_FORMAT_VERSION.split('.')[0])) return [`unsupported formatVersion ${String(p.formatVersion)}: this reader understands ${COURSE_PACKAGE_FORMAT_VERSION.split('.')[0]}.x`];
  if (p.schemaVersion !== COURSE_PACKAGE_SCHEMA_VERSION) problems.push(`schemaVersion must be ${COURSE_PACKAGE_SCHEMA_VERSION}`);
  const course = asObject(p.course);
  if (typeof course.title !== 'string' || !course.title.trim()) problems.push('course.title is required');
  if (!Array.isArray(p.modules)) { problems.push('modules must be a list'); return problems; }
  if (!Array.isArray(p.questionBank)) problems.push('questionBank must be a list');

  const keys = new Set<string>(); const dupe = (key: unknown, where: string) => { if (typeof key !== 'string' || !key) problems.push(`${where}: key is required`); else if (keys.has(key)) problems.push(`${where}: duplicate key ${key}`); else keys.add(key); };
  const moduleKeys = new Set<string>(); const objectiveKeys = new Set<string>(); const versionKeys = new Set<string>(); const questionKeys = new Set<string>();
  for (const [qi, qv] of ((p.questionBank as unknown[]) ?? []).entries()) {
    const q = asObject(qv); dupe(q.key, `questionBank[${qi}]`); if (typeof q.key === 'string') questionKeys.add(q.key);
    if (!Array.isArray(q.versions) || !q.versions.length) problems.push(`questionBank[${qi}]: at least one version is required`);
    for (const [vi, vv] of ((q.versions as unknown[]) ?? []).entries()) { const v = asObject(vv); dupe(v.key, `questionBank[${qi}].versions[${vi}]`); if (typeof v.key === 'string') versionKeys.add(v.key); if (typeof v.stem !== 'string' || !v.stem) problems.push(`${String(v.key)}: stem is required`); if (v.answerKey === undefined) problems.push(`${String(v.key)}: answerKey is required`); }
  }
  for (const [mi, mv] of (p.modules as unknown[]).entries()) {
    const m = asObject(mv); dupe(m.key, `modules[${mi}]`); if (typeof m.key === 'string') moduleKeys.add(m.key);
    if (typeof m.title !== 'string' || !m.title) problems.push(`modules[${mi}]: title is required`);
    for (const o of (m.objectives as unknown[]) ?? []) { const ob = asObject(o); dupe(ob.key, `${String(m.key)} objective`); if (typeof ob.key === 'string') objectiveKeys.add(ob.key); }
    for (const s of (m.sections as unknown[]) ?? []) { const sec = asObject(s); dupe(sec.key, `${String(m.key)} section`); for (const a of (sec.activities as unknown[]) ?? []) { dupe(asObject(a).key, `${String(sec.key)} activity`); } }
    for (const a of (m.assignments as unknown[]) ?? []) dupe(asObject(a).key, `${String(m.key)} assignment`);
  }
  const challengeKeys = new Set<string>();
  for (const [ci, cv] of (Array.isArray(p.challenges) ? p.challenges : []).entries()) { const c = asObject(cv); dupe(c.key, `challenges[${ci}]`); if (typeof c.key === 'string') challengeKeys.add(c.key); }
  for (const mv of p.modules as unknown[]) {
    const m = asObject(mv);
    for (const a of (m.assignments as unknown[]) ?? []) { const as = asObject(a); if (as.challengeKey !== undefined && !challengeKeys.has(String(as.challengeKey))) problems.push(`${String(as.key)}: its robot challenge is not in the package`); }
    for (const pre of (m.prerequisites as unknown[]) ?? []) if (!moduleKeys.has(String(asObject(pre).moduleKey))) problems.push(`${String(m.key)}: prerequisite points to an unknown module`);
    for (const s of (m.sections as unknown[]) ?? []) for (const a of (asObject(s).activities as unknown[]) ?? []) for (const k of (asObject(a).objectiveKeys as unknown[]) ?? []) if (!objectiveKeys.has(String(k))) problems.push(`${String(asObject(a).key)}: unknown objective ${String(k)}`);
    for (const a of (m.assignments as unknown[]) ?? []) {
      const as = asObject(a);
      if (!['practical', 'quiz', 'challenge', 'other'].includes(String(as.kind))) problems.push(`${String(as.key)}: unknown kind`);
      if (as.kind === 'practical') { const pr = asObject(as.practical); if (pr.language !== 'python' && pr.language !== 'blockly') problems.push(`${String(as.key)}: a practical needs language python or blockly`); }
      if (as.kind === 'quiz') for (const q of (as.quiz as unknown[]) ?? []) { const x = asObject(q); if (!questionKeys.has(String(x.questionKey)) || !versionKeys.has(String(x.versionKey))) problems.push(`${String(as.key)}: quiz question is not in the question bank`); }
    }
  }
  for (const u of (p.unresolvedReferences as unknown[]) ?? []) { const r = asObject(u); if (r.required === true) problems.push(`required reference cannot be packaged: ${String(r.path)}`); }
  for (const hit of findSensitiveData(p)) problems.push(`sensitive data: ${hit}`);
  const sha = contentChecksum(p as unknown as CoursePackage);
  if (p.contentSha256 !== sha) problems.push('contentSha256 does not match the content');
  return problems;
}
