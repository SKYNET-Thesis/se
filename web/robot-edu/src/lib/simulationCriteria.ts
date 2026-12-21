import { BLOCKLY_JOINT_LIMITS, BLOCKLY_MAX_TOTAL_S } from './blocklyToPython';

/**
 * The form behind `constraints.simulationCriteria` (version 1). The server (python-evaluation.ts) is the authority and refuses anything it cannot evaluate;
 * this mirrors its rules so the Instructor is told which field is wrong before saving.
 */
export const CRITERIA_VERSION = 1;
export const CRITERIA_JOINTS = Object.keys(BLOCKLY_JOINT_LIMITS);
export const CRITERIA_OPS = ['home', 'move_joint', 'gripper', 'wait'] as const;
export type CriteriaOp = typeof CRITERIA_OPS[number];
export const OP_LABEL: Record<CriteriaOp, string> = { home: 'Home', move_joint: 'Move joint', gripper: 'Gripper', wait: 'Wait' };
export const JOINT_LABEL = (joint: string) => joint.replace(/_/g, ' ');
/** minCounts: a whole number of uses, at most the plan's step limit (python-plan.ts MAX_STEPS). */
export const MAX_MIN_COUNT = 200;
/** sequence: at most this many steps (python-evaluation.ts MAX_SEQUENCE_STEPS). */
export const MAX_SEQUENCE_STEPS = 50;
/**
 * The steps a `sequence` can require, in the server's token form. gripper:open / gripper:close follow the gripperFinal rule (50% and above is open);
 * robot.open_gripper() and the Open gripper block are 100%, close is 0%.
 */
export const SEQUENCE_STEPS: Array<{ token: string; label: string }> = [
  { token: 'home', label: 'Home' },
  { token: 'move_joint', label: 'Move any joint' },
  ...CRITERIA_JOINTS.map((joint) => ({ token: `move_joint:${joint}`, label: `Move ${JOINT_LABEL(joint)}` })),
  { token: 'gripper:open', label: 'Open gripper' },
  { token: 'gripper:close', label: 'Close gripper' },
  { token: 'gripper', label: 'Open or close gripper' },
  { token: 'wait', label: 'Wait' },
];
const STEP_LABEL = new Map(SEQUENCE_STEPS.map((s) => [s.token, s.label]));
export const stepLabel = (token: string) => STEP_LABEL.get(token) ?? token;

export interface PoseRow { enabled: boolean; target: string; tolerance: string }
export interface CriteriaForm {
  pose: Record<string, PoseRow>;
  /** Angles the program must move a joint to at some step, wherever it ends. */
  reached: Record<string, PoseRow>; gripper: '' | 'open' | 'closed'; endsAtHome: 'any' | 'yes' | 'no'; requiredOps: CriteriaOp[]; maxDurationS: string;
  /** Per operation, the least number of uses; '' = no minimum. */
  minCounts: Record<CriteriaOp, string>;
  /** Steps that must happen in this order (tokens of SEQUENCE_STEPS); other commands may come in between. */
  sequence: string[];
}
export type CriteriaErrors = Record<string, string>;

const emptyPoseRows = (): Record<string, PoseRow> => Object.fromEntries(CRITERIA_JOINTS.map((joint) => [joint, { enabled: false, target: '', tolerance: '5' }]));
export const emptyCriteriaForm = (): CriteriaForm => ({
  pose: emptyPoseRows(), reached: emptyPoseRows(), gripper: '', endsAtHome: 'any', requiredOps: [], maxDurationS: '',
  minCounts: { home: '', move_joint: '', gripper: '', wait: '' }, sequence: [],
});

const num = (text: string): number | null => (text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : null);

/** The criteria object to save (null = "no criteria": runs are simply NOT_EVALUATED) and a message per wrong field. */
export function buildCriteria(form: CriteriaForm): { criteria: Record<string, unknown> | null; errors: CriteriaErrors } {
  const errors: CriteriaErrors = {}; const out: Record<string, unknown> = { version: CRITERIA_VERSION };
  for (const [key, field, rows] of [['reached', 'reachedPose', form.reached], ['pose', 'finalPose', form.pose]] as const) {
    const pose: Record<string, { target: number; tolerance: number }> = {};
    for (const joint of CRITERIA_JOINTS) {
      const row = rows[joint]; if (!row?.enabled) continue;
      const [lo, hi] = BLOCKLY_JOINT_LIMITS[joint]; const target = num(row.target); const tolerance = num(row.tolerance);
      if (target === null || target < lo || target > hi) errors[`${key}.${joint}.target`] = `Target must be between ${lo} and ${hi} degrees.`;
      if (tolerance === null || tolerance <= 0 || tolerance > 90) errors[`${key}.${joint}.tolerance`] = 'Tolerance must be above 0 and at most 90 degrees.';
      if (target !== null && tolerance !== null && !errors[`${key}.${joint}.target`] && !errors[`${key}.${joint}.tolerance`]) pose[joint] = { target, tolerance };
    }
    if (Object.keys(pose).length) out[field] = pose;
  }
  if (form.gripper) out.gripperFinal = form.gripper;
  if (form.endsAtHome !== 'any') out.endsAtHome = form.endsAtHome === 'yes';
  if (form.requiredOps.length) out.requiredOps = CRITERIA_OPS.filter((op) => form.requiredOps.includes(op));
  const counts: Partial<Record<CriteriaOp, number>> = {};
  for (const op of CRITERIA_OPS) {
    const text = form.minCounts[op].trim(); if (text === '') continue;
    const count = num(text);
    if (count === null || !Number.isInteger(count) || count < 1 || count > MAX_MIN_COUNT) errors[`minCounts.${op}`] = `Enter a whole number from 1 to ${MAX_MIN_COUNT}, or leave it empty.`;
    else counts[op] = count;
  }
  if (Object.keys(counts).length) out.minCounts = counts;
  if (form.sequence.length > MAX_SEQUENCE_STEPS) errors.sequence = `The order can have at most ${MAX_SEQUENCE_STEPS} steps.`;
  else if (form.sequence.length) out.sequence = [...form.sequence];
  if (form.maxDurationS.trim() !== '') {
    const seconds = num(form.maxDurationS);
    if (seconds === null || seconds <= 0 || seconds > BLOCKLY_MAX_TOTAL_S) errors.maxDurationS = `Maximum duration must be above 0 and at most ${BLOCKLY_MAX_TOTAL_S} seconds.`;
    else out.maxDurationS = seconds;
  }
  return { criteria: Object.keys(out).length > 1 && !Object.keys(errors).length ? out : null, errors };
}

