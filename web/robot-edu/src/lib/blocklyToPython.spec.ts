import { describe, expect, it } from 'vitest';
import golden from './__fixtures__/blockly-python-golden.json';
import { BLOCKLY_GRIPPER_S, BLOCKLY_HOME_S, BLOCKLY_MAX_STEPS, BLOCKLY_MAX_TOTAL_S, blocklyToPython, type BlocklyState } from './blocklyToPython';

type B = Record<string, unknown>;
/** Chain blocks top to bottom the way Blockly serializes a stack (`next`). */
const stack = (...blocks: B[]): B => blocks.reduceRight<B | null>((next, b) => (next ? { ...b, next: { block: next } } : b), null) as B;
const state = (...top: B[]): BlocklyState => ({ blocks: { languageVersion: 0, blocks: top } });
const start = (...body: B[]): B => stack({ type: 'so101_start' }, ...body);
const move = (joint: string, angle: number, seconds = 2): B => ({ type: 'so101_move_joint', fields: { JOINT: joint, ANGLE: angle, SECONDS: seconds } });
const repeat = (times: number, ...body: B[]): B => ({ type: 'so101_repeat', fields: { TIMES: times }, inputs: { DO: { block: stack(...body) } } });
const wait = (s: number): B => ({ type: 'so101_wait', fields: { SECONDS: s } });
const code = (s: BlocklyState) => { const r = blocklyToPython(s); if (!r.ok) throw new Error(JSON.stringify(r.problems)); return r; };
const lines = (s: BlocklyState) => code(s).python.split('\n').filter((l) => l && !l.startsWith('#'));

