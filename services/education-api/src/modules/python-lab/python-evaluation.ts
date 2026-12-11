import { JOINT_LIMITS_DEG, MAX_TOTAL_S } from "./python-plan";

/**
 * Honest evaluation of one simulated Python/Blockly run.
 *
 * A COMPLETED job only means "the plan was valid and MuJoCo ran it without collision or tracking error". It says nothing about whether the
 * student solved the task. This module decides that, from evidence only:
 *   - PASS            every criterion of the assignment holds, measured on a real MuJoCo run
 *   - FAIL            at least one criterion definitely does not hold
 *   - NOT_EVALUATED   we cannot say (job did not complete, engine is not MuJoCo, no/invalid criteria, evidence missing)
 * It never returns PASS for a mock engine, for a job that is not COMPLETED, or for a criterion it could not measure.
 * Pure and deterministic: no database, no clock, no mutation of its input.
 */
export type Verdict = "PASS" | "FAIL" | "NOT_EVALUATED";
export type CheckStatus = "pass" | "fail" | "unknown";
export interface EvaluationCheck { id: string; status: CheckStatus; expected: unknown; actual: unknown; message: string }
export interface Evaluation {
  verdict: Verdict;
  /** null for PASS. CRITERIA_NOT_MET for FAIL. Otherwise why the run could not be evaluated. */
  reason: string | null;
  engine: string | null;
  criteriaVersion: number | null;
  checks: EvaluationCheck[];
  detail?: string;
}
export interface EvaluationInput { state: string; plan: unknown; simulation: unknown; criteria: unknown }

export const CRITERIA_VERSION = 1;
/** A pose counts as "home" when every measured joint is within this many degrees of zero. */
export const HOME_TOLERANCE_DEG = 3;
/** gripperFinal: a commanded opening of at least this percent is "open". */
export const GRIPPER_OPEN_PERCENT = 50;
const OPS = ["home", "move_joint", "gripper", "wait"] as const;
type Op = (typeof OPS)[number];
const KEYS = new Set(["version", "finalPose", "gripperFinal", "endsAtHome", "requiredOps", "maxDurationS"]);
const JOINTS = Object.keys(JOINT_LIMITS_DEG);
const STATE_REASON: Record<string, string> = { FAILED: "JOB_FAILED", TIMED_OUT: "JOB_TIMED_OUT", CANCELLED: "JOB_CANCELLED" };

interface Criteria {
  finalPose?: Array<{ joint: string; target: number; tolerance: number }>;
  gripperFinal?: "open" | "closed";
  endsAtHome?: boolean;
  requiredOps?: Op[];
  maxDurationS?: number;
}
class CriteriaError extends Error {}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function parseCriteria(raw: unknown): Criteria {
  if (!isObject(raw)) throw new CriteriaError("simulationCriteria must be an object");
  const unknownKey = Object.keys(raw).find((k) => !KEYS.has(k));
  if (unknownKey) throw new CriteriaError(`unknown criteria field: ${unknownKey}`);
  if (raw.version !== CRITERIA_VERSION) throw new CriteriaError(`unsupported criteria version (expected ${CRITERIA_VERSION})`);
  const out: Criteria = {};
  if (raw.finalPose !== undefined) {
    if (!isObject(raw.finalPose) || Object.keys(raw.finalPose).length === 0) throw new CriteriaError("finalPose must be a non-empty object");
    out.finalPose = Object.entries(raw.finalPose).map(([joint, spec]) => {
      if (!JOINTS.includes(joint)) throw new CriteriaError(`finalPose: unknown joint ${joint}`);
      if (!isObject(spec) || Object.keys(spec).some((k) => k !== "target" && k !== "tolerance")) throw new CriteriaError(`finalPose.${joint} must be {target, tolerance}`);
      const [lo, hi] = JOINT_LIMITS_DEG[joint];
      if (!isNum(spec.target) || spec.target < lo || spec.target > hi) throw new CriteriaError(`finalPose.${joint}.target must be within [${lo}, ${hi}] degrees`);
      if (!isNum(spec.tolerance) || spec.tolerance <= 0 || spec.tolerance > 90) throw new CriteriaError(`finalPose.${joint}.tolerance must be in (0, 90] degrees`);
      return { joint, target: spec.target, tolerance: spec.tolerance };
    });
  }
  if (raw.gripperFinal !== undefined) {
    if (raw.gripperFinal !== "open" && raw.gripperFinal !== "closed") throw new CriteriaError("gripperFinal must be open or closed");
    out.gripperFinal = raw.gripperFinal;
  }
  if (raw.endsAtHome !== undefined) {
    if (typeof raw.endsAtHome !== "boolean") throw new CriteriaError("endsAtHome must be a boolean");
    out.endsAtHome = raw.endsAtHome;
  }
  if (raw.requiredOps !== undefined) {
    const ops = raw.requiredOps;
    if (!Array.isArray(ops) || ops.length === 0 || ops.some((o) => !OPS.includes(o as Op)) || new Set(ops).size !== ops.length) throw new CriteriaError("requiredOps must be a non-empty list of unique operations (home, move_joint, gripper, wait)");
    out.requiredOps = ops as Op[];
  }
  if (raw.maxDurationS !== undefined) {
    if (!isNum(raw.maxDurationS) || raw.maxDurationS <= 0 || raw.maxDurationS > MAX_TOTAL_S) throw new CriteriaError(`maxDurationS must be in (0, ${MAX_TOTAL_S}] seconds`);
    out.maxDurationS = raw.maxDurationS;
  }
  return out;
}

