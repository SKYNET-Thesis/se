/**
 * Level 1 (Blockly) -> Level 2 (Python). Turns a serialized Blockly workspace of SO-101 blocks into the SAME `robot.*` program a student would type in the
 * Python Lab, so both levels share one pipeline (Edge sandbox -> MuJoCo -> evaluation). Pure: reads JSON only, never loads Blockly. The limits mirror
 * services/education-api python-plan.ts; the Edge and the server validate again. Nothing is clamped or repaired: an invalid program yields problems, not code.
 */
export const BLOCKLY_MAX_STEPS = 200;
export const BLOCKLY_JOINT_LIMITS: Readonly<Record<string, readonly [number, number]>> = {
  shoulder_pan: [-90, 90], shoulder_lift: [-90, 90], elbow_flex: [-90, 90], wrist_flex: [-90, 90], wrist_roll: [-150, 150],
};
export const BLOCKLY_REPEAT_MAX = 50;
/**
 * Total running time, the SAME rule as vista_edge/plan.py validate_plan and python-plan.ts: home counts HOME_S, a move its duration_s, a wait its seconds and a gripper
 * command its duration_s (robot.open_gripper()/close_gripper() default to 1.0 s). A plan longer than MAX_TOTAL_S is rejected by the Edge, so it is refused here first.
 */
export const BLOCKLY_MAX_TOTAL_S = 120;
export const BLOCKLY_HOME_S = 3;
export const BLOCKLY_GRIPPER_S = 1;
const MOVE_S: readonly [number, number] = [0.5, 10];
const WAIT_MAX_S = 30;

export interface BlocklyState { blocks?: { languageVersion?: number; blocks?: unknown[] } }
export type BlocklyProblemCode = 'EMPTY_PROGRAM' | 'NO_START_BLOCK' | 'TOO_MANY_STEPS' | 'TOO_LONG' | 'ANGLE_OUT_OF_RANGE' | 'UNKNOWN_JOINT' | 'DURATION_OUT_OF_RANGE'
  | 'WAIT_OUT_OF_RANGE' | 'REPEAT_OUT_OF_RANGE' | 'NOT_A_NUMBER' | 'UNSUPPORTED_BLOCK' | 'DETACHED_BLOCKS' | 'INVALID_WORKSPACE';
export interface BlocklyProblem { code: BlocklyProblemCode; message: string }
export type BlocklyResult =
  | { ok: true; python: string; steps: number; /** Running time by the Edge's rule (seconds). */ durationS: number; warnings: BlocklyProblem[] }
  | { ok: false; problems: BlocklyProblem[]; warnings: BlocklyProblem[] };

interface RawBlock { type?: unknown; fields?: Record<string, unknown>; inputs?: Record<string, { block?: RawBlock } | undefined>; next?: { block?: RawBlock }; disabled?: unknown; enabled?: unknown; disabledReasons?: unknown }

/** Blockly 13 saves a switched-off block as `disabledReasons`; older saves used `disabled` / `enabled`. A switched-off block never runs. */
const isOff = (b: RawBlock) => b.disabled === true || b.disabled === 'true' || b.enabled === false || (Array.isArray(b.disabledReasons) && b.disabledReasons.length > 0);

/** 30 -> "30", 1.5 -> "1.5", 0.1+0.2 -> "0.3": short, stable text for the code. */
const fmt = (n: number) => String(Number(n.toFixed(3)));

