import { validateActivityContent } from '../modules/learning/activity-content.schema';
import { generatePythonFromBlockly, starterWorkspaceProblem } from '../modules/python-lab/blockly-program';
import { evaluatePythonRun } from '../modules/python-lab/python-evaluation';
import { JOINT_LIMITS_DEG, validatePlan } from '../modules/python-lab/python-plan';
import { practicalConstraintPatch } from '../modules/learning/practical-content';
import { deliverPracticals, practicalConstraints, type DeliveryDb } from './practical-demo.delivery';
import { blocklyWorkspace, DEMO_COURSE, DEMO_MODULES, DEMO_PRACTICALS } from './so101-practical-demo.data';

/** Reads straight-line robot.* source into plan steps, the way the Edge sandbox would record it. Anything else is not part of the supported API. */
function planFrom(python: string) {
  const steps: Array<Record<string, unknown>> = [];
  for (const raw of python.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    let m: RegExpMatchArray | null;
    if ((m = line.match(/^robot\.home\(\)$/))) steps.push({ op: 'home' });
    else if ((m = line.match(/^robot\.move_joint\("(\w+)", (-?[\d.]+), ([\d.]+)\)$/))) steps.push({ op: 'move_joint', joint: m[1], degrees: Number(m[2]), duration_s: Number(m[3]) });
    else if (line === 'robot.open_gripper()') steps.push({ op: 'gripper', percent: 100, duration_s: 1 });
    else if (line === 'robot.close_gripper()') steps.push({ op: 'gripper', percent: 0, duration_s: 1 });
    else if ((m = line.match(/^robot\.wait\(([\d.]+)\)$/))) steps.push({ op: 'wait', seconds: Number(m[1]) });
    else throw new Error(`not a straight-line robot call: ${line}`);
  }
  return { schema: 'vista.so101-plan', schemaVersion: '1.0', steps };
}

/** What a MuJoCo run of the plan would report, from the commands alone: the final angle of each joint and the total time. */
function simulate(plan: ReturnType<typeof planFrom>) {
  const finalPose: Record<string, number> = Object.fromEntries(Object.keys(JOINT_LIMITS_DEG).map((j) => [j, 0]));
  let duration = 0;
  for (const s of plan.steps as Array<Record<string, any>>) {
    if (s.op === 'home') { for (const j of Object.keys(finalPose)) finalPose[j] = 0; duration += 3; }
    else if (s.op === 'move_joint') { finalPose[s.joint] = s.degrees; duration += s.duration_s; }
    else if (s.op === 'gripper') duration += s.duration_s;
    else duration += s.seconds;
  }
  return { engine: 'mujoco', finalPose, duration_s: duration };
}
const verdict = (python: string, criteria: unknown) => {
  const plan = planFrom(python);
  validatePlan(plan);
  return evaluatePythonRun({ state: 'COMPLETED', plan, simulation: simulate(plan), criteria }).verdict;
};
const blocklyPython = (state: unknown) => { const r = generatePythonFromBlockly(state); if (!r.ok) throw new Error(r.problems.join()); return r.python; };
const practical = (key: string) => DEMO_PRACTICALS.find((p) => p.key === key)!;

// Reference solutions exist only here, to prove that each practical can be solved. They are not part of the data students can read.
const REF = {
  'blockly-wave': blocklyWorkspace(
    { type: 'so101_home' }, { type: 'so101_move_joint', fields: { JOINT: 'shoulder_pan', ANGLE: 30, SECONDS: 2 } },
    { type: 'so101_move_joint', fields: { JOINT: 'wrist_flex', ANGLE: -20, SECONDS: 2 } }, { type: 'so101_wait', fields: { SECONDS: 1 } }, { type: 'so101_home' }),
  'blockly-gripper-cycle': blocklyWorkspace(
    { type: 'so101_home' }, { type: 'so101_move_joint', fields: { JOINT: 'shoulder_lift', ANGLE: 25, SECONDS: 2 } },
    { type: 'so101_gripper_open' }, { type: 'so101_wait', fields: { SECONDS: 1 } }, { type: 'so101_gripper_close' }, { type: 'so101_home' }),
};
const REF_PYTHON = {
  'python-joint-control': 'robot.home()\nrobot.move_joint("shoulder_pan", 30, 2)\nrobot.move_joint("elbow_flex", -40, 3)\nrobot.wait(1)\n',
  'python-pick-and-place': ['robot.home()', 'robot.open_gripper()', 'robot.move_joint("shoulder_pan", 30, 2)', 'robot.move_joint("shoulder_lift", 40, 2)', 'robot.move_joint("elbow_flex", -30, 2)',
    'robot.close_gripper()', 'robot.wait(1)', 'robot.move_joint("shoulder_lift", 10, 2)', 'robot.move_joint("shoulder_pan", -30, 3)', 'robot.move_joint("shoulder_lift", 40, 2)',
    'robot.open_gripper()', 'robot.wait(1)', 'robot.close_gripper()', 'robot.home()'].join('\n'),
};

