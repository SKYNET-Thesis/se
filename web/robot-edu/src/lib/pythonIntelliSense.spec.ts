// @vitest-environment jsdom
import { closeCompletion, completionStatus, currentCompletions, startCompletion } from '@codemirror/autocomplete';
import { python } from '@codemirror/lang-python';
import { ensureSyntaxTree, syntaxTreeAvailable } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import reference from '../data/robotApiReference.json';
import { activeArgumentIndex, hoverAt, importedMembers, importedModules, INTELLISENSE_SOURCES, pythonDiagnostics, pythonIntelliSense, signatureAt, splitParameters, userClasses } from './pythonIntelliSense';

const views: EditorView[] = [];
afterEach(() => { while (views.length) views.pop()!.destroy(); document.body.innerHTML = ''; });
const state = (doc: string, cursor = doc.length) => { const s = EditorState.create({ doc, selection: { anchor: cursor }, extensions: [python(), pythonIntelliSense] }); ensureSyntaxTree(s, s.doc.length, 5000); return s; };
function mount(doc: string, cursor = doc.length) {
  const parent = document.createElement('div'); document.body.append(parent);
  const view = new EditorView({ parent, state: state(doc, cursor) }); views.push(view); ensureSyntaxTree(view.state, view.state.doc.length, 5000); return view;
}
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
const labels = async (doc: string) => {
  const view = mount(doc); startCompletion(view);
  for (let i = 0; i < 25 && completionStatus(view.state) !== 'active'; i += 1) await wait();
  await wait(20); const out = currentCompletions(view.state); closeCompletion(view); return out;
};
const names = (list: readonly { label: string }[]) => list.map((c) => c.label);

describe('completion', () => {
  it('robot. offers exactly the runtime commands and nothing else', async () => {
    expect(names(await labels('robot.')).sort()).toEqual(reference.commands.map((c) => c.name).sort());
  });
  it('joint names inside robot.move_joint(', async () => {
    expect(names(await labels('robot.move_joint("'))).toEqual(expect.arrayContaining(['shoulder_pan', 'wrist_roll']));
  });
  it('Python keywords and built-ins', async () => {
    const list = names(await labels('pri'));
    expect(list).toContain('print');
    expect(names(await labels('wh'))).toContain('while');
    expect(names(await labels('ran'))).toContain('range');
  });
  it('statement snippets replace the bare keyword at the start of a line only', async () => {
    const at = await labels('de');
    expect(at.filter((c) => c.label === 'def')).toHaveLength(1);
    expect(at.find((c) => c.label === 'def')!.detail).toBe('function');
    expect(names(await labels('x = de'))).not.toContain('forr');
  });
  it('user-defined variables, functions and classes', async () => {
    const list = names(await labels('speed = 30\ndef lift_arm(angle):\n    pass\nclass Arm:\n    pass\nsp'));
    expect(list).toContain('speed');
    expect(names(await labels('speed = 30\ndef lift_arm(angle):\n    pass\nclass Arm:\n    pass\nli'))).toContain('lift_arm');
    expect(names(await labels('class Arm:\n    pass\nAr'))).toContain('Arm');
  });
  it('import and module completion: standard library, with lerobot flagged as reference only', async () => {
    expect(names(await labels('import ma'))).toContain('math');
    expect(names(await labels('imp'))).toContain('import');
    const modules = await labels('import ler');
    expect(modules.find((c) => c.label === 'lerobot')!.detail).toBe('reference only');
    expect(names(await labels('from lerobot.'))).toContain('robots');
    expect(names(await labels('from math import sq'))).toContain('sqrt');
    expect(names(await labels('from lerobot.robots.so_follower import '))).toEqual(expect.arrayContaining(['SO101Follower', 'SOFollower']));
  });
  it('member completion after a dot: modules, typed variables, self, program classes', async () => {
    expect(names(await labels('import math\nmath.sq'))).toContain('sqrt');
    expect(names(await labels('import math as m\nm.'))).toContain('pi');
    expect(names(await labels('items = []\nitems.ap'))).toContain('append');
    expect(names(await labels('name = "arm"\nname.up'))).toContain('upper');
    const own = 'class Arm:\n    def __init__(self):\n        self.angle = 0\n    def lift(self, by):\n        pass\n    def show(self):\n        self.';
    expect(names(await labels(own)).sort()).toEqual(['angle', 'lift', 'show']);
    expect(names(await labels('class Arm:\n    def lift(self, by):\n        pass\na = Arm()\na.'))).toEqual(['lift']);
  });
  it('LeRobot members come from the package source and say they cannot run', async () => {
    const list = await labels('from lerobot.robots.so_follower import SO101Follower\nrobot2 = SO101Follower(config)\nrobot2.');
    expect(names(list)).toEqual(expect.arrayContaining(['connect', 'get_observation', 'send_action']));
    expect(names(list)).not.toContain('teleport'); // never invented
    const info = list.find((c) => c.label === 'connect')!.info as () => HTMLElement;
    expect(info().textContent).toContain('reference only');
    expect(INTELLISENSE_SOURCES.lerobotVersion).toMatch(/^\d+\.\d+\.\d+/);
  });
  it('an unknown object gets no invented members', async () => {
    expect(await labels('mystery.')).toEqual([]);
  });
  it('is quiet inside comments and strings', async () => {
    expect(await labels('# pri')).toEqual([]);
  });
});

