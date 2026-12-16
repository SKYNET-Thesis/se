import { SymbolicRuleCompilerService } from './symbolic-rules/symbolic-rule-compiler.service';

/**
 * A robot challenge as it travels inside a course file: the task, its scene and its success rules. Teaching data only. Who may run a robot, station binding,
 * Edge identity and approvals live elsewhere and are never read here; a key that names one of them is dropped from the free-form configuration.
 */
export interface PlanCondition { type: string; ruleKey: string; ruleConfig: Record<string, unknown>; description: string | null; ordinal: number }
export interface PlanObject { objectKey: string; objectType: string; label: string | null; properties: Record<string, unknown>; initialPose: Record<string, unknown>; targetPose: Record<string, unknown> | null; metadata: Record<string, unknown> }
export interface PlanChallenge { key: string; title: string; description: string | null; status: 'draft' | 'published'; permittedModes: string[]; tabletopConfig: Record<string, unknown>; successCriteria: Record<string, unknown>; conditions: PlanCondition[]; objects: PlanObject[] }

export const CHALLENGE_LIMITS = { challenges: 100, conditions: 20, objects: 50 } as const;
const CONDITION_TYPES = new Set(['success', 'failure', 'constraint', 'safety']);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const obj = (v: unknown): Record<string, unknown> => (isObj(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

const OPERATIONAL_KEY = /^(.*(serial|binding|approval|credential|secret|token|password).*|(robot|device|edge|station|user|organization)_?id|email)$/i;
export function withoutOperationalKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutOperationalKeys);
  if (isObj(value)) return Object.fromEntries(Object.entries(value).filter(([k]) => !OPERATIONAL_KEY.test(k)).map(([k, v]) => [k, withoutOperationalKeys(v)]));
  return value;
}

/** Reads one `challenges[]` entry. Problems stop the import; `clean` removes what a package must never carry (database ids, media files). */
export function planChallenge(raw: unknown, clean: (value: unknown) => unknown, problems: string[]): PlanChallenge | null {
  const c = obj(raw); const key = text(c.key); const title = text(c.title).trim();
  if (!key || !title || title.length > 200) { problems.push('A robot challenge needs a key and a title of at most 200 characters.'); return null; }
  const config = (v: unknown) => obj(clean(withoutOperationalKeys(obj(v))));
  const conditionRaws = list(c.conditions).filter(isObj); const objectRaws = list(c.objects).filter(isObj);
  if (conditionRaws.length > CHALLENGE_LIMITS.conditions || objectRaws.length > CHALLENGE_LIMITS.objects) problems.push(`${key}: the challenge has too many rules or objects.`);
  const ordinals = new Set<number>();
  const conditions = conditionRaws.map((r) => {
    const ordinal = Number(r.ordinal); const type = text(r.type); const ruleKey = text(r.ruleKey);
    if (!CONDITION_TYPES.has(type) || !ruleKey || !Number.isInteger(ordinal) || ordinals.has(ordinal)) problems.push(`${key}: a challenge rule is invalid.`);
    ordinals.add(ordinal);
    return { type, ruleKey, ruleConfig: config(r.ruleConfig), description: text(r.description) || null, ordinal };
  });
  const objects = objectRaws.map((o) => {
    if (!text(o.objectKey) || !text(o.objectType)) problems.push(`${key}: a challenge object is invalid.`);
    return { objectKey: text(o.objectKey), objectType: text(o.objectType), label: text(o.label) || null, properties: config(o.properties), initialPose: config(o.initialPose), targetPose: isObj(o.targetPose) ? config(o.targetPose) : null, metadata: config(o.metadata) };
  });
  return { key, title, description: text(c.description) || null, status: c.status === 'published' ? 'published' : 'draft', permittedModes: list(c.permittedModes).map(String).filter((m) => m === 'blockly' || m === 'python'), tabletopConfig: config(c.tabletopConfig), successCriteria: config(c.successCriteria), conditions, objects };
}

/** Whether the success rules still compile: only then may the copy be published. */
export function challengeRulesCompile(c: PlanChallenge): boolean {
  const success = c.conditions.filter((x) => x.type === 'success');
  if (!success.length) return false;
  try { new SymbolicRuleCompilerService().compile(success.map((x) => ({ id: `r${x.ordinal}`, ordinal: x.ordinal, rule_key: x.ruleKey, rule_config: x.ruleConfig }))); return true; } catch { return false; }
}
