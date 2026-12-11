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

export interface PoseRow { enabled: boolean; target: string; tolerance: string }
export interface CriteriaForm { pose: Record<string, PoseRow>; gripper: '' | 'open' | 'closed'; endsAtHome: 'any' | 'yes' | 'no'; requiredOps: CriteriaOp[]; maxDurationS: string }
export type CriteriaErrors = Record<string, string>;

export const emptyCriteriaForm = (): CriteriaForm => ({
  pose: Object.fromEntries(CRITERIA_JOINTS.map((joint) => [joint, { enabled: false, target: '', tolerance: '5' }])), gripper: '', endsAtHome: 'any', requiredOps: [], maxDurationS: '',
});

const num = (text: string): number | null => (text.trim() !== '' && Number.isFinite(Number(text)) ? Number(text) : null);

/** The criteria object to save (null = "no criteria": runs are simply NOT_EVALUATED) and a message per wrong field. */
export function buildCriteria(form: CriteriaForm): { criteria: Record<string, unknown> | null; errors: CriteriaErrors } {
  const errors: CriteriaErrors = {}; const out: Record<string, unknown> = { version: CRITERIA_VERSION };
  const pose: Record<string, { target: number; tolerance: number }> = {};
  for (const joint of CRITERIA_JOINTS) {
    const row = form.pose[joint]; if (!row?.enabled) continue;
    const [lo, hi] = BLOCKLY_JOINT_LIMITS[joint]; const target = num(row.target); const tolerance = num(row.tolerance);
    if (target === null || target < lo || target > hi) errors[`pose.${joint}.target`] = `Target must be between ${lo} and ${hi} degrees.`;
    if (tolerance === null || tolerance <= 0 || tolerance > 90) errors[`pose.${joint}.tolerance`] = 'Tolerance must be above 0 and at most 90 degrees.';
    if (target !== null && tolerance !== null && !errors[`pose.${joint}.target`] && !errors[`pose.${joint}.tolerance`]) pose[joint] = { target, tolerance };
  }
  if (Object.keys(pose).length) out.finalPose = pose;
  if (form.gripper) out.gripperFinal = form.gripper;
  if (form.endsAtHome !== 'any') out.endsAtHome = form.endsAtHome === 'yes';
  if (form.requiredOps.length) out.requiredOps = CRITERIA_OPS.filter((op) => form.requiredOps.includes(op));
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
  const c = raw as { finalPose?: Record<string, { target?: number; tolerance?: number }>; gripperFinal?: string; endsAtHome?: boolean; requiredOps?: string[]; maxDurationS?: number };
  for (const [joint, spec] of Object.entries(c.finalPose ?? {})) if (form.pose[joint]) form.pose[joint] = { enabled: true, target: String(spec?.target ?? ''), tolerance: String(spec?.tolerance ?? '5') };
  if (c.gripperFinal === 'open' || c.gripperFinal === 'closed') form.gripper = c.gripperFinal;
  if (typeof c.endsAtHome === 'boolean') form.endsAtHome = c.endsAtHome ? 'yes' : 'no';
  if (Array.isArray(c.requiredOps)) form.requiredOps = CRITERIA_OPS.filter((op) => c.requiredOps!.includes(op));
  if (typeof c.maxDurationS === 'number') form.maxDurationS = String(c.maxDurationS);
  return form;
}

/** One-line plain-language summary shown beside the form and on review. */
export function describeCriteria(criteria: Record<string, unknown> | null): string[] {
  if (!criteria) return [];
  const lines: string[] = []; const c = criteria as ReturnType<typeof Object>;
  const pose = (c.finalPose ?? {}) as Record<string, { target: number; tolerance: number }>;
  for (const [joint, spec] of Object.entries(pose)) lines.push(`${JOINT_LABEL(joint)} ends at ${spec.target}° ± ${spec.tolerance}°`);
  if (c.gripperFinal) lines.push(`Gripper ends ${c.gripperFinal}`);
  if (typeof c.endsAtHome === 'boolean') lines.push(c.endsAtHome ? 'Returns to Home' : 'Does not end at Home');
  if (Array.isArray(c.requiredOps) && c.requiredOps.length) lines.push(`Uses: ${(c.requiredOps as CriteriaOp[]).map((op) => OP_LABEL[op]).join(', ')}`);
  if (typeof c.maxDurationS === 'number') lines.push(`Finishes within ${c.maxDurationS} s`);
  return lines;
}