describe('blocklyToPython', () => {
  it('golden: all blocks, in order, produce only robot.* commands', () => {
    const r = code(state(start({ type: 'so101_home' }, move('shoulder_pan', 30, 2), move('wrist_roll', -90, 3), { type: 'so101_gripper_open' }, wait(1.5), { type: 'so101_gripper_close' }, { type: 'so101_home' })));
    expect(lines(state(start({ type: 'so101_home' }, move('shoulder_pan', 30, 2), move('wrist_roll', -90, 3), { type: 'so101_gripper_open' }, wait(1.5), { type: 'so101_gripper_close' }, { type: 'so101_home' })))).toEqual([
      'robot.home()', 'robot.move_joint("shoulder_pan", 30, 2)', 'robot.move_joint("wrist_roll", -90, 3)', 'robot.open_gripper()', 'robot.wait(1.5)', 'robot.close_gripper()', 'robot.home()',
    ]);
    expect(r.steps).toBe(7);
  });

  it('supports every SO-101 arm joint', () => {
    const joints = ['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll'];
    expect(lines(state(start(...joints.map((j) => move(j, 10)))))).toEqual(joints.map((j) => `robot.move_joint("${j}", 10, 2)`));
  });

  it('repeat is unrolled, nested repeats multiply', () => {
    expect(lines(state(start(repeat(3, move('elbow_flex', 20, 1), { type: 'so101_home' }))))).toEqual(Array(3).fill(['robot.move_joint("elbow_flex", 20, 1)', 'robot.home()']).flat());
    expect(code(state(start(repeat(2, repeat(3, wait(1)))))).steps).toBe(6);
  });

  it('an empty program is rejected with a message, not generated', () => {
    const r = blocklyToPython(state(start()));
    expect(r).toMatchObject({ ok: false });
    expect(!r.ok && r.problems[0].code).toBe('EMPTY_PROGRAM');
    expect(blocklyToPython(state())).toMatchObject({ ok: false });
    expect(blocklyToPython(null)).toMatchObject({ ok: false });
  });

  it('more than the step limit is an error BEFORE anything is sent', () => {
    const r = blocklyToPython(state(start(repeat(50, repeat(5, wait(0.1))))));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problems[0]).toMatchObject({ code: 'TOO_MANY_STEPS' });
    expect(code(state(start(repeat(50, repeat(4, wait(0.1)))))).steps).toBe(BLOCKLY_MAX_STEPS); // 200 steps of 0.1 s: inside the 120 s limit too
  });

  it.each([
    ['joint angle past the limit', move('shoulder_pan', 91), 'ANGLE_OUT_OF_RANGE'],
    ['wrist_roll past its own limit', move('wrist_roll', 151), 'ANGLE_OUT_OF_RANGE'],
    ['unknown joint', move('base', 10), 'UNKNOWN_JOINT'],
    ['move duration too short', move('elbow_flex', 10, 0.4), 'DURATION_OUT_OF_RANGE'],
    ['move duration too long', move('elbow_flex', 10, 10.5), 'DURATION_OUT_OF_RANGE'],
    ['wait of zero', wait(0), 'WAIT_OUT_OF_RANGE'],
    ['wait too long', wait(31), 'WAIT_OUT_OF_RANGE'],
    ['repeat of zero', repeat(0, wait(1)), 'REPEAT_OUT_OF_RANGE'],
    ['repeat of 51', repeat(51, wait(1)), 'REPEAT_OUT_OF_RANGE'],
    ['not a number', move('elbow_flex', Number.NaN), 'NOT_A_NUMBER'],
    ['a block the robot does not support', { type: 'robot_move_to', fields: { X: 1, Y: 1, Z: 1, SPEED: 50 } }, 'UNSUPPORTED_BLOCK'],
  ])('rejects %s', (_name, block, problem) => {
    const r = blocklyToPython(state(start(block)));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problems.map((p) => p.code)).toContain(problem);
  });

  it('nothing is clamped or repaired: a rejected program yields no code', () => {
    const r = blocklyToPython(state(start(move('shoulder_pan', 120))));
    expect(r).not.toHaveProperty('python');
  });

  it('blocks that are not attached to the start block are reported and never generated', () => {
    const r = blocklyToPython(state(start({ type: 'so101_home' }), move('elbow_flex', 10)));
    expect(r.ok).toBe(true);
    expect(r.ok && r.python).not.toContain('move_joint');
    expect(r.ok && r.warnings.map((w) => w.code)).toContain('DETACHED_BLOCKS');
  });

  it('without a start block nothing runs', () => {
    const r = blocklyToPython(state(stack({ type: 'so101_home' })));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problems[0].code).toBe('NO_START_BLOCK');
  });

  it('disabled blocks are skipped', () => {
    expect(lines(state(start({ type: 'so101_home', disabled: true }, { type: 'so101_gripper_open' })))).toEqual(['robot.open_gripper()']);
  });

  it('the generated program stays inside the Python Lab API (golden vocabulary)', () => {
    const py = code(state(start({ type: 'so101_home' }, move('shoulder_lift', -45.25, 2.5), repeat(2, { type: 'so101_gripper_close' }, wait(0.5))))).python;
    for (const l of py.split('\n').filter((x) => x && !x.startsWith('#'))) expect(l).toMatch(/^robot\.(home\(\)|move_joint\("[a-z_]+", -?\d+(\.\d+)?, \d+(\.\d+)?\)|open_gripper\(\)|close_gripper\(\)|wait\(\d+(\.\d+)?\))$/);
    expect(py).toContain('-45.25');
  });

  it('is deterministic: the same blocks give byte-identical code (same idempotency signature)', () => {
    const s = state(start(move('elbow_flex', 10), wait(1)));
    expect(code(s).python).toBe(code(JSON.parse(JSON.stringify(s))).python);
  });

  // D1: the Edge (vista_edge/plan.py validate_plan) and the API (python-plan.ts) reject a plan longer than 120 s: home counts 3 s, a move its duration, a wait its
  // seconds, a gripper command 1 s (robot.open_gripper()/close_gripper() default duration_s=1.0). The generator uses the same rule so the student hears it at once.
  describe('total duration (same rule as the Edge)', () => {
    const homes = (n: number) => Array.from({ length: n }, () => ({ type: 'so101_home' } as B));
    const result = (...body: B[]) => blocklyToPython(state(start(...body)));

    it('uses the Edge constants: 120 s limit, home 3 s, gripper 1 s', () => {
      expect([BLOCKLY_MAX_TOTAL_S, BLOCKLY_HOME_S, BLOCKLY_GRIPPER_S]).toEqual([120, 3, 1]);
    });
    it('Home: 40 homes are exactly 120 s (accepted), 41 are 123 s (rejected)', () => {
      const ok = result(...homes(40));
      expect(ok.ok && ok.durationS).toBe(120);
      const bad = result(...homes(41));
      expect(bad.ok).toBe(false);
      expect(!bad.ok && bad.problems[0]).toMatchObject({ code: 'TOO_LONG' });
      expect(!bad.ok && bad.problems[0].message).toContain('123');
    });
    it('Move Joint counts its own duration: 12 x 10 s = 120 s accepted, 13 x 10 s rejected', () => {
      const moves = (n: number) => Array.from({ length: n }, () => move('elbow_flex', 10, 10));
      expect(code(state(start(...moves(12)))).steps).toBe(12);
      const ok = result(...moves(12)); expect(ok.ok && ok.durationS).toBe(120);
      expect(result(...moves(13))).toMatchObject({ ok: false });
    });
    it('Wait counts its seconds: 4 x 30 s = 120 s accepted, 4 x 30 s + 0.1 s rejected', () => {
      expect(result(wait(30), wait(30), wait(30), wait(30))).toMatchObject({ ok: true, durationS: 120 });
      const bad = result(wait(30), wait(30), wait(30), wait(30), wait(0.1));
      expect(!bad.ok && bad.problems.map((p) => p.code)).toContain('TOO_LONG');
    });
    it('Gripper counts 1 s per command: 120 commands accepted, 121 rejected', () => {
      const grips = (n: number) => Array.from({ length: n }, (_, i) => ({ type: i % 2 ? 'so101_gripper_close' : 'so101_gripper_open' } as B));
      expect(result(...grips(120))).toMatchObject({ ok: true, durationS: 120 });
      expect(result(...grips(121))).toMatchObject({ ok: false });
    });
    it('Repeat multiplies: 3 x (home + 10 s move) = 39 s; 10 x 13 s = 130 s rejected', () => {
      expect(result(repeat(3, { type: 'so101_home' }, move('elbow_flex', 10, 10)))).toMatchObject({ ok: true, durationS: 39 });
      const bad = result(repeat(10, { type: 'so101_home' }, move('elbow_flex', 10, 10)));
      expect(bad).toMatchObject({ ok: false });
      expect(!bad.ok && bad.problems[0].message).toContain('130');
    });
    it('a mixed program sums every kind of command', () => {
      expect(result({ type: 'so101_home' }, move('shoulder_pan', 30, 2.5), { type: 'so101_gripper_open' }, wait(1.5), { type: 'so101_gripper_close' })).toMatchObject({ ok: true, durationS: 3 + 2.5 + 1 + 1.5 + 1 });
    });
    it('decimal durations add up the way the Edge adds them (no rounding in the student\'s favour)', () => {
      // 1200 waits of 0.1 s would be 120 s but is also past the 200-step cap; 200 x 0.6 s = 120 s exactly is the largest 200-step wait program
      expect(result(...Array.from({ length: 200 }, () => wait(0.6)))).toMatchObject({ ok: true });
      expect(result(...Array.from({ length: 200 }, () => wait(0.7)))).toMatchObject({ ok: false });
    });
    it('invalid durations are still reported as their own error and never counted as valid time', () => {
      const r = result(move('elbow_flex', 10, 0.4), wait(31));
      expect(r.ok).toBe(false);
      expect(!r.ok && r.problems.map((p) => p.code).sort()).toEqual(['DURATION_OUT_OF_RANGE', 'WAIT_OUT_OF_RANGE']);
    });
    it('the program is never shortened or changed: a too-long program yields no code', () => {
      const r = result(...homes(41));
      expect(r).not.toHaveProperty('python');
    });
    it('a program with a TOO_LONG problem still says how long it is', () => {
      const r = result(...homes(45));
      expect(!r.ok && r.problems[0].message).toMatch(/135 s.*120/);
    });
  });

  // The API re-generates the Python from the submitted blocks (python-lab/blockly-program.ts) and compares it with the job's source: both generators must agree on these vectors.
  describe('shared golden vectors (same file as the API generator)', () => {
    it.each(golden.vectors.map((v) => [v.name, v] as const))('%s', (_name, v) => {
      const r = blocklyToPython(v.state as BlocklyState);
      if ('python' in v) { expect(r).toMatchObject({ ok: true, python: v.python, durationS: v.durationS }); }
      else { expect(r.ok).toBe(false); expect(!r.ok && r.problems.map((p) => p.code)).toEqual(expect.arrayContaining(v.problems)); }
    });
  });
});
