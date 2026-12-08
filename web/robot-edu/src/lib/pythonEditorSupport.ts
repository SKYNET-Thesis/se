import { autocompletion, type Completion, type CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import type { Extension, EditorState, Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import reference from '../data/robotApiReference.json';

/**
 * Editing support for the Python editor: syntax colours, `robot.*` highlighting and `robot.*` autocomplete.
 * Everything here only helps the student type. It never runs Python, never changes the source and never talks to the robot.
 * The command list, signatures, parameter text and joint ranges all come from data/robotApiReference.json, the single file that
 * edge/ubuntu-agent/tests/test_robot_api_reference.py checks against the sandbox's Robot class and the plan validator.
 */

interface ReferenceCommand { name: string; signature: string; purpose: string; parameters: Array<{ name: string; type: string; allowed: string }> }
const COMMANDS = reference.commands as ReferenceCommand[];
export const ROBOT_API_NAMES: readonly string[] = COMMANDS.map((command) => command.name);
const API_SET = new Set(ROBOT_API_NAMES);
export const JOINT_NAMES: readonly string[] = Object.keys(reference.limits.joints);
const rangeLabel = ([min, max]: number[]) => `${min < 0 ? `−${-min}` : min}° … ${max}°`;

/** `robot.move_joint(joint, degrees, duration_s=2.0)` -> `(joint, degrees, duration_s=2.0)` */
const argumentsOf = (command: ReferenceCommand) => command.signature.slice(`robot.${command.name}`.length);

function infoNode(command: ReferenceCommand): HTMLElement {
  const root = document.createElement('div');
  root.className = 'cm-vista-info';
  const purpose = document.createElement('p'); purpose.textContent = command.purpose; root.append(purpose);
  if (command.parameters.length) {
    const list = document.createElement('ul');
    for (const parameter of command.parameters) {
      const item = document.createElement('li');
      const name = document.createElement('code'); name.textContent = parameter.name;
      item.append(name, ` (${parameter.type}): ${parameter.allowed}`);
      list.append(item);
    }
    root.append(list);
  }
  return root;
}

/** Inserts the call after `robot.` (never a second `robot.`): `name()`, with the cursor between the brackets when the command takes arguments. */
function applyCommand(command: ReferenceCommand) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const hasBracket = view.state.sliceDoc(to, to + 1) === '(';
    const text = hasBracket ? command.name : `${command.name}()`;
    const cursor = command.parameters.length && !hasBracket ? from + command.name.length + 1 : from + text.length;
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: hasBracket && command.parameters.length ? from + command.name.length + 1 : cursor }, userEvent: 'input.complete' });
  };
}

export const ROBOT_COMPLETIONS: Completion[] = COMMANDS.map((command, index) => ({
  label: command.name, type: 'function', detail: argumentsOf(command), info: () => infoNode(command), boost: COMMANDS.length - index, apply: applyCommand(command),
}));

export const JOINT_COMPLETIONS = (quoted: boolean): Completion[] => JOINT_NAMES.map((joint, index) => ({
  label: joint, type: 'constant', detail: rangeLabel((reference.limits.joints as Record<string, number[]>)[joint]!), boost: JOINT_NAMES.length - index,
  apply: quoted ? joint : `"${joint}"`,
}));

/** After `robot.`: the supported commands, filtered as the student types (`robot.mo` -> move_joint). Nothing is offered anywhere else. */
export const robotMemberSource: CompletionSource = (context: CompletionContext): CompletionResult | null => {
  const match = context.matchBefore(/\brobot\.\w*/);
  if (!match) return null;
  const from = match.from + 'robot.'.length;
  return { from, options: ROBOT_COMPLETIONS, validFor: /^\w*$/ };
};

