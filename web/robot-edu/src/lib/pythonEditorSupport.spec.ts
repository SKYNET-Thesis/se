// @vitest-environment jsdom
import { acceptCompletion, closeCompletion, completionStatus, currentCompletions, moveCompletionSelection, selectedCompletion, startCompletion } from '@codemirror/autocomplete';
import { python } from '@codemirror/lang-python';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { highlightTree } from '@lezer/highlight';
import { afterEach, describe, expect, it } from 'vitest';
import reference from '../data/robotApiReference.json';
import { EDITOR_COLOURS, JOINT_NAMES, pythonHighlighting, pythonNameRanges, robotApiRanges, robotAutocomplete, ROBOT_API_NAMES, SYNTAX_COLOURS, vistaHighlightStyle } from './pythonEditorSupport';

const views: EditorView[] = [];
afterEach(() => { while (views.length) views.pop()!.destroy(); document.body.innerHTML = ''; });
function mount(doc: string, cursor = doc.length, extra = true) {
  const parent = document.createElement('div'); document.body.append(parent);
  const view = new EditorView({ parent, state: EditorState.create({ doc, selection: { anchor: cursor }, extensions: [python(), ...pythonHighlighting, ...(extra ? [robotAutocomplete] : [])] }) });
  views.push(view); ensureSyntaxTree(view.state, view.state.doc.length, 5000); return view;
}
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
const open = async (view: EditorView) => { startCompletion(view); for (let i = 0; i < 20 && completionStatus(view.state) !== 'active'; i += 1) await wait(); await wait(110); /* CodeMirror ignores accept/move for 75 ms after the list opens (accidental-press guard) */ return currentCompletions(view.state).map((c) => c.label); };
const type = (view: EditorView, text: string) => { const pos = view.state.selection.main.head; view.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, userEvent: 'input.type' }); };