export function blocklyToPython(state: BlocklyState | null | undefined): BlocklyResult {
  const warnings: BlocklyProblem[] = [];
  const top = state?.blocks?.blocks;
  if (!Array.isArray(top)) return { ok: false, problems: [{ code: 'INVALID_WORKSPACE', message: 'The workspace could not be read.' }], warnings };
  const starts = (top as RawBlock[]).filter((b) => b?.type === 'so101_start');
  const detached = (top as RawBlock[]).filter((b) => b?.type !== 'so101_start').length;
  if (!starts.length) return { ok: false, problems: [{ code: 'NO_START_BLOCK', message: 'Start the program with the "when program starts" block.' }], warnings };
  if (detached) warnings.push({ code: 'DETACHED_BLOCKS', message: `${detached} block group(s) are not connected to "when program starts" and will not run.` });

  const problems: BlocklyProblem[] = [];
  const out: string[] = [];
  let total = 0; // added in program order, exactly like the Edge, so the same floating point sum decides
  const bad = (code: BlocklyProblemCode, message: string) => { if (!problems.some((p) => p.code === code && p.message === message)) problems.push({ code, message }); };
  const num = (v: unknown, what: string): number | null => {
    if (typeof v !== 'number' || !Number.isFinite(v)) { bad('NOT_A_NUMBER', `${what} must be a number.`); return null; }
    return v;
  };

  function emit(block: RawBlock): void {
    const f = block.fields ?? {};
    switch (block.type) {
      case 'so101_home': out.push('robot.home()'); total += BLOCKLY_HOME_S; break;
      case 'so101_gripper_open': out.push('robot.open_gripper()'); total += BLOCKLY_GRIPPER_S; break;
      case 'so101_gripper_close': out.push('robot.close_gripper()'); total += BLOCKLY_GRIPPER_S; break;
      case 'so101_wait': {
        const s = num(f.SECONDS, 'Wait time');
        if (s === null) break;
        if (!(s > 0 && s <= WAIT_MAX_S)) bad('WAIT_OUT_OF_RANGE', `Wait must be more than 0 and at most ${WAIT_MAX_S} seconds.`);
        else { out.push(`robot.wait(${fmt(s)})`); total += s; }
        break;
      }
      case 'so101_move_joint': {
        const joint = String(f.JOINT ?? '');
        const limit = BLOCKLY_JOINT_LIMITS[joint];
        const angle = num(f.ANGLE, 'Joint angle');
        const secs = num(f.SECONDS, 'Move time');
        if (!limit) { bad('UNKNOWN_JOINT', `"${joint}" is not an SO-101 joint.`); break; }
        if (angle === null || secs === null) break;
        let ok = true;
        if (angle < limit[0] || angle > limit[1]) { bad('ANGLE_OUT_OF_RANGE', `${joint} must stay between ${limit[0]}° and ${limit[1]}°.`); ok = false; }
        if (secs < MOVE_S[0] || secs > MOVE_S[1]) { bad('DURATION_OUT_OF_RANGE', `A move must take ${MOVE_S[0]}–${MOVE_S[1]} seconds.`); ok = false; }
        if (ok) { out.push(`robot.move_joint("${joint}", ${fmt(angle)}, ${fmt(secs)})`); total += secs; }
        break;
      }
      case 'so101_repeat': {
        const times = num(f.TIMES, 'Repeat count');
        if (times === null) break;
        if (!Number.isInteger(times) || times < 1 || times > BLOCKLY_REPEAT_MAX) { bad('REPEAT_OUT_OF_RANGE', `Repeat 1–${BLOCKLY_REPEAT_MAX} times.`); break; }
        for (let i = 0; i < times && out.length <= BLOCKLY_MAX_STEPS; i += 1) run(block.inputs?.DO?.block);
        break;
      }
      default: bad('UNSUPPORTED_BLOCK', `The block "${String(block.type)}" cannot run on the robot.`);
    }
  }
  function run(first: RawBlock | undefined): void {
    for (let b = first; b && out.length <= BLOCKLY_MAX_STEPS; b = b.next?.block) {
      if (isOff(b)) continue;
      emit(b);
    }
  }
  for (const s of starts) if (!isOff(s)) run(s.next?.block);

  if (out.length > BLOCKLY_MAX_STEPS) bad('TOO_MANY_STEPS', `The program has more than ${BLOCKLY_MAX_STEPS} commands once repeats are counted. Shorten it.`);
  else if (!out.length && !problems.length) bad('EMPTY_PROGRAM', 'Add blocks under "when program starts".');
  // written like the Edge's check so a NaN could never pass; only a program that is otherwise valid is judged on its length
  if (!problems.length && !(total <= BLOCKLY_MAX_TOTAL_S)) bad('TOO_LONG', `The program would take ${fmt(total)} s to run; the limit is ${BLOCKLY_MAX_TOTAL_S} s. Remove or shorten some blocks.`);
  if (problems.length) return { ok: false, problems, warnings };
  const header = '# Generated from your blocks. This is the same Python you can write in the Python Lab.\n';
  return { ok: true, python: `${header}${out.join('\n')}\n`, steps: out.length, durationS: total, warnings };
}