/** First argument of `robot.move_joint(`: the five joint names with their verified ranges. */
export const jointNameSource: CompletionSource = (context: CompletionContext): CompletionResult | null => {
  const match = context.matchBefore(/\brobot\.move_joint\(\s*(["']?)\w*/);
  if (!match) return null;
  const quote = /\(\s*(["']?)/.exec(match.text)![1]!;
  const word = /\w*$/.exec(match.text)![0];
  return { from: context.pos - word.length, options: JOINT_COMPLETIONS(quote !== ''), validFor: /^\w*$/ };
};

export const robotAutocomplete: Extension = autocompletion({ override: [robotMemberSource, jointNameSource], activateOnTyping: true, icons: false, maxRenderedOptions: 8 });

/** Ranges of `robot.<supported command>` in [from, to): every one of them a real call target. Reads the Python parse tree; no regular expression over the source. */
export function robotApiRanges(state: EditorState, from: number, to: number): Array<{ from: number; to: number }> {
  const found: Array<{ from: number; to: number }> = [];
  syntaxTree(state).iterate({
    from, to,
    enter(node) {
      if (node.name !== 'MemberExpression') return;
      const object = node.node.firstChild; const property = node.node.lastChild;
      if (!object || !property || object.name !== 'VariableName' || property.name !== 'PropertyName') return;
      if (state.sliceDoc(object.from, object.to) !== 'robot' || !API_SET.has(state.sliceDoc(property.from, property.to))) return;
      found.push({ from: object.from, to: property.to });
    },
  });
  return found;
}

const robotMark = Decoration.mark({ class: 'cm-robot-api' });
const robotApiPlugin = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = this.build(view); }
  update(update: ViewUpdate) { if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = this.build(update.view); }
  build(view: EditorView) {
    const marks: Array<Range<Decoration>> = [];
    for (const { from, to } of view.visibleRanges) for (const range of robotApiRanges(view.state, from, to)) marks.push(robotMark.range(range.from, range.to));
    return Decoration.set(marks, true);
  }
}, { decorations: (plugin) => plugin.decorations });

/** Light, restrained palette for a white code area (each colour is at least 4.5:1 on white; studentEditor spec checks it). */
export const SYNTAX_COLOURS = {
  text: '#1f2933', keyword: '#6d28d9', constant: '#7e22ce', string: '#15803d', number: '#c2410c', comment: '#6b7280', function: '#1e5fae', robot: '#1d4ed8', meta: '#6b7280',
} as const;

export const vistaHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.moduleKeyword, tags.operatorKeyword], color: SYNTAX_COLOURS.keyword, fontWeight: '600' },
  { tag: [tags.bool, tags.null, tags.self], color: SYNTAX_COLOURS.constant, fontWeight: '600' },
  { tag: [tags.string, tags.special(tags.string)], color: SYNTAX_COLOURS.string },
  { tag: [tags.number, tags.integer, tags.float], color: SYNTAX_COLOURS.number },
  { tag: [tags.comment, tags.lineComment], color: SYNTAX_COLOURS.comment, fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.definition(tags.function(tags.variableName)), tags.className], color: SYNTAX_COLOURS.function },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: SYNTAX_COLOURS.text },
  { tag: [tags.variableName, tags.propertyName, tags.definition(tags.variableName)], color: SYNTAX_COLOURS.text },
  { tag: [tags.meta, tags.annotation], color: SYNTAX_COLOURS.meta },
]);

export const pythonSyntaxTheme = EditorView.theme({
  '.cm-robot-api': { color: SYNTAX_COLOURS.robot, fontWeight: '600' },
  '.cm-tooltip.cm-tooltip-autocomplete': { backgroundColor: '#ffffff', border: '1px solid #d8dde3', borderRadius: '8px', boxShadow: '0 8px 24px rgba(15,23,42,0.12)', overflow: 'hidden', maxWidth: 'min(22rem, calc(100vw - 1.5rem))' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'inherit', maxHeight: '13rem', maxWidth: '100%' },
  '.cm-tooltip-autocomplete > ul > li': { padding: '4px 10px', color: SYNTAX_COLOURS.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'rgba(38,70,160,0.18)', color: '#111827' },
  '.cm-completionLabel': { fontWeight: '600' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: SYNTAX_COLOURS.robot },
  '.cm-completionDetail': { color: '#4b5563', fontStyle: 'normal', marginLeft: '0.4em' },
  '.cm-tooltip.cm-completionInfo': { backgroundColor: '#ffffff', border: '1px solid #d8dde3', borderRadius: '8px', color: SYNTAX_COLOURS.text, padding: '8px 10px', maxWidth: '18rem', fontSize: '12px', lineHeight: '1.45' },
  // On a narrow screen the description would sit on top of the list itself; the signature in the list already shows the parameters.
  '@media (max-width: 640px)': { '.cm-tooltip.cm-completionInfo': { display: 'none' } },
  '.cm-vista-info p': { margin: '0' },
  '.cm-vista-info ul': { margin: '6px 0 0', paddingLeft: '16px' },
  '.cm-vista-info li': { margin: '2px 0' },
  '.cm-vista-info code': { fontFamily: 'inherit', fontWeight: '600', color: SYNTAX_COLOURS.robot },
}, { dark: false });

/** Highlighting for every use of the editor (read-only viewers included). */
export const pythonHighlighting: Extension[] = [syntaxHighlighting(vistaHighlightStyle), robotApiPlugin, pythonSyntaxTheme];
