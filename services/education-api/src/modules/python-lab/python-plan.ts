/**
 * Server-side twin of edge/ubuntu-agent/vista_edge/plan.py. The Edge validates, and the API validates AGAIN: a device result is data, never trusted.
 * Both implementations are exercised by the same golden vectors (edge/ubuntu-agent/tests/plan_vectors.json). Nothing is clamped or repaired.
 */
export const PLAN_SCHEMA = "vista.so101-plan";
export const PLAN_SCHEMA_VERSION = "1.0";
export const JOINT_LIMITS_DEG: Readonly<Record<string, readonly [number, number]>> = {
  shoulder_pan: [-90, 90], shoulder_lift: [-90, 90], elbow_flex: [-90, 90], wrist_flex: [-90, 90], wrist_roll: [-150, 150],
};
const GRIPPER: readonly [number, number] = [0, 100];
export const MAX_STEPS = 200, MIN_MOVE_S = 0.5, MAX_MOVE_S = 10, MAX_SPEED_DEG_S = 60, MAX_WAIT_S = 30, MAX_TOTAL_S = 120, HOME_S = 3;

export class PlanError extends Error {
  constructor(readonly code: string, message: string, readonly step: number | null = null) { super(message); }
  toJSON() { return { code: this.code, message: this.message, step: this.step }; }
}
type Step = { op: "home" } | { op: "move_joint"; joint: string; degrees: number; duration_s: number } | { op: "gripper"; percent: number; duration_s: number } | { op: "wait"; seconds: number };

function num(value: unknown, name: string, step: number | null): number {
  if (typeof value !== "number") throw new PlanError("NOT_A_NUMBER", `${name} must be a number`, step);
  if (!Number.isFinite(value)) throw new PlanError("NOT_FINITE", `${name} must be finite`, step);
  return value;
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function validateStep(raw: unknown, index: number | null = null): Step {
  const op = isObject(raw) ? raw.op : undefined;
  if (!isObject(raw) || (op !== "home" && op !== "move_joint" && op !== "gripper" && op !== "wait")) throw new PlanError("UNSUPPORTED_ACTION", `unsupported action: ${String(op)}`, index);
  const allowed: Record<string, string[]> = { home: ["op"], move_joint: ["op", "joint", "degrees", "duration_s"], gripper: ["op", "percent", "duration_s"], wait: ["op", "seconds"] };
  const extra = Object.keys(raw).filter((k) => !allowed[op].includes(k));
  if (extra.length) throw new PlanError("UNKNOWN_FIELD", `unknown field(s) for ${op}: ${extra.sort().join(",")}`, index);
  if (op === "home") return { op };
  if (op === "wait") {
    const seconds = num(raw.seconds, "seconds", index);
    if (!(seconds > 0 && seconds <= MAX_WAIT_S)) throw new PlanError("INVALID_TIMING", `wait must be in (0, ${MAX_WAIT_S}] s`, index);
    return { op, seconds };
  }
  const duration_s = num(raw.duration_s, "duration_s", index);
  if (!(duration_s >= MIN_MOVE_S && duration_s <= MAX_MOVE_S)) throw new PlanError("INVALID_TIMING", `duration must be in [${MIN_MOVE_S}, ${MAX_MOVE_S}] s`, index);
  if (op === "gripper") {
    const percent = num(raw.percent, "percent", index);
    if (!(percent >= GRIPPER[0] && percent <= GRIPPER[1])) throw new PlanError("OUT_OF_RANGE", "gripper percent must be within 0..100", index);
    return { op, percent, duration_s };
  }
  const joint = raw.joint;
  if (typeof joint !== "string" || !Object.prototype.hasOwnProperty.call(JOINT_LIMITS_DEG, joint)) throw new PlanError("UNKNOWN_JOINT", `unknown joint ${JSON.stringify(joint)}`, index);
  const degrees = num(raw.degrees, "degrees", index);
  const [lo, hi] = JOINT_LIMITS_DEG[joint];
  if (!(degrees >= lo && degrees <= hi)) throw new PlanError("OUT_OF_RANGE", `${joint} target ${degrees} is outside [${lo}, ${hi}] degrees`, index);
  return { op, joint, degrees, duration_s };
}

export function validatePlan(plan: unknown): { schema: string; schemaVersion: string; steps: Step[] } {
  if (!isObject(plan) || plan.schema !== PLAN_SCHEMA || plan.schemaVersion !== PLAN_SCHEMA_VERSION) throw new PlanError("UNSUPPORTED_SCHEMA", `expected ${PLAN_SCHEMA} ${PLAN_SCHEMA_VERSION}`);
  if (Object.keys(plan).some((k) => !["schema", "schemaVersion", "steps"].includes(k))) throw new PlanError("UNKNOWN_FIELD", "unknown top-level field");
  if (!Array.isArray(plan.steps)) throw new PlanError("INVALID_PLAN", "steps must be a list");
  if (plan.steps.length === 0) throw new PlanError("EMPTY_PLAN", "the program produced no robot actions");
  if (plan.steps.length > MAX_STEPS) throw new PlanError("TOO_MANY_STEPS", `more than ${MAX_STEPS} steps`);
  const pose: Record<string, number> = Object.fromEntries(Object.keys(JOINT_LIMITS_DEG).map((j) => [j, 0]));
  const out: Step[] = []; let total = 0;
  plan.steps.forEach((raw, i) => {
    const s = validateStep(raw, i);
    if (s.op === "home") { for (const j of Object.keys(pose)) pose[j] = 0; total += HOME_S; }
    else if (s.op === "wait") total += s.seconds;
    else {
      total += s.duration_s;
      if (s.op === "move_joint") {
        const speed = Math.abs(s.degrees - pose[s.joint]) / s.duration_s;
        if (!(speed <= MAX_SPEED_DEG_S)) throw new PlanError("TOO_FAST", `${s.joint} would move at ${speed.toFixed(1)} deg/s (limit ${MAX_SPEED_DEG_S})`, i);
        pose[s.joint] = s.degrees;
      }
    }
    out.push(s);
  });
  if (!(total <= MAX_TOTAL_S)) throw new PlanError("TOO_LONG", `plan lasts ${total.toFixed(0)} s (limit ${MAX_TOTAL_S})`);
  return { schema: PLAN_SCHEMA, schemaVersion: PLAN_SCHEMA_VERSION, steps: out };
}