describe('signature help', () => {
  it('robot.move_joint shows its signature and the active argument with its allowed values', () => {
    const info = signatureAt(state('robot.move_joint("elbow_flex", '))!;
    expect(info.label).toBe('robot.move_joint(joint, degrees, duration_s=2.0)');
    expect(info.parameters).toEqual(['joint', 'degrees', 'duration_s=2.0']);
    expect(info.active).toBe(1);
    expect(info.parameterDoc).toContain('degrees');
    expect(signatureAt(state('robot.move_joint('))!.active).toBe(0);
    expect(signatureAt(state('robot.move_joint("a", 1, '))!.active).toBe(2);
  });
  it('nested calls report the innermost call; commas in strings or brackets do not count', () => {
    expect(signatureAt(state('robot.move_joint("a", max(1, '))!.label.startsWith('max')).toBe(true);
    expect(signatureAt(state('robot.move_joint("a,b", (1, 2), '))!.active).toBe(2);
  });
  it('built-ins, standard library, program functions and LeRobot classes', () => {
    expect(signatureAt(state('print('))!.label.startsWith('print(')).toBe(true);
    expect(signatureAt(state('import math\nmath.sqrt('))!.label).toContain('math.sqrt(');
    expect(signatureAt(state('def lift(angle, speed=2):\n    pass\nlift('))!.parameters).toEqual(['angle', 'speed=2']);
    expect(signatureAt(state('from lerobot.robots.so_follower import SO101Follower\nSO101Follower('))!.note).toContain('reference only');
  });
  it('no signature outside a call or for an unknown callee', () => {
    expect(signatureAt(state('robot.home()'))).toBeNull();
    expect(signatureAt(state('mystery('))).toBeNull();
    expect(signatureAt(state('x = 1'))).toBeNull();
  });
  it('helpers split parameters and count arguments', () => {
    expect(splitParameters('(a, b=f(1, 2), *args) -> int')).toEqual(['a', 'b=f(1, 2)', '*args']);
    expect(activeArgumentIndex('1, [2, 3], "x,y", ')).toBe(3);
  });
});

describe('hover documentation', () => {
  it('documents robot.* commands, joints, built-ins, standard library and LeRobot classes', () => {
    const doc = 'import math\nrobot.move_joint("elbow_flex", 20, 2)\nprint(math.sqrt(4))\nfrom lerobot.robots.so_follower import SO101Follower';
    const at = (needle: string, inside = 0) => hoverAt(state(doc), doc.indexOf(needle) + inside)!;
    expect(at('move_joint', 2).title).toBe('robot.move_joint(joint, degrees, duration_s=2.0)');
    expect(at('elbow_flex', 2).lines[0]).toContain('−90'.replace('−', '-') + '° to 90°');
    expect(at('print', 1).lines.join(' ')).toContain('Available in Lab Runtime');
    expect(at('sqrt', 1).title).toContain('math.sqrt');
    expect(at('SO101Follower', 1).lines.join(' ')).toContain('reference only');
  });
  it('an unsupported robot method is flagged, not documented', () => {
    expect(hoverAt(state('robot.jump()'), 8)!.lines[0]).toContain('Unsupported API');
  });
});