/** For authoring: null when `raw` is a usable `simulationCriteria`, otherwise the reason the evaluator would refuse it. */
export function simulationCriteriaProblem(raw: unknown): string | null {
  try { parseCriteria(raw); return null; } catch (error) { if (error instanceof CriteriaError) return error.message; throw error; }
}

const verdictOf = (v: Verdict, reason: string | null, engine: string | null, criteriaVersion: number | null, checks: EvaluationCheck[] = [], detail?: string): Evaluation =>
  ({ verdict: v, reason, engine, criteriaVersion, checks, ...(detail ? { detail } : {}) });

export function evaluatePythonRun(input: EvaluationInput): Evaluation {
  const sim = isObject(input.simulation) ? input.simulation : null;
  const engine = sim && typeof sim.engine === "string" ? sim.engine : null;
  if (input.state !== "COMPLETED") return verdictOf("NOT_EVALUATED", STATE_REASON[input.state] ?? "JOB_NOT_COMPLETED", engine, null);
  if (engine !== "mujoco") return verdictOf("NOT_EVALUATED", "ENGINE_NOT_MUJOCO", engine, null, [], "Only a MuJoCo run is evaluated; a mock or unknown engine proves nothing about the robot.");
  if (input.criteria === undefined || input.criteria === null) return verdictOf("NOT_EVALUATED", "NO_CRITERIA", engine, null);

  let criteria: Criteria;
  try { criteria = parseCriteria(input.criteria); } catch (e) {
    if (!(e instanceof CriteriaError)) throw e;
    return verdictOf("NOT_EVALUATED", "CRITERIA_INVALID", engine, null, [], e.message);
  }
  const keys = Object.keys(criteria);
  if (keys.length === 0) return verdictOf("NOT_EVALUATED", "NO_CRITERIA", engine, CRITERIA_VERSION);

  const steps = isObject(input.plan) && Array.isArray(input.plan.steps) ? (input.plan.steps as Array<Record<string, unknown>>) : null;
  const measuredPose = sim && isObject(sim.finalPose) ? sim.finalPose : null;
  const measured = (joint: string): number | null => (measuredPose && isNum(measuredPose[joint]) ? (measuredPose[joint] as number) : null);
  const checks: EvaluationCheck[] = [];
  const add = (id: string, status: CheckStatus, expected: unknown, actual: unknown, message: string) => checks.push({ id, status, expected, actual, message });

  if (criteria.requiredOps) {
    for (const op of criteria.requiredOps) {
      if (!steps) { add(`requiredOps.${op}`, "unknown", true, null, "The validated plan is missing from the report."); continue; }
      const used = steps.some((s) => s.op === op);
      add(`requiredOps.${op}`, used ? "pass" : "fail", true, used, used ? `The program uses ${op}.` : `The program never uses ${op}.`);
    }
  }
  for (const { joint, target, tolerance } of criteria.finalPose ?? []) {
    const actual = measured(joint);
    if (actual === null) { add(`finalPose.${joint}`, "unknown", { target, tolerance }, null, `MuJoCo did not report the final ${joint}.`); continue; }
    const ok = Math.abs(actual - target) <= tolerance;
    add(`finalPose.${joint}`, ok ? "pass" : "fail", { target, tolerance }, actual, ok ? `${joint} ended at ${actual}° (target ${target}° ± ${tolerance}°).` : `${joint} ended at ${actual}° but the target is ${target}° ± ${tolerance}°.`);
  }
  if (criteria.gripperFinal) {
    if (!steps) add("gripperFinal", "unknown", criteria.gripperFinal, null, "The validated plan is missing from the report.");
    else {
      const last = [...steps].reverse().find((s) => s.op === "gripper");
      const percent = last && isNum(last.percent) ? last.percent : 0; // the engine starts with the gripper closed
      const state = percent >= GRIPPER_OPEN_PERCENT ? "open" : "closed";
      add("gripperFinal", state === criteria.gripperFinal ? "pass" : "fail", criteria.gripperFinal, state, `The gripper ends ${state} (last command ${percent}%).`);
    }
  }
  if (criteria.endsAtHome !== undefined) {
    const values = JOINTS.map(measured);
    if (values.some((v) => v === null)) add("endsAtHome", "unknown", criteria.endsAtHome, null, "MuJoCo did not report the full final pose.");
    else {
      const atHome = (values as number[]).every((v) => Math.abs(v) <= HOME_TOLERANCE_DEG);
      add("endsAtHome", atHome === criteria.endsAtHome ? "pass" : "fail", criteria.endsAtHome, atHome, atHome ? "The robot ends at home." : "The robot does not end at home.");
    }
  }
  if (criteria.maxDurationS !== undefined) {
    const duration = sim && isNum(sim.duration_s) ? sim.duration_s : null;
    if (duration === null) add("maxDurationS", "unknown", criteria.maxDurationS, null, "MuJoCo did not report the simulated duration.");
    else add("maxDurationS", duration <= criteria.maxDurationS ? "pass" : "fail", criteria.maxDurationS, duration, `The run lasts ${duration} s (limit ${criteria.maxDurationS} s).`);
  }

  if (checks.some((c) => c.status === "fail")) return verdictOf("FAIL", "CRITERIA_NOT_MET", engine, CRITERIA_VERSION, checks);
  if (checks.some((c) => c.status === "unknown")) return verdictOf("NOT_EVALUATED", "EVIDENCE_MISSING", engine, CRITERIA_VERSION, checks);
  return verdictOf("PASS", null, engine, CRITERIA_VERSION, checks);
}