describe('robot.* autocomplete', () => {
  it('offers exactly the commands the runtime supports after `robot.`, and nothing the runtime refuses', async () => {
    const view = mount('robot.'); const labels = await open(view);
    expect([...labels].sort()).toEqual(['close_gripper', 'home', 'move_joint', 'open_gripper', 'wait']);
    expect(labels.length).toBe(ROBOT_API_NAMES.length);
    for (const wrong of ['move_joints', 'gripper', 'jump', 'move_xyz']) expect(labels).not.toContain(wrong);
  });

  it('the list is the one verified file: every name, signature and parameter shown comes from robotApiReference.json', async () => {
    const view = mount('robot.'); await open(view);
    const details = Object.fromEntries(currentCompletions(view.state).map((c) => [c.label, c.detail]));
    for (const command of reference.commands) expect(`robot.${command.name}${details[command.name]}`).toBe(command.signature);
    expect(details.move_joint).toBe('(joint, degrees, duration_s=2.0)'); expect(details.home).toBe('()'); expect(details.wait).toBe('(seconds)');
    expect(details.open_gripper).toBe('(duration_s=1.0)'); expect(details.close_gripper).toBe('(duration_s=1.0)');
  });

  it('filters while typing: `robot.mo` offers move_joint only', async () => {
    const view = mount('robot.'); await open(view); type(view, 'mo'); await wait(100);
    expect(currentCompletions(view.state).map((c) => c.label)).toEqual(['move_joint']);
  });

  it('completing inserts the call once, never a second `robot.`, keeps the rest of the source, and places the cursor inside the brackets when arguments are expected', async () => {
    const view = mount('robot.home()\nrobot.mo\nrobot.wait(1)\n', 'robot.home()\nrobot.mo'.length); await open(view);
    expect(selectedCompletion(view.state)?.label).toBe('move_joint'); expect(acceptCompletion(view)).toBe(true);
    expect(view.state.doc.toString()).toBe('robot.home()\nrobot.move_joint()\nrobot.wait(1)\n');
    expect(view.state.selection.main.head).toBe('robot.home()\nrobot.move_joint('.length);
    expect(view.state.doc.toString().match(/robot\.robot/g)).toBeNull();
  });

  it('a command without arguments is completed to a closed call with the cursor after it; an existing bracket is not doubled', async () => {
    const a = mount('robot.ho'); await open(a); acceptCompletion(a); expect(a.state.doc.toString()).toBe('robot.home()'); expect(a.state.selection.main.head).toBe('robot.home()'.length);
    const b = mount('robot.mo(30)', 'robot.mo'.length); await open(b); acceptCompletion(b); expect(b.state.doc.toString()).toBe('robot.move_joint(30)');
  });

  it('keyboard: arrow keys move the selection, Enter/Tab accept it, Escape closes the list without changing the source', async () => {
    const view = mount('robot.'); await open(view);
    const first = selectedCompletion(view.state)!.label; moveCompletionSelection(true)(view); const second = selectedCompletion(view.state)!.label; expect(second).not.toBe(first);
    moveCompletionSelection(false)(view); expect(selectedCompletion(view.state)!.label).toBe(first);
    closeCompletion(view); expect(completionStatus(view.state)).toBe(null); expect(view.state.doc.toString()).toBe('robot.');
    await open(view); moveCompletionSelection(true)(view); const chosen = selectedCompletion(view.state)!.label; acceptCompletion(view); expect(view.state.doc.toString().startsWith(`robot.${chosen}`)).toBe(true);
  });

  it('shows the signature and a short description for the selected command', async () => {
    const view = mount('robot.'); await open(view);
    const move = currentCompletions(view.state).find((c) => c.label === 'move_joint')!;
    const info = (move.info as () => HTMLElement)();
    expect(info.textContent).toContain('Move one joint to a target angle'); expect(info.textContent).toContain('joint (str)'); expect(info.textContent).toContain('duration_s (int or float): 0.5 to 10 seconds (default 2)');
  });

  it('suggests the five real joint names, with their verified ranges, for the first argument of move_joint', async () => {
    const view = mount('robot.move_joint("'); const labels = await open(view);
    expect(labels).toEqual([...JOINT_NAMES]); expect(JOINT_NAMES).toEqual(['shoulder_pan', 'shoulder_lift', 'elbow_flex', 'wrist_flex', 'wrist_roll']);
    const ranges = Object.fromEntries(currentCompletions(view.state).map((c) => [c.label, c.detail]));
    expect(ranges.shoulder_pan).toBe('−90° … 90°'); expect(ranges.wrist_roll).toBe('−150° … 150°');
    type(view, 'wr'); await wait(100); acceptCompletion(view); expect(view.state.doc.toString()).toBe('robot.move_joint("wrist_flex');
  });

  it('inserts a quoted joint name when the student has not typed the quote yet', async () => {
    const view = mount('robot.move_joint('); await open(view); acceptCompletion(view);
    expect(view.state.doc.toString()).toBe('robot.move_joint("shoulder_pan"');
  });

  it('stays quiet everywhere else: no list for ordinary Python, other objects or the second argument', async () => {
    for (const doc of ['pri', 'for ', 'x = 1\nx.', 'other.', 'robot.move_joint("shoulder_pan", ', 'robot']) {
      const view = mount(doc); startCompletion(view); await wait(80);
      expect(currentCompletions(view.state), doc).toEqual([]);
    }
  });

  it('is only added to an editable editor: a read-only viewer has no autocomplete extension', () => {
    // PythonEditor adds `robotAutocomplete` only when !readOnly (see the component test).
    const view = mount('robot.', 6, false); startCompletion(view); expect(completionStatus(view.state)).toBe(null);
  });
});