describe('SO-101 demo course: structure', () => {
  const lessons = DEMO_MODULES.flatMap((m) => m.lessons);

  it('follows the four-module path, basic to advanced, with a distinct title for every lesson', () => {
    expect(DEMO_MODULES.map((m) => m.title)).toEqual(['Robot Fundamentals', 'Blockly Programming — Level 1', 'Python Programming — Level 2', 'Practical Robotics']);
    expect(DEMO_MODULES.map((m) => m.lessons.length)).toEqual([4, 5, 6, 5]);
    expect(new Set(lessons.map((l) => l.title)).size).toBe(lessons.length);
    expect(DEMO_COURSE.title).not.toBe('Robotics Fundamentals — SO-101 Programming'); // never collides with the existing course
    expect(DEMO_COURSE.title).toContain('SO-101');
  });

  it('every lesson has an objective and passes the server content validator', () => {
    for (const lesson of lessons) {
      expect(lesson.objective.length).toBeGreaterThan(10);
      expect(() => validateActivityContent('reading', { version: 1, blocks: lesson.blocks })).not.toThrow();
    }
  });

  it('has a theory quiz whose questions each have one valid answer and point at a lesson of their module', () => {
    const quiz = DEMO_MODULES[0].quiz!;
    expect(quiz.questions.length).toBeGreaterThanOrEqual(5);
    expect(new Set(quiz.questions.map((q) => q.code)).size).toBe(quiz.questions.length);
    for (const q of quiz.questions) { expect(q.options[q.answer]).toBeDefined(); expect(q.lesson).toBeLessThan(DEMO_MODULES[0].lessons.length); }
  });

  it('has an instructor-led physical demonstration lesson that students only watch, with objectives, expected behaviour, observations and a reflection', () => {
    const l = DEMO_MODULES[3].lessons.find((x) => x.title === 'Physical Robot Demonstration (instructor-led)')!;
    expect(l).toBeDefined();
    const text = JSON.stringify(l);
    for (const part of ['Learning objectives', 'Expected behaviour', 'Watch the instructor video', 'What to observe', 'Reflection']) expect(text).toContain(part);
    expect(text).toMatch(/You do not write, start, arm, connect or stop anything on the real robot/);
    expect(text).toMatch(/never authorises the real robot/);
    expect(text).toMatch(/STOP/);
    expect(text).not.toMatch(/\b(measured|COMPLETED)\b.*\b(was|were) (recorded|verified)\b/);   // no invented results
  });

  it('teaches only commands the platform supports', () => {
    const text = JSON.stringify([DEMO_MODULES, DEMO_PRACTICALS]);
    const used = new Set([...text.matchAll(/robot\.(\w+)\(/g)].map((m) => m[1]));
    expect([...used].sort()).toEqual(['close_gripper', 'home', 'move_joint', 'open_gripper', 'wait']);
    expect(text).not.toMatch(/move_joints|robot\.gripper\(|move_xyz|robot\.grasp|camera snapshot/);
  });

  it('never claims a simulation authorises the real robot, nor lets students run it', () => {
    const text = JSON.stringify(DEMO_MODULES);
    expect(text).toMatch(/never authorises the real robot/);
    expect(text).not.toMatch(/(you|students?) (can )?(start|arm|connect)s? the real robot\b(?!.*not)/i);
  });
});

describe('SO-101 demo course: practical assignments', () => {
  it('has two Blockly and two Python practicals, each with all required content', () => {
    expect(DEMO_PRACTICALS.filter((p) => p.language === 'blockly')).toHaveLength(2);
    expect(DEMO_PRACTICALS.filter((p) => p.language === 'python')).toHaveLength(2);
    expect(new Set(DEMO_PRACTICALS.map((p) => p.key)).size).toBe(4);
    expect(new Set(DEMO_PRACTICALS.map((p) => p.title)).size).toBe(4);
    for (const p of DEMO_PRACTICALS) {
      expect(p.title.length).toBeGreaterThan(5); expect(p.description.length).toBeGreaterThan(20); expect(p.instructions.length).toBeGreaterThan(100);
      expect(p.objectives.length).toBeGreaterThanOrEqual(3);
      expect(p.hints.length).toBeLessThanOrEqual(3);
      expect(p.hints.every((h) => h.length <= 1000)).toBe(true);
      expect(p.rubric.reduce((sum, c) => sum + c.maxPoints, 0)).toBe(10);
      expect(p.rubric.every((c) => c.title.endsWith('(proposed)'))).toBe(true);
      expect(p.submission).toEqual({ maxAttempts: 3, passScore: 60, grading: 'manual', attachments: false });
      expect(DEMO_MODULES[p.moduleIndex]).toBeDefined();
    }
  });

  it('every practical passes the same validators as the Assignment Editor API', () => {
    for (const p of DEMO_PRACTICALS) {
      const constraints = practicalConstraints(p);
      expect(constraints.language).toBe(p.language);
      expect(constraints.simulationCriteria).toEqual(p.simulationCriteria);
      expect(p.language === 'python' ? constraints.starterCode : constraints.starterWorkspace).toBeTruthy();
      expect(p.language === 'python' ? constraints.starterWorkspace : constraints.starterCode).toBeUndefined();
    }
    // the API validators reject content of the wrong kind, so the check above is not vacuous
    expect(() => practicalConstraintPatch('python', { simulationCriteria: { version: 1, finalPose: { shoulder_pan: { target: 200, tolerance: 3 } } } })).toThrow();
  });

  it('Blockly starters are valid workspaces that generate valid Python plans', () => {
    for (const p of DEMO_PRACTICALS.filter((x) => x.language === 'blockly')) {
      expect(starterWorkspaceProblem(p.starterWorkspace)).toBeNull();
      expect(() => validatePlan(planFrom(blocklyPython(p.starterWorkspace)))).not.toThrow();
    }
  });

  it('Python starters only use the supported API and produce a valid plan', () => {
    for (const p of DEMO_PRACTICALS.filter((x) => x.language === 'python')) {
      const executable = p.starterCode!.split('\n').filter((l) => /^robot\./.test(l)).join('\n'); // the def line and comments run no robot command
      expect(() => validatePlan(planFrom(executable))).not.toThrow();
    }
  });

  it('a starter alone never passes: the student has real work to do', () => {
    for (const p of DEMO_PRACTICALS) {
      const starter = p.language === 'blockly' ? blocklyPython(p.starterWorkspace) : p.starterCode!.split('\n').filter((l) => /^robot\./.test(l)).join('\n');
      expect(verdict(starter, p.simulationCriteria)).toBe('FAIL');
    }
  });

  it('every practical can be solved: a reference program passes its own criteria', () => {
    for (const p of DEMO_PRACTICALS.filter((x) => x.language === 'blockly')) {
      const python = blocklyPython((REF as Record<string, unknown>)[p.key]);
      expect(verdict(python, p.simulationCriteria)).toBe('PASS');
    }
    for (const p of DEMO_PRACTICALS.filter((x) => x.language === 'python')) expect(verdict(REF_PYTHON[p.key as keyof typeof REF_PYTHON], p.simulationCriteria)).toBe('PASS');
  });

  it('criteria discriminate: common wrong answers fail', () => {
    const joint = practical('python-joint-control').simulationCriteria;
    expect(verdict(REF_PYTHON['python-joint-control'].replace('robot.wait(1)\n', 'robot.wait(1)\nrobot.home()\n'), joint)).toBe('FAIL'); // returned home
    expect(verdict(REF_PYTHON['python-joint-control'].replace('30, 2', '10, 2'), joint)).toBe('FAIL'); // wrong angle
    const pick = practical('python-pick-and-place').simulationCriteria;
    expect(verdict(REF_PYTHON['python-pick-and-place'].replace(/robot\.close_gripper\(\)\nrobot\.home\(\)$/, 'robot.home()'), pick)).toBe('FAIL'); // ends with the gripper open
    expect(verdict(REF_PYTHON['python-pick-and-place'].replace(/\nrobot\.home\(\)$/, ''), pick)).toBe('FAIL'); // does not return home
  });

  it('a mock engine is never evaluated as PASS, even for the reference solution', () => {
    const p = practical('python-joint-control');
    const plan = planFrom(REF_PYTHON['python-joint-control']);
    expect(evaluatePythonRun({ state: 'COMPLETED', plan, simulation: { ...simulate(plan), engine: 'mock' }, criteria: p.simulationCriteria }).verdict).toBe('NOT_EVALUATED');
  });

  it('does not publish any reference solution to students', () => {
    const readable = JSON.stringify([DEMO_MODULES, DEMO_PRACTICALS]);
    for (const text of Object.values(REF_PYTHON)) for (const line of text.split('\n').filter((l) => /move_joint/.test(l))) expect(readable).not.toContain(line.replace(/"/g, '\\"'));
    expect(readable).not.toMatch(/move_joint\(\\"elbow_flex\\", -40/);
    for (const p of DEMO_PRACTICALS) expect(p.hints.join(' ')).not.toMatch(/\b(?:shoulder_pan|elbow_flex)\b.{0,12}\b30\b/);
  });
});

// ---- delivery (no database: an in-memory stand-in for the Prisma calls it uses) ----
function fakeDb(classrooms = ['cls-1']) {
  const assignments: Array<Record<string, any>> = [];
  const rubric: Array<Record<string, any>> = [];
  const deliveries: Array<Record<string, any>> = [];
  const db: DeliveryDb = {
    learning_classrooms: { findUnique: async ({ where }) => (classrooms.includes(where.id) ? { id: where.id } : null) },
    learning_assignments: { create: async ({ data }) => { const row = { id: `a-${assignments.length + 1}`, ...data }; assignments.push(row); return row; } },
    learning_rubric_criteria: { create: async ({ data }) => { rubric.push(data); return data; } },
    learning_classroom_assignments: {
      findFirst: async ({ where }) => { const hit = deliveries.find((d) => d.classroom_id === where.classroom_id && assignments.find((a) => a.id === d.assignment_id)?.title === where.learning_assignments.title && assignments.find((a) => a.id === d.assignment_id)?.classroom_authored); return hit ? { id: hit.id } : null; },
      create: async ({ data }) => { const row = { id: `d-${deliveries.length + 1}`, ...data }; deliveries.push(row); return row; },
    },
    $transaction: async (fn) => fn(db),
  };
  return { db, assignments, rubric, deliveries };
}
const LESSONS = DEMO_MODULES.map((_, i) => `lesson-${i}`);

describe('SO-101 demo delivery', () => {
  it('adds four DRAFT classroom assignments with rubric, template link and submission settings', async () => {
    const f = fakeDb();
    const result = await deliverPracticals(f.db, 'cls-1', DEMO_PRACTICALS, LESSONS, { 'blockly-wave': 'tpl-0', 'python-joint-control': 'tpl-1', 'python-pick-and-place': 'tpl-2' });
    expect(result.map((r) => r.created)).toEqual([true, true, true, true]);
    expect(f.deliveries).toHaveLength(4);
    expect(f.deliveries.every((d) => d.status === 'draft' && d.max_attempts === 3 && d.classroom_id === 'cls-1')).toBe(true);
    expect(f.assignments.every((a) => a.classroom_authored === true)).toBe(true);
    expect(f.rubric).toHaveLength(DEMO_PRACTICALS.reduce((n, p) => n + p.rubric.length, 0));
    expect(f.assignments.find((a) => a.title === practical('python-joint-control').title)!.constraints.templateId).toBe('tpl-1');
    expect(f.assignments.find((a) => a.title === practical('blockly-wave').title)!.constraints.starterWorkspace).toBeDefined();
    expect(f.assignments.find((a) => a.title === practical('blockly-wave').title)!.constraints.templateId).toBe('tpl-0');
    expect(f.assignments.map((a) => a.lesson_id)).toEqual(['lesson-1', 'lesson-1', 'lesson-2', 'lesson-3']);
  });

  it('is idempotent: a second run creates nothing', async () => {
    const f = fakeDb();
    await deliverPracticals(f.db, 'cls-1', DEMO_PRACTICALS, LESSONS, {});
    const again = await deliverPracticals(f.db, 'cls-1', DEMO_PRACTICALS, LESSONS, {});
    expect(again.map((r) => r.created)).toEqual([false, false, false, false]);
    expect([f.assignments.length, f.deliveries.length, f.rubric.length]).toEqual([4, 4, DEMO_PRACTICALS.reduce((n, p) => n + p.rubric.length, 0)]);
  });

  it('refuses an unknown classroom and writes nothing', async () => {
    const f = fakeDb();
    await expect(deliverPracticals(f.db, 'missing', DEMO_PRACTICALS, LESSONS, {})).rejects.toThrow('classroom does not exist');
    expect(f.assignments).toHaveLength(0);
  });
});
