import { HOME_S, JOINT_LIMITS_DEG, MAX_MOVE_S, MAX_STEPS, MAX_TOTAL_S, MAX_WAIT_S, MIN_MOVE_S } from "./python-plan";

/**
 * Server twin of web/robot-edu/src/lib/blocklyToPython.ts. A Blockly assignment is handed in as the job's Python source PLUS the blocks that made it; the API
 * re-generates the Python from those blocks and requires it to equal the job's stored source byte for byte, so a Blockly practical cannot be answered with
 * hand-written Python. Both generators are held to the same golden vectors (web/robot-edu/src/lib/__fixtures__/blockly-python-golden.json).
 * Limits come from python-plan.ts (the same numbers the Edge applies). Nothing is clamped or repaired.
 */
const REPEAT_MAX = 50;
const GRIPPER_S = 1; // robot.open_gripper()/close_gripper() default duration_s on the Edge
const HEADER = "# Generated from your blocks. This is the same Python you can write in the Python Lab.\n";

interface RawBlock { type?: unknown; fields?: Record<string, unknown>; inputs?: Record<string, { block?: RawBlock } | undefined>; next?: { block?: RawBlock }; disabled?: unknown; enabled?: unknown; disabledReasons?: unknown }
export type BlocklyProgram = { ok: true; python: string; steps: number; durationS: number } | { ok: false; problems: string[] };

/** Blockly 13 saves a switched-off block as `disabledReasons`; older saves used `disabled` / `enabled`. A switched-off block never runs. */
const isOff = (b: RawBlock) => b.disabled === true || b.disabled === "true" || b.enabled === false || (Array.isArray(b.disabledReasons) && b.disabledReasons.length > 0);
const fmt = (n: number) => String(Number(n.toFixed(3)));

export function generatePythonFromBlockly(state: unknown): BlocklyProgram {
  const top = (state as { blocks?: { blocks?: unknown } } | null | undefined)?.blocks?.blocks;
  if (!Array.isArray(top)) return { ok: false, problems: ["INVALID_WORKSPACE"] };
  const starts = (top as RawBlock[]).filter((b) => b?.type === "so101_start");
  if (!starts.length) return { ok: false, problems: ["NO_START_BLOCK"] };

  const problems = new Set<string>();
  const out: string[] = [];
  let total = 0;
  const num = (v: unknown): number | null => { if (typeof v !== "number" || !Number.isFinite(v)) { problems.add("NOT_A_NUMBER"); return null; } return v; };

  const emit = (block: RawBlock): void => {
    const f = block.fields ?? {};
    switch (block.type) {
      case "so101_home": out.push("robot.home()"); total += HOME_S; break;
      case "so101_gripper_open": out.push("robot.open_gripper()"); total += GRIPPER_S; break;
      case "so101_gripper_close": out.push("robot.close_gripper()"); total += GRIPPER_S; break;
      case "so101_wait": {
        const s = num(f.SECONDS);
        if (s === null) break;
        if (!(s > 0 && s <= MAX_WAIT_S)) problems.add("WAIT_OUT_OF_RANGE"); else { out.push(`robot.wait(${fmt(s)})`); total += s; }
        break;
      }
      case "so101_move_joint": {
        const joint = String(f.JOINT ?? "");
        const limit = JOINT_LIMITS_DEG[joint];
        const angle = num(f.ANGLE); const secs = num(f.SECONDS);
        if (!limit) { problems.add("UNKNOWN_JOINT"); break; }
        if (angle === null || secs === null) break;
        let ok = true;
        if (angle < limit[0] || angle > limit[1]) { problems.add("ANGLE_OUT_OF_RANGE"); ok = false; }
        if (secs < MIN_MOVE_S || secs > MAX_MOVE_S) { problems.add("DURATION_OUT_OF_RANGE"); ok = false; }
        if (ok) { out.push(`robot.move_joint("${joint}", ${fmt(angle)}, ${fmt(secs)})`); total += secs; }
        break;
      }
      case "so101_repeat": {
        const times = num(f.TIMES);
        if (times === null) break;
        if (!Number.isInteger(times) || times < 1 || times > REPEAT_MAX) { problems.add("REPEAT_OUT_OF_RANGE"); break; }
        for (let i = 0; i < times && out.length <= MAX_STEPS; i += 1) run(block.inputs?.DO?.block);
        break;
      }
      default: problems.add("UNSUPPORTED_BLOCK");
    }
  };
  const run = (first: RawBlock | undefined): void => {
    for (let b = first; b && out.length <= MAX_STEPS; b = b.next?.block) {
      if (isOff(b)) continue;
      emit(b);
    }
  };
  for (const s of starts) if (!isOff(s)) run(s.next?.block);

  if (out.length > MAX_STEPS) problems.add("TOO_MANY_STEPS");
  else if (!out.length && !problems.size) problems.add("EMPTY_PROGRAM");
  if (!problems.size && !(total <= MAX_TOTAL_S)) problems.add("TOO_LONG");
  if (problems.size) return { ok: false, problems: [...problems] };
  return { ok: true, python: `${HEADER}${out.join("\n")}\n`, steps: out.length, durationS: total };
}

/**
 * Authoring: may this serialized workspace be a Blockly assignment's starter? It must be a real workspace of this Lab's own blocks with a start block.
 * A start block with nothing under it (EMPTY_PROGRAM) is a valid blank starter; every other problem (unknown block, too long, out of range...) is not.
 */
export function starterWorkspaceProblem(state: unknown): string | null {
  const program = generatePythonFromBlockly(state);
  if (program.ok) return null;
  const real = program.problems.filter((code) => code !== "EMPTY_PROGRAM");
  return real.length ? `The starter workspace is not valid (${real.join(", ")}).` : null;
}