describe('syntax highlighting', () => {
  const doc = '# Move robot\nfor i in range(3):\n    angle = 30.5\n    name = "shoulder_pan"\n    ok = True\n    robot.move_joint(name, angle)\n\ndef pick_and_place():\n    return None\n';
  function classes() {
    const state = mount(doc).state;
    // `syntaxTree` is the CURRENT, possibly incomplete parse: CodeMirror parses in time-boxed slices, so on a loaded runner the tail of the document
    // (`True`, `None`) may not be parsed yet. Ask for the complete tree; the editor itself re-decorates whenever the tree grows.
    const tree = ensureSyntaxTree(state, state.doc.length, 5000);
    if (!tree) throw new Error('the Python parse did not complete');
    expect(tree.length).toBe(state.doc.length); const out: Array<{ text: string; cls: string }> = [];
    highlightTree(tree, vistaHighlightStyle, (from, to, cls) => out.push({ text: state.sliceDoc(from, to), cls }));
    return out;
  }
  const classOf = (text: string) => classes().find((t) => t.text === text)?.cls;
  it('keywords, strings, numbers, comments and constants each get their own style, different from plain variables', () => {
    const kinds = { keyword: classOf('for'), keyword2: classOf('def'), ret: classOf('return'), string: classOf('"shoulder_pan"'), number: classOf('30.5'), comment: classOf('# Move robot'), bool: classOf('True'), none: classOf('None'), fn: classOf('pick_and_place') };
    for (const [name, cls] of Object.entries(kinds)) expect(cls, name).toBeTruthy();
    expect(new Set([kinds.keyword, kinds.string, kinds.number, kinds.comment]).size).toBe(4);
    expect(kinds.keyword).toBe(kinds.keyword2); expect(kinds.keyword).toBe(kinds.ret); expect(kinds.bool).toBe(kinds.none); expect(kinds.fn).not.toBe(kinds.keyword);
    expect(classOf('angle')).not.toBe(kinds.keyword);
  });
  it('the styles are real CSS rules with the intended colours', () => {
    const view = mount(doc); const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
    for (const colour of [SYNTAX_COLOURS.keyword, SYNTAX_COLOURS.string, SYNTAX_COLOURS.number, SYNTAX_COLOURS.comment, SYNTAX_COLOURS.text, SYNTAX_COLOURS.function, SYNTAX_COLOURS.operator]) expect(css.toLowerCase()).toContain(colour.toLowerCase());
    expect(view.dom.querySelectorAll('[class]').length).toBeGreaterThan(0);
  });
  it('colours follow what each token IS: keyword, function, variable, operator, string, number', () => {
    const kinds = { keyword: classOf('for'), call: classOf('range'), variable: classOf('angle'), operator: classOf('='), string: classOf('"shoulder_pan"'), number: classOf('30.5') };
    expect(new Set(Object.values(kinds)).size).toBe(Object.keys(kinds).length);
  });
  it('uses the published Bluloco Light palette, not a look-alike', () => {
    expect(EDITOR_COLOURS).toMatchObject({ background: '#F9F9F9', foreground: '#383A42' });
    expect(SYNTAX_COLOURS).toMatchObject({ comment: '#A0A1A7', keyword: '#0098DD', function: '#23974A', property: '#A05A48', string: '#C5A332', number: '#CE33C0', constant: '#823FF1', type: '#D52753', operator: '#7A82DA' });
  });
  it('colours self, UPPER_CASE constants and parameters from the parse tree', () => {
    const state = mount('LIMIT = 90\nclass Arm:\n    def move(self, angle):\n        return min(angle, LIMIT)\n# LIMIT self\n"LIMIT"\n').state;
    const named = pythonNameRanges(state, 0, state.doc.length).map((r) => `${r.kind}:${state.sliceDoc(r.from, r.to)}`);
    expect(named).toEqual(['constant:LIMIT', 'self:self', 'parameter:angle', 'constant:LIMIT']);
  });
});

describe('robot API highlighting', () => {
  it('marks `robot.<command>` for each real command and nothing else, from the parse tree', () => {
    const doc = 'robot.home()\nrobot.move_joint("shoulder_pan", 30)\nrobot.open_gripper()\nrobot.close_gripper()\nrobot.wait(1)\nrobot.jump()\nother.home()\nrobot = 1\n"robot.home()"\n# robot.wait(1)\n';
    const state = mount(doc).state;
    const marked = robotApiRanges(state, 0, state.doc.length).map((r) => state.sliceDoc(r.from, r.to));
    expect(marked).toEqual(['robot.home', 'robot.move_joint', 'robot.open_gripper', 'robot.close_gripper', 'robot.wait']);
  });
  it('is applied in the editor DOM without changing the source', () => {
    const doc = 'robot.home()\nrobot.wait(1)\n'; const view = mount(doc);
    const spans = [...view.dom.querySelectorAll('.cm-robot-api')].map((el) => el.textContent);
    expect(spans).toEqual(['robot.home', 'robot.wait']); expect(view.state.doc.toString()).toBe(doc);
  });
});