describe('diagnostics', () => {
  it('syntax errors, unsupported robot methods and the lerobot import', () => {
    expect(pythonDiagnostics(state('robot.home()\nprint(1')).some((d) => d.severity === 'error')).toBe(true);
    const unsupported = pythonDiagnostics(state('robot.jump()'));
    expect(unsupported).toHaveLength(1); expect(unsupported[0]!.severity).toBe('error'); expect(unsupported[0]!.message).toContain('does not exist in the VISTA robot API');
    const le = pythonDiagnostics(state('import lerobot'));
    expect(le[0]!.message).toContain('not installed in Python Lab');
    expect(pythonDiagnostics(state('from lerobot.robots import Robot'))).toHaveLength(1);
  });
  it('robot calls are checked against the verified limits, literals only', () => {
    const messages = (code: string) => pythonDiagnostics(state(code)).map((d) => d.message);
    expect(messages('robot.move_joint("elbow", 10, 1)')[0]).toContain('Unknown joint "elbow"');
    expect(messages('robot.move_joint("elbow_flex", 120, 5)')[0]).toContain('elbow_flex degrees must be from -90 to 90');
    expect(messages('robot.move_joint("elbow_flex", 20, 99)')[0]).toContain('duration_s');
    expect(messages('robot.move_joint("elbow_flex")')[0]).toContain('needs 2 argument');
    expect(messages('robot.home(1)')[0]).toContain('takes at most 0');
    expect(messages('robot.wait(0)')[0]).toContain('seconds');
    expect(messages('robot.move_joint("wrist_roll", 140, 3)')).toEqual([]);
    expect(messages('a = 20\nrobot.move_joint("elbow_flex", a, 2)\nrobot.move_joint(joint="elbow_flex", degrees=-20, duration_s=2)')).toEqual([]);
    expect(messages('robot.move_joint("elbow_flex", 20, speed=2)')[0]).toContain('no parameter "speed"');
  });
  it('reports a name nothing defines, but never a name the program could have defined', () => {
    const undef = pythonDiagnostics(state('print(speeed)'));
    expect(undef).toHaveLength(1); expect(undef[0]!.severity).toBe('warning'); expect(undef[0]!.message).toContain('"speeed"');
    const ok = 'import math as m\nfrom time import sleep as nap\nLIMIT = 3\ndef f(a, b=2, *rest, **kw):\n    c = a + b\n    return [x * 2 for x in rest if x]\nclass A:\n    def go(self):\n        return self\nfor i, (p, q) in enumerate([(1, 2)]):\n    print(i, p, q, f(1), A().go(), m.pi, nap, LIMIT)\ntry:\n    pass\nexcept ValueError as err:\n    print(err)\nwith open("x") as fh:\n    pass\nfn = lambda t: t\nprint(fn(1), len([1]))';
    expect(pythonDiagnostics(state(ok))).toEqual([]);
    expect(pythonDiagnostics(state('from math import *\nprint(unknown)'))).toEqual([]);
  });
  it('a slow first parse never turns a valid program into a syntax error', () => {
    // CodeMirror gives the first parse of a new state ~20 ms; on a slow or busy machine that runs out and the state keeps a tree cut short, ending in an error node
    const valid = 'import math as m\nLIMIT = 3\ntry:\n    pass\nexcept ValueError as err:\n    print(err)\nwith open("x") as fh:\n    pass\nprint(m.pi, LIMIT)';
    const real = Date.now.bind(Date); let clock = 0;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => { clock += 8; return real() + clock; });
    let slow: EditorState;
    try { slow = EditorState.create({ doc: valid, selection: { anchor: valid.length }, extensions: [python(), pythonIntelliSense] }); } finally { spy.mockRestore(); }
    expect(syntaxTreeAvailable(slow, slow.doc.length)).toBe(false);          // the precondition: the state really holds a cut tree
    expect(pythonDiagnostics(slow)).toEqual([]);
    expect(userClasses(slow).size).toBe(0);
    // and a genuinely broken program is still reported, whatever the speed
    const broken = EditorState.create({ doc: 'def f(:\n    pass', extensions: [python(), pythonIntelliSense] });
    expect(pythonDiagnostics(broken).some((d) => d.source === 'syntax')).toBe(true);
  });
  it('imports: stdlib silent, third-party is information, lerobot is a warning', () => {
    expect(pythonDiagnostics(state('import math\nimport time\nfrom collections import deque\nprint(math, time, deque)'))).toEqual([]);
    const np = pythonDiagnostics(state('import numpy as np\nprint(np)'));
    expect(np).toHaveLength(1); expect(np[0]!.severity).toBe('info');
  });
  it('a valid program has no diagnostics', () => {
    expect(pythonDiagnostics(state('import math\nrobot.home()\nrobot.move_joint("elbow_flex", 20, 2)\nrobot.wait(1)\nprint(math.pi)'))).toEqual([]);
  });
});

describe('import tracking', () => {
  it('reads aliases and from-imports', () => {
    expect([...importedModules('import math as m, time\nimport os.path')]).toEqual([['m', 'math'], ['time', 'time'], ['os', 'os']]);
    expect(importedMembers('from math import sqrt as s, pi').get('s')).toEqual(['math', 'sqrt']);
  });
});

describe('editing is not disturbed', () => {
  it('typing and accepting a completion keeps the rest of the program', async () => {
    const view = mount('robot.home()\nrobot.');
    startCompletion(view); for (let i = 0; i < 25 && completionStatus(view.state) !== 'active'; i += 1) await wait();
    expect(view.state.doc.toString().startsWith('robot.home()\n')).toBe(true);
  });
});