/** Reads saved criteria back into the form. Anything it does not recognise is dropped (the server never stores such criteria). */
export function formFromCriteria(raw: unknown): CriteriaForm {
  const form = emptyCriteriaForm();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return form;
  const c = raw as { finalPose?: Record<string, { target?: number; tolerance?: number }>; reachedPose?: Record<string, { target?: number; tolerance?: number }>; gripperFinal?: string; endsAtHome?: boolean; requiredOps?: string[]; maxDurationS?: number; minCounts?: Record<string, unknown>; sequence?: unknown };
  for (const [joint, spec] of Object.entries(c.reachedPose ?? {})) if (form.reached[joint]) form.reached[joint] = { enabled: true, target: String(spec?.target ?? ''), tolerance: String(spec?.tolerance ?? '5') };
  for (const [joint, spec] of Object.entries(c.finalPose ?? {})) if (form.pose[joint]) form.pose[joint] = { enabled: true, target: String(spec?.target ?? ''), tolerance: String(spec?.tolerance ?? '5') };
  if (c.gripperFinal === 'open' || c.gripperFinal === 'closed') form.gripper = c.gripperFinal;
  if (typeof c.endsAtHome === 'boolean') form.endsAtHome = c.endsAtHome ? 'yes' : 'no';
  if (Array.isArray(c.requiredOps)) form.requiredOps = CRITERIA_OPS.filter((op) => c.requiredOps!.includes(op));
  if (typeof c.maxDurationS === 'number') form.maxDurationS = String(c.maxDurationS);
  if (c.minCounts && typeof c.minCounts === 'object') for (const op of CRITERIA_OPS) if (typeof c.minCounts[op] === 'number') form.minCounts[op] = String(c.minCounts[op]);
  if (Array.isArray(c.sequence)) form.sequence = c.sequence.filter((token): token is string => typeof token === 'string' && STEP_LABEL.has(token));
  return form;
}

/** One-line plain-language summary shown beside the form and on review. */
export function describeCriteria(criteria: Record<string, unknown> | null): string[] {
  if (!criteria) return [];
  const lines: string[] = []; const c = criteria as ReturnType<typeof Object>;
  const pose = (c.finalPose ?? {}) as Record<string, { target: number; tolerance: number }>;
  for (const [joint, spec] of Object.entries((c.reachedPose ?? {}) as typeof pose)) lines.push(`${JOINT_LABEL(joint)} is moved to ${spec.target}° ± ${spec.tolerance}° during the run`);
  for (const [joint, spec] of Object.entries(pose)) lines.push(`${JOINT_LABEL(joint)} ends at ${spec.target}° ± ${spec.tolerance}°`);
  if (c.gripperFinal) lines.push(`Gripper ends ${c.gripperFinal}`);
  if (typeof c.endsAtHome === 'boolean') lines.push(c.endsAtHome ? 'Returns to Home' : 'Does not end at Home');
  if (Array.isArray(c.requiredOps) && c.requiredOps.length) lines.push(`Uses: ${(c.requiredOps as CriteriaOp[]).map((op) => OP_LABEL[op]).join(', ')}`);
  const counts = c.minCounts && typeof c.minCounts === 'object' ? Object.entries(c.minCounts as Record<string, number>).filter(([op]) => op in OP_LABEL) : [];
  if (counts.length) lines.push(`Uses ${counts.map(([op, n]) => `${OP_LABEL[op as CriteriaOp]} at least ${n} time${n === 1 ? '' : 's'}`).join(', ')}`);
  if (Array.isArray(c.sequence) && c.sequence.length) lines.push(`Does these steps in order (other commands may come in between): ${(c.sequence as string[]).map(stepLabel).join(' → ')}`);
  if (typeof c.maxDurationS === 'number') lines.push(`Finishes within ${c.maxDurationS} s`);
  return lines;
}
