import { acceptCompletion, autocompletion, snippetCompletion, type Completion, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import { globalCompletion, localCompletionSource } from '@codemirror/lang-python';
import { ensureSyntaxTree, syntaxTree, syntaxTreeAvailable } from '@codemirror/language';
import { linter, type Diagnostic } from '@codemirror/lint';
import { Prec, StateField, type EditorState, type Extension } from '@codemirror/state';
import { EditorView, hoverTooltip, keymap, showTooltip, type Tooltip } from '@codemirror/view';
import lerobotReference from '../data/lerobotReference.json';
import robotReference from '../data/robotApiReference.json';
import stdlibReference from '../data/stdlibReference.json';
import { JOINT_NAMES, jointNameSource, ROBOT_API_NAMES, robotMemberSource } from './pythonEditorSupport';

/**
 * Python Lab IntelliSense: completion, hover, signature help and diagnostics for CodeMirror 6.
 *
 * Everything is STATIC. Student code is never executed, imported or sent anywhere to produce a suggestion: the editor reads its own syntax tree and three
 * generated, committed reference files:
 *   - robotApiReference.json  the `robot.*` API; edge/ubuntu-agent/tests/test_robot_api_reference.py checks it against the sandbox's Robot class.
 *   - stdlibReference.json    the Python standard library the sandbox runs on, read with `inspect` (scripts/gen_python_reference.py).
 *   - lerobotReference.json   LeRobot, read with `ast` from the package source. LeRobot is NOT installed in the sandbox: it is documentation only and every
 *                             LeRobot entry says so, and `import lerobot` gets a warning.
 */

type TreeNode = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>;

/**
 * The syntax tree of the WHOLE program. `syntaxTree(state)` is only what the editor has applied so far: CodeMirror gives the first parse of a new state about 20 ms, and
 * when that runs out (a slow or busy machine) the tree is cut there and ends in a zero-length error node, which looks like a syntax error on a valid line. The parser
 * finishes the rest in the background, but `state` keeps the cut tree until a transaction applies the new one; `ensureSyntaxTree` returns the finished tree directly.
 */
const PARSE_BUDGET_MS = 500;
const treeOf = (state: EditorState) => ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS) ?? syntaxTree(state);
interface Member { name: string; kind?: string; signature?: string; doc?: string }
interface StdModule { name: string; doc: string; members: Member[] }
interface LeClass { module: string; name: string; aliases: string[]; bases: string[]; doc: string; methods: Array<{ name: string; signature: string; doc: string; property: boolean }>; fields: Array<{ name: string; type: string }> }

const STD = stdlibReference as unknown as { python: string; modules: StdModule[]; builtins: Member[]; types: Record<string, Member[]>; stdlibNames: string[] };
const STDLIB_NAMES = new Set(stdlibReference.stdlibNames);
const STD_MODULES = new Map(STD.modules.map((module) => [module.name, module]));
const BUILTINS = new Map(STD.builtins.map((builtin) => [builtin.name, builtin]));
const LEROBOT = lerobotReference as unknown as { version: string; classes: LeClass[]; note: string };
const LE_CLASSES = new Map<string, LeClass>(LEROBOT.classes.flatMap((c) => [c.name, ...c.aliases].map((name) => [name, c] as const)));
const LE_MODULES = [...new Set(LEROBOT.classes.map((c) => c.module))].sort();
const LE_NOT_RUNNABLE = `LeRobot ${LEROBOT.version} — reference only. Not installed in Python Lab, it cannot run here.`;
const COMMANDS = robotReference.commands as unknown as Array<{ name: string; signature: string; purpose: string; parameters: Array<{ name: string; type: string; allowed: string }> }>;
const JOINT_LIMITS = robotReference.limits.joints as Record<string, number[]>;

export const INTELLISENSE_SOURCES = { pythonVersion: STD.python, lerobotVersion: LEROBOT.version, lerobotModules: LE_MODULES, stdlibModules: [...STD_MODULES.keys()] };

// ---------------------------------------------------------------------------------------------------------------- helpers
const text = (tag: string, className: string, content: string) => { const el = document.createElement(tag); el.className = className; el.textContent = content; return el; };
/** Where an API stands: `runtime` runs in Python Lab, `reference` is documentation only, `unsupported` is refused. Shown as the first line of every documentation popup. */
export type Availability = 'runtime' | 'reference' | 'unsupported';
export const AVAILABILITY_LABEL: Record<Availability, string> = { runtime: 'Available in Lab Runtime', reference: 'Reference only — not available in Lab Runtime', unsupported: 'Unsupported API' };
const infoOf = (...lines: Array<string | undefined>) => () => { const root = document.createElement('div'); root.className = 'cm-vista-info'; for (const line of lines) if (line) root.append(text('p', line.startsWith('Available in Lab Runtime') ? 'cm-vista-badge cm-vista-badge-runtime' : line.startsWith('Reference only') ? 'cm-vista-badge cm-vista-badge-reference' : '', line)); return root; };
const RT = AVAILABILITY_LABEL.runtime; const REF = AVAILABILITY_LABEL.reference;

/** Splits `(a, b=f(1, 2), *args) -> int` into its parameters, ignoring the commas inside brackets and strings. */
export function splitParameters(signature: string): string[] {
  const open = signature.indexOf('('); if (open < 0) return [];
  const parts: string[] = []; let depth = 0; let quote = ''; let current = '';
  for (let i = open + 1; i < signature.length; i += 1) {
    const c = signature[i]!;
    if (quote) { current += c; if (c === quote && signature[i - 1] !== '\\') quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; current += c; continue; }
    if ('([{'.includes(c)) depth += 1;
    if (')]}'.includes(c)) { if (depth === 0) break; depth -= 1; }
    if (c === ',' && depth === 0) { parts.push(current.trim()); current = ''; continue; }
    current += c;
  }
  if (current.trim()) parts.push(current.trim());
  return parts.filter((part) => part !== '/' && part !== '*');
}

/** How many top-level commas lie in `source`: the index of the argument the cursor is in. */
export function activeArgumentIndex(source: string): number {
  let depth = 0; let quote = ''; let index = 0;
  for (let i = 0; i < source.length; i += 1) {
    const c = source[i]!;
    if (quote) { if (c === quote && source[i - 1] !== '\\') quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if ('([{'.includes(c)) depth += 1;
    else if (')]}'.includes(c)) depth -= 1;
    else if (c === ',' && depth === 0) index += 1;
  }
  return index;
}

const inStringOrComment = (state: EditorState, pos: number) => { const name = treeOf(state).resolveInner(pos, -1).name; return name === 'String' || name === 'Comment' || name === 'FormatString' || name === 'ContinuedString'; };

/** `import math`, `import math as m`, `import a, b`: alias -> module. */
export function importedModules(source: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of source.split('\n')) {
    const match = /^\s*import\s+(.+?)\s*(?:#.*)?$/.exec(line);
    if (!match) continue;
    for (const item of match[1]!.split(',')) { const parts = /^\s*([\w.]+)(?:\s+as\s+(\w+))?\s*$/.exec(item); if (parts) map.set(parts[2] ?? parts[1]!.split('.')[0]!, parts[2] ? parts[1]! : parts[1]!.split('.')[0]!); }
  }
  return map;
}

/** Names brought in by `from math import sqrt as s`: local name -> [module, member]. */
export function importedMembers(source: string): Map<string, [string, string]> {
  const map = new Map<string, [string, string]>();
  for (const line of source.split('\n')) {
    const match = /^\s*from\s+([\w.]+)\s+import\s+([\w\s,]+?)\s*(?:#.*)?$/.exec(line);
    if (!match) continue;
    for (const item of match[2]!.split(',')) { const parts = /^\s*(\w+)(?:\s+as\s+(\w+))?\s*$/.exec(item); if (parts) map.set(parts[2] ?? parts[1]!, [match[1]!, parts[1]!]); }
  }
  return map;
}

const LITERAL_TYPES: Array<[RegExp, string]> = [[/^\s*["']|^\s*f["']|^\s*str\(/, 'str'], [/^\s*\[|^\s*list\(/, 'list'], [/^\s*\{[^:}]*:|^\s*dict\(/, 'dict'], [/^\s*\{|^\s*set\(/, 'set'], [/^\s*\(|^\s*tuple\(/, 'tuple'], [/^\s*-?\d+\.\d*|^\s*float\(/, 'float'], [/^\s*-?\d+\b|^\s*int\(/, 'int']];

/** The last simple assignment `name = <something>` before `pos`, as a class name (`Foo(...)`) or a built-in literal type. Pure text reading, nothing is run. */
export function inferVariable(source: string, name: string, pos: number): { kind: 'class' | 'type'; name: string } | null {
  const lines = source.slice(0, pos).split('\n'); const pattern = new RegExp(`^\\s*${name}\\s*(?::[^=]+)?=\\s*(.*)$`);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const match = pattern.exec(lines[i]!); if (!match || /^=/.test(match[1]!)) continue;
    const call = /^([A-Za-z_]\w*)\(/.exec(match[1]!.trim());
    if (call && !BUILTINS.has(call[1]!)) return { kind: 'class', name: call[1]! };
    for (const [regex, type] of LITERAL_TYPES) if (regex.test(match[1]!)) return { kind: 'type', name: type };
    return null;
  }
  return null;
}

interface UserClass { name: string; methods: Array<{ name: string; parameters: string }>; attributes: string[] }
/** Classes defined in the program, from the syntax tree: their methods and the attributes assigned to `self`. */
export function userClasses(state: EditorState): Map<string, UserClass> {
  const classes = new Map<string, UserClass>();
  treeOf(state).iterate({ enter(node) {
    if (node.name !== 'ClassDefinition') return;
    const name = node.node.getChild('VariableName'); if (!name) return;
    const body = state.sliceDoc(node.from, node.to);
    const methods = [...body.matchAll(/^[ \t]+def\s+(\w+)\s*\(([^)]*)\)/gm)].map((m) => ({ name: m[1]!, parameters: m[2]!.trim() }));
    const attributes = [...new Set([...body.matchAll(/\bself\.(\w+)\s*(?::[^=\n]+)?=(?!=)/g)].map((m) => m[1]!))];
    classes.set(state.sliceDoc(name.from, name.to), { name: state.sliceDoc(name.from, name.to), methods, attributes });
  } });
  return classes;
}

/** `def name(params)` of a function defined in the program. */
function userFunction(state: EditorState, name: string): string | null {
  let found: string | null = null;
  treeOf(state).iterate({ enter(node) {
    if (found || node.name !== 'FunctionDefinition') return;
    const id = node.node.getChild('VariableName'); const params = node.node.getChild('ParamList');
    if (id && params && state.sliceDoc(id.from, id.to) === name) found = state.sliceDoc(params.from, params.to);
  } });
  return found;
}

// ----------------------------------------------------------------------------------------------------------- completions
const tidy = (signature: string | undefined) => signature?.replace(/,\s*\/(?=[,)])/g, '').replace(/\(\/,\s*/, '(').replace(/,\s*\*(?=[,)])/g, ''); // positional-only / keyword-only markers are noise for students
const stdMemberCompletion = (module: string, m: Member): Completion => ({ label: m.name, type: m.kind === 'class' ? 'class' : m.kind === 'function' ? 'function' : 'constant', detail: tidy(m.signature) || undefined, info: infoOf(RT, m.doc, `${module} · Python ${STD.python} standard library`) });
const typeMethodCompletion = (type: string, m: Member): Completion => ({ label: m.name, type: 'method', detail: m.signature && m.signature !== '(...)' ? m.signature : '()', info: infoOf(RT, m.doc, `${type} method`) });
const leMethodCompletion = (c: LeClass, m: LeClass['methods'][number]): Completion => ({ label: m.name, type: m.property ? 'property' : 'method', detail: m.property ? '' : m.signature, info: infoOf(REF, m.doc, `${c.name} · ${LE_NOT_RUNNABLE}`) });
const leClassCompletion = (c: LeClass, name: string): Completion => ({ label: name, type: 'class', detail: `${c.module} · reference only`, info: infoOf(REF, c.doc, LE_NOT_RUNNABLE), boost: -2 });

function moduleCompletions(prefix: string): Completion[] {
  if (prefix === '') {
    return [
      ...[...STD_MODULES.values()].map((m): Completion => ({ label: m.name, type: 'namespace', detail: 'standard library', info: infoOf(RT, m.doc) })),
      { label: 'lerobot', type: 'namespace', detail: 'reference only', info: infoOf(REF, LE_NOT_RUNNABLE), boost: -2 },
    ];
  }
  if (!`${prefix}.`.startsWith('lerobot.') && prefix !== 'lerobot') return [];
  const seen = new Set<string>();
  for (const module of LE_MODULES) if (module.startsWith(`${prefix}.`)) seen.add(module.slice(prefix.length + 1).split('.')[0]!);
  return [...seen].map((label): Completion => ({ label, type: 'namespace', detail: 'lerobot · reference only', info: infoOf(REF, LE_NOT_RUNNABLE), boost: -2 }));
}

/** `import ma|`, `from lerobot.ro|`, `from math import sq|`. */
export const importSource: CompletionSource = (context) => {
  const line = context.state.doc.lineAt(context.pos); const before = line.text.slice(0, context.pos - line.from);
  const members = /^\s*from\s+([\w.]+)\s+import\s+(?:[\w\s,]*,\s*)?(\w*)$/.exec(before);
  if (members) {
    const [, module, word] = members; const from = context.pos - word!.length;
    const std = STD_MODULES.get(module!);
    if (std) return { from, options: std.members.map((m) => stdMemberCompletion(std.name, m)), validFor: /^\w*$/ };
    const classes = LEROBOT.classes.filter((c) => c.module === module);
    if (classes.length) return { from, options: classes.flatMap((c) => [c.name, ...c.aliases].map((name) => leClassCompletion(c, name))), validFor: /^\w*$/ };
    return null;
  }
  const modules = /^\s*(?:import\s+(?:[\w.\s]*,\s*)?|from\s+)([\w.]*)$/.exec(before);
  if (!modules) return null;
  const path = modules[1]!; const dot = path.lastIndexOf('.');
  const options = moduleCompletions(dot < 0 ? '' : path.slice(0, dot));
  return options.length ? { from: context.pos - (path.length - dot - 1), options, validFor: /^\w*$/ } : null;
};

/** `value.|`: members of an imported module, of a built-in-typed variable, of `self`, of a program-defined class instance or of a LeRobot class (reference only). */
export const memberSource: CompletionSource = (context) => {
  const match = context.matchBefore(/\b[A-Za-z_]\w*\.\w*$/); if (!match) return null;
  if (inStringOrComment(context.state, context.pos)) return null;
  const dot = match.text.indexOf('.'); const object = match.text.slice(0, dot); const from = match.from + dot + 1;
  if (object === 'robot') return null; // robotMemberSource owns it
  const source = context.state.doc.toString(); const done = (options: Completion[]): CompletionResult | null => (options.length ? { from, options, validFor: /^\w*$/ } : null);

  const modules = importedModules(source); const module = modules.get(object);
  if (module && STD_MODULES.has(module)) return done(STD_MODULES.get(module)!.members.map((m) => stdMemberCompletion(module, m)));
  if (module === 'lerobot') return done(moduleCompletions('lerobot'));

  const classes = userClasses(context.state);
  if (object === 'self') {
    let owner: UserClass | undefined; let at: TreeNode | null = treeOf(context.state).resolveInner(context.pos, -1);
    while (at && at.name !== 'ClassDefinition') at = at.parent;
    const id = at?.getChild('VariableName'); if (id) owner = classes.get(context.state.sliceDoc(id.from, id.to));
    if (owner) return done([...owner.methods.filter((m) => m.name !== '__init__').map((m): Completion => ({ label: m.name, type: 'method', detail: `(${m.parameters.replace(/^self,?\s*/, '')})` })), ...owner.attributes.map((a): Completion => ({ label: a, type: 'property' }))]);
    return null;
  }
  if (classes.has(object)) { const c = classes.get(object)!; return done(c.methods.filter((m) => m.name !== '__init__').map((m): Completion => ({ label: m.name, type: 'method', detail: `(${m.parameters.replace(/^self,?\s*/, '')})` }))); }
  const le = LE_CLASSES.get(object); if (le) return done(le.methods.filter((m) => m.name !== '__init__').map((m) => leMethodCompletion(le, m)));

  const inferred = inferVariable(source, object, match.from);
  if (inferred?.kind === 'class') {
    const own = classes.get(inferred.name);
    if (own) return done([...own.methods.filter((m) => m.name !== '__init__').map((m): Completion => ({ label: m.name, type: 'method', detail: `(${m.parameters.replace(/^self,?\s*/, '')})` })), ...own.attributes.map((a): Completion => ({ label: a, type: 'property' }))]);
    const leClass = LE_CLASSES.get(inferred.name); if (leClass) return done([...leClass.methods.filter((m) => m.name !== '__init__').map((m) => leMethodCompletion(leClass, m)), ...leClass.fields.map((f): Completion => ({ label: f.name, type: 'property', detail: f.type, info: infoOf(REF, LE_NOT_RUNNABLE) }))]);
    const std = importedMembers(source).get(inferred.name); const stdModule = std && STD_MODULES.get(std[0]);
    return stdModule ? done(stdModule.members.filter((m) => m.kind === 'function').map((m) => stdMemberCompletion(stdModule.name, m))) : null;
  }
  if (inferred?.kind === 'type') return done((STD.types[inferred.name] ?? []).map((m) => typeMethodCompletion(inferred.name, m)));
  return null;
};

/** Statement templates, offered only where a statement can start. They replace the bare keyword of the same name. */
export const SNIPPETS: Completion[] = [
  snippetCompletion('import ${module}', { label: 'import', detail: 'import a module', type: 'keyword', boost: 4 }),
  snippetCompletion('from ${module} import ${name}', { label: 'from', detail: 'from … import …', type: 'keyword', boost: 3 }),
  snippetCompletion('def ${name}(${params}):\n\t${pass}', { label: 'def', detail: 'function', type: 'keyword', boost: 3 }),
  snippetCompletion('class ${Name}:\n\tdef __init__(self${, params}):\n\t\t${pass}', { label: 'class', detail: 'class', type: 'keyword', boost: 3 }),
  snippetCompletion('if ${condition}:\n\t${pass}', { label: 'if', detail: 'if block', type: 'keyword', boost: 3 }),
  snippetCompletion('elif ${condition}:\n\t${pass}', { label: 'elif', detail: 'elif block', type: 'keyword', boost: 2 }),
  snippetCompletion('else:\n\t${pass}', { label: 'else', detail: 'else block', type: 'keyword', boost: 2 }),
  snippetCompletion('for ${item} in ${items}:\n\t${pass}', { label: 'for', detail: 'for loop', type: 'keyword', boost: 3 }),
  snippetCompletion('for ${i} in range(${count}):\n\t${pass}', { label: 'forr', detail: 'for … in range()', type: 'keyword', boost: 3 }),
  snippetCompletion('while ${condition}:\n\t${pass}', { label: 'while', detail: 'while loop', type: 'keyword', boost: 3 }),
  snippetCompletion('try:\n\t${pass}\nexcept ${Exception} as ${error}:\n\t${print(error)}', { label: 'try', detail: 'try / except', type: 'keyword', boost: 3 }),
  snippetCompletion('with ${expression} as ${name}:\n\t${pass}', { label: 'with', detail: 'with block', type: 'keyword', boost: 1 }),
  snippetCompletion('if __name__ == "__main__":\n\t${main()}', { label: 'ifmain', detail: 'main guard', type: 'keyword', boost: 1 }),
];
const SNIPPET_KEYWORDS = new Set(SNIPPETS.map((s) => s.label).filter((label) => label !== 'forr' && label !== 'ifmain'));

export const snippetSource: CompletionSource = (context) => {
  const word = context.matchBefore(/\w*/); if (!word || (word.from === word.to && !context.explicit)) return null;
  if (inStringOrComment(context.state, context.pos)) return null;
  const line = context.state.doc.lineAt(context.pos);
  if (!/^\s*\w*$/.test(line.text.slice(0, context.pos - line.from))) return null;
  return { from: word.from, options: SNIPPETS, validFor: /^\w*$/ };
};

/** Python keywords, built-ins and the names of the program's own scope (variables, functions, classes, parameters), from @codemirror/lang-python. */
const languageSource: CompletionSource = async (context) => {
  if (context.matchBefore(/\.\s*\w*$/)) return null; // after a dot only real members are offered: never the whole built-in list for an unknown object
  if (inStringOrComment(context.state, context.pos)) return null;
  const local = await localCompletionSource(context);
  const global = await globalCompletion(context);
  if (!local && !global) return null;
  const options = [...(local?.options ?? []), ...(global?.options ?? []).filter((o) => !(o.type === 'keyword' && SNIPPET_KEYWORDS.has(o.label)))];
  const withDoc = options.map((o): Completion => { const b = BUILTINS.get(o.label); return b && !o.info && (o.type === 'function' || o.type === 'class' || o.type === 'type') ? { ...o, detail: o.detail ?? b.signature, info: infoOf(RT, b.doc, 'Python built-in') } : o; });
  return { from: (local ?? global)!.from, options: withDoc, validFor: /^[\w$]*$/ };
};

export const pythonCompletionSources: CompletionSource[] = [robotMemberSource, jointNameSource, importSource, memberSource, snippetSource, languageSource];

// --------------------------------------------------------------------------------------------------------- signature help
export interface SignatureInfo { label: string; parameters: string[]; active: number; doc?: string; note?: string; parameterDoc?: string }

function describeCallee(state: EditorState, callee: string): { signature: string; doc?: string; note?: string; parameterDocs?: string[] } | null {
  if (callee.startsWith('robot.')) {
    const command = COMMANDS.find((c) => `robot.${c.name}` === callee); if (!command) return null;
    return { signature: command.signature, doc: command.purpose, parameterDocs: command.parameters.map((p) => `${p.name} (${p.type}): ${p.allowed}`) };
  }
  const source = state.doc.toString();
  const dot = callee.indexOf('.');
  if (dot > 0 && callee.indexOf('.', dot + 1) < 0) {
    const [object, name] = [callee.slice(0, dot), callee.slice(dot + 1)];
    const module = importedModules(source).get(object); const member = module ? STD_MODULES.get(module)?.members.find((m) => m.name === name) : undefined;
    if (member?.signature) return { signature: `${callee}${member.signature}`, doc: member.doc, note: `${module} · Python ${STD.python} standard library` };
    const le = LE_CLASSES.get(object); const method = le?.methods.find((m) => m.name === name);
    if (le && method) return { signature: `${callee}${method.signature}`, doc: method.doc, note: LE_NOT_RUNNABLE };
    const inferred = inferVariable(source, object, state.selection.main.head);
    if (inferred?.kind === 'type') { const m = STD.types[inferred.name]?.find((t) => t.name === name); if (m) return { signature: `${callee}${m.signature && m.signature !== '(...)' ? m.signature : '()'}`, doc: m.doc, note: `${inferred.name} method` }; }
    if (inferred?.kind === 'class') { const leClass = LE_CLASSES.get(inferred.name); const m = leClass?.methods.find((x) => x.name === name); if (leClass && m) return { signature: `${callee}${m.signature}`, doc: m.doc, note: LE_NOT_RUNNABLE }; }
    return null;
  }
  const local = userFunction(state, callee); if (local) return { signature: `${callee}${local}`, note: 'defined in your program' };
  const imported = importedMembers(source).get(callee); const importedMember = imported && STD_MODULES.get(imported[0])?.members.find((m) => m.name === imported[1]);
  if (importedMember?.signature) return { signature: `${callee}${importedMember.signature}`, doc: importedMember.doc, note: `${imported![0]} · standard library` };
  const le = LE_CLASSES.get(callee); const init = le?.methods.find((m) => m.name === '__init__'); if (le && init) return { signature: `${callee}${init.signature}`, doc: le.doc, note: LE_NOT_RUNNABLE };
  const builtin = BUILTINS.get(callee); if (builtin?.signature) return { signature: `${callee}${builtin.signature}`, doc: builtin.doc, note: 'Python built-in' };
  return null;
}

/** The call the cursor is inside, e.g. `robot.move_joint("elbow_flex", |` -> signature with argument 2 active. */
export function signatureAt(state: EditorState): SignatureInfo | null {
  const pos = state.selection.main.head; let node: TreeNode | null = treeOf(state).resolveInner(pos, -1);
  for (let hops = 0; node && hops < 40; hops += 1, node = node.parent) {
    if (node.name !== 'ArgList') continue;
    const closed = state.sliceDoc(node.to - 1, node.to) === ')';
    if (pos <= node.from || (closed && pos >= node.to)) continue;
    const callee = node.prevSibling; if (!callee) continue;
    const info = describeCallee(state, state.sliceDoc(callee.from, callee.to).replace(/\s+/g, '')); if (!info) continue;
    const parameters = splitParameters(info.signature); const active = activeArgumentIndex(state.sliceDoc(node.from + 1, pos));
    return { label: info.signature, parameters, active, doc: info.doc, note: info.note, parameterDoc: info.parameterDocs?.[Math.min(active, (info.parameterDocs.length || 1) - 1)] };
  }
  return null;
}

function signatureDom(info: SignatureInfo): HTMLElement {
  const root = document.createElement('div'); root.className = 'cm-vista-signature'; root.setAttribute('data-testid', 'python-signature-help');
  const head = document.createElement('code'); const open = info.label.indexOf('('); const name = info.label.slice(0, open);
  head.append(name, '(');
  info.parameters.forEach((parameter, index) => { if (index) head.append(', '); const span = text('span', index === info.active ? 'cm-vista-signature-active' : '', parameter); head.append(span); });
  head.append(info.label.slice(info.label.lastIndexOf(')')));
  root.append(head);
  if (info.parameterDoc) root.append(text('p', 'cm-vista-signature-param', info.parameterDoc));
  if (info.doc) root.append(text('p', 'cm-vista-signature-doc', info.doc));
  if (info.note) root.append(text('p', 'cm-vista-signature-note', info.note));
  return root;
}

const signatureField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, transaction) {
    if (!transaction.docChanged && !transaction.selection) return value;
    const info = signatureAt(transaction.state); if (!info) return null;
    return { pos: transaction.state.selection.main.head, above: true, strictSide: false, arrow: false, create: () => ({ dom: signatureDom(info) }) };
  },
  provide: (field) => showTooltip.from(field),
});

// ------------------------------------------------------------------------------------------------------------------ hover
const lines = (...parts: Array<string | undefined>) => parts.filter(Boolean) as string[];
function hoverDom(title: string, ...rest: string[]): HTMLElement {
  const root = document.createElement('div'); root.className = 'cm-vista-hover'; root.setAttribute('data-testid', 'python-hover');
  root.append(text('code', 'cm-vista-hover-title', title)); for (const line of rest) root.append(text('p', '', line)); return root;
}

export function hoverAt(state: EditorState, pos: number): { from: number; to: number; title: string; lines: string[] } | null {
  const word = state.wordAt(pos); if (!word) return null;
  const name = state.sliceDoc(word.from, word.to);
  if (inStringOrComment(state, pos)) {
    const joint = JOINT_NAMES.includes(name) ? JOINT_LIMITS[name] : null;
    return joint ? { from: word.from, to: word.to, title: `joint "${name}"`, lines: [`Allowed range: ${joint[0]}° to ${joint[1]}°. A value outside it is rejected, never clamped.`] } : null;
  }
  const before = state.sliceDoc(Math.max(0, word.from - 80), word.from); const member = /([A-Za-z_]\w*)\.$/.exec(before);
  if (member) {
    const object = member[1]!;
    if (object === 'robot') {
      const command = COMMANDS.find((c) => c.name === name);
      if (command) return { from: word.from, to: word.to, title: command.signature, lines: lines(command.purpose, ...command.parameters.map((p) => `${p.name} (${p.type}): ${p.allowed}`), `${RT} (VISTA robot API).`) };
      return ROBOT_API_NAMES.includes(name) ? null : { from: word.from, to: word.to, title: `robot.${name}`, lines: [`Unsupported API: not supported by the VISTA robot API. Supported: ${ROBOT_API_NAMES.join(', ')}.`] };
    }
    const source = state.doc.toString(); const module = importedModules(source).get(object); const std = module ? STD_MODULES.get(module)?.members.find((m) => m.name === name) : undefined;
    if (std) return { from: word.from, to: word.to, title: `${module}.${name}${std.signature ?? ''}`, lines: lines(std.doc, `${RT} · Python ${STD.python} standard library.`) };
    const le = LE_CLASSES.get(object)?.methods.find((m) => m.name === name);
    if (le) return { from: word.from, to: word.to, title: `${object}.${name}${le.signature}`, lines: lines(le.doc, LE_NOT_RUNNABLE) };
    return null;
  }
  const leClass = LE_CLASSES.get(name);
  if (leClass) return { from: word.from, to: word.to, title: `class ${name}(${leClass.bases.join(', ')})`, lines: lines(leClass.doc, `from ${leClass.module} import ${name}`, LE_NOT_RUNNABLE) };
  const imported = importedMembers(state.doc.toString()).get(name); const importedMember = imported && STD_MODULES.get(imported[0])?.members.find((m) => m.name === imported[1]);
  if (importedMember) return { from: word.from, to: word.to, title: `${imported![0]}.${importedMember.name}${importedMember.signature ?? ''}`, lines: lines(importedMember.doc, `${RT} · standard library.`) };
  if (name === 'robot') return { from: word.from, to: word.to, title: 'robot', lines: ['The VISTA robot object: provided by Python Lab, no import needed. Commands: ' + ROBOT_API_NAMES.join(', ') + '.'] };
  const local = userFunction(state, name); if (local) return { from: word.from, to: word.to, title: `def ${name}${local}`, lines: ['Defined in your program.'] };
  const builtin = BUILTINS.get(name); if (builtin) return { from: word.from, to: word.to, title: `${name}${builtin.signature ?? ''}`, lines: lines(builtin.doc, `${RT} · Python built-in.`) };
  return null;
}

const hover = hoverTooltip((view, pos) => {
  const found = hoverAt(view.state, pos); if (!found) return null;
  return { pos: found.from, end: found.to, above: true, create: () => ({ dom: hoverDom(found.title, ...found.lines) }) };
}, { hoverTime: 350 });

// ------------------------------------------------------------------------------------------------------------ diagnostics
const KEYWORDISH = new Set(['self', 'cls', 'robot', '__name__', '__file__', '__doc__', 'print']);
/** Every name the program binds ANYWHERE (assignment targets, parameters, def/class, for/as targets, imports, keyword arguments, walrus). Deliberately scope-blind and over-inclusive:
 *  a name is only reported as undefined when nothing in the whole program could have defined it, so static analysis never invents an error. */
export function boundNames(source: string): Set<string> {
  const names = new Set<string>(); const add = (chunk: string) => { for (const m of chunk.matchAll(/[A-Za-z_]\w*/g)) names.add(m[0]); };
  for (const m of source.matchAll(/^[ \t]*(?:async\s+)?def\s+(\w+)\s*\(([^)]*)\)/gm)) { names.add(m[1]!); add(m[2]!.replace(/=[^,]*/g, '')); }
  for (const m of source.matchAll(/\blambda\s*([^:]*):/g)) add(m[1]!.replace(/=[^,]*/g, ''));
  for (const m of source.matchAll(/^[ \t]*class\s+(\w+)/gm)) names.add(m[1]!);
  for (const m of source.matchAll(/\bfor\s+([^:\n]+?)\s+in\b/g)) add(m[1]!);
  for (const m of source.matchAll(/\bas\s+(\w+)/g)) names.add(m[1]!);
  for (const m of source.matchAll(/^[ \t]*(?:import|from)\s+[^\n]*$/gm)) add(m[0].replace(/^[ \t]*from\s+[\w.]+\s+import/, '').replace(/^[ \t]*import/, ''));
  for (const m of source.matchAll(/^[ \t]*([^\n=()#]*?)\s*(?::[^=\n]+)?(?:[-+*/%&|^@]|\/\/|\*\*|>>|<<)?=(?!=)/gm)) add(m[1]!);
  for (const m of source.matchAll(/\b(\w+)\s*(?::=|=(?!=))/g)) names.add(m[1]!);
  for (const m of source.matchAll(/^[ \t]*(?:global|nonlocal)\s+([^\n#]+)/gm)) add(m[1]!);
  return names;
}

type ArgNode = { text: string; keyword?: string; from: number; to: number };
function callArguments(state: EditorState, list: { from: number; to: number }): ArgNode[] {
  const inner = state.sliceDoc(list.from + 1, state.sliceDoc(list.to - 1, list.to) === ')' ? list.to - 1 : list.to); const out: ArgNode[] = [];
  let depth = 0; let quote = ''; let start = 0;
  const push = (end: number) => { const raw = inner.slice(start, end); if (!raw.trim()) return; const lead = raw.length - raw.trimStart().length; const body = raw.trim(); const kw = /^([A-Za-z_]\w*)\s*=(?!=)\s*([\s\S]*)$/.exec(body);
    out.push({ text: kw ? kw[2]! : body, keyword: kw?.[1], from: list.from + 1 + start + lead, to: list.from + 1 + start + lead + body.length }); };
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i]!;
    if (quote) { if (c === quote && inner[i - 1] !== '\\') quote = ''; continue; }
    if (c === '"' || c === "'") quote = c; else if ('([{'.includes(c)) depth += 1; else if (')]}'.includes(c)) depth -= 1; else if (c === ',' && depth === 0) { push(i); start = i + 1; }
  }
  push(inner.length); return out;
}
const numberLiteral = (value: string): number | null => (/^[-+]?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : null);
const stringLiteral = (value: string): string | null => { const m = /^(["'])([^"'\\]*)\1$/.exec(value.trim()); return m ? m[2]! : null; };

/** Checks a `robot.*` call against the verified API: argument count and names, joint name, and literal values against the documented limits. Only literals are judged. */
function robotCallDiagnostics(state: EditorState, command: string, list: { from: number; to: number }): Diagnostic[] {
  const spec = COMMANDS.find((c) => c.name === command); if (!spec) return [];
  const found: Diagnostic[] = []; const args = callArguments(state, list); const names = spec.parameters.map((p) => p.name);
  const required = command === 'move_joint' ? 2 : command === 'wait' ? 1 : 0;
  const bad = (arg: { from: number; to: number }, message: string, severity: Diagnostic['severity'] = 'error') => found.push({ from: arg.from, to: Math.max(arg.to, arg.from + 1), severity, message, source: 'VISTA robot API' });
  if (args.length > names.length) bad(args[names.length]!, `robot.${command}() takes at most ${names.length} argument${names.length === 1 ? '' : 's'}: ${spec.signature}`);
  else if (args.length < required) found.push({ from: list.from, to: list.to, severity: 'error', message: `robot.${command}() needs ${required} argument${required === 1 ? '' : 's'}: ${spec.signature}`, source: 'VISTA robot API' });
  const byName = new Map<string, ArgNode>(); args.forEach((arg, index) => { const name = arg.keyword ?? names[index]; if (arg.keyword && !names.includes(arg.keyword)) bad(arg, `robot.${command}() has no parameter "${arg.keyword}". Parameters: ${names.join(', ')}.`); else if (name) byName.set(name, arg); });
  const range = (arg: ArgNode | undefined, min: number, max: number, label: string, exclusiveMin = false) => { const n = arg ? numberLiteral(arg.text) : null; if (arg && n !== null && (exclusiveMin ? n <= min : n < min) || arg && n !== null && n > max) bad(arg!, `${label} must be ${exclusiveMin ? 'more than' : 'from'} ${min}${exclusiveMin ? '' : ` to ${max}`}${exclusiveMin ? ` up to ${max}` : ''}. A value outside the limit is rejected, never clamped.`); };
  if (command === 'move_joint') {
    const joint = byName.get('joint'); const name = joint ? stringLiteral(joint.text) : null;
    if (joint && name !== null && !JOINT_NAMES.includes(name)) bad(joint, `Unknown joint "${name}". Joints: ${JOINT_NAMES.join(', ')}.`);
    const limits = name !== null ? JOINT_LIMITS[name] : undefined; if (limits) range(byName.get('degrees'), limits[0]!, limits[1]!, `${name} degrees`);
    range(byName.get('duration_s'), 0.5, 10, 'duration_s');
  } else if (command === 'open_gripper' || command === 'close_gripper') range(byName.get('duration_s'), 0.5, 10, 'duration_s');
  else if (command === 'wait') range(byName.get('seconds'), 0, 30, 'seconds', true);
  return found;
}

/** Syntax errors (error), unsupported/mis-called `robot.*` (error/warning), names nothing defines (warning), imports the sandbox cannot satisfy (warning/information).
 *  Parse tree + the reference files only; nothing is executed and there are no guesses: when information is missing, nothing is reported. */
export function pythonDiagnostics(state: EditorState): Diagnostic[] {
  const found: Diagnostic[] = []; const end = state.doc.length; const source = state.doc.toString();
  if (!syntaxTreeAvailable(state, end) && !ensureSyntaxTree(state, end, PARSE_BUDGET_MS)) return found;   // no complete tree yet: report nothing rather than a guess
  const star = /^\s*from\s+\S+\s+import\s+\*/m.test(source); const bound = boundNames(source);
  treeOf(state).iterate({ enter(node) {
    if (found.length >= 40) return false;
    if (node.type.isError) {
      const from = Math.min(node.from, Math.max(0, end - 1)); const to = Math.max(Math.min(end, node.to), Math.min(end, from + 1));
      found.push({ from, to, severity: 'error', message: 'Syntax error: Python cannot read this line.', source: 'syntax' });
      return false;
    }
    if (node.name === 'CallExpression') {
      const callee = node.node.firstChild; const list = node.node.getChild('ArgList');
      if (callee?.name === 'MemberExpression' && list) {
        const object = callee.firstChild; const property = callee.lastChild;
        if (object?.name === 'VariableName' && property?.name === 'PropertyName' && state.sliceDoc(object.from, object.to) === 'robot') found.push(...robotCallDiagnostics(state, state.sliceDoc(property.from, property.to), list));
      }
    }
    if (node.name === 'MemberExpression') {
      const object = node.node.firstChild; const property = node.node.lastChild;
      if (object?.name === 'VariableName' && property?.name === 'PropertyName' && state.sliceDoc(object.from, object.to) === 'robot') {
        const member = state.sliceDoc(property.from, property.to);
        if (!ROBOT_API_NAMES.includes(member)) found.push({ from: property.from, to: property.to, severity: 'error', message: `Unsupported API: robot.${member} does not exist in the VISTA robot API. Supported: ${ROBOT_API_NAMES.join(', ')}.`, source: 'VISTA robot API' });
      }
    }
    if (node.name === 'ImportStatement') {
      const line = state.sliceDoc(node.from, node.to);
      const fromMatch = /^\s*from\s+\.*([A-Za-z_]\w*)/.exec(line);
      const tops = fromMatch ? [fromMatch[1]!] : [...line.replace(/^\s*import\s+/, '').matchAll(/(?:^|,)\s*([A-Za-z_]\w*)/g)].map((m) => m[1]!);
      for (const top of tops) {
        if (top === 'lerobot') { found.push({ from: node.from, to: node.to, severity: 'warning', message: 'Reference only: LeRobot is not installed in Python Lab, so this import fails when you run. Use the robot object instead.', source: 'Python Lab sandbox' }); break; }
        if (!STDLIB_NAMES.has(top)) { found.push({ from: node.from, to: node.to, severity: 'info', message: `"${top}" is not part of the Python standard library. Python Lab only guarantees the standard library, so this import may fail when you run.`, source: 'Python Lab sandbox' }); break; }
      }
    }
    if (!star && node.name === 'VariableName') {
      const name = state.sliceDoc(node.from, node.to); const parent = node.node.parent?.name;
      if (!bound.has(name) && !BUILTINS.has(name) && !KEYWORDISH.has(name) && !/(?:Error|Exception|Warning|Exit|Interrupt|Iteration)$/.test(name) && !STDLIB_NAMES.has(name) && parent !== 'ImportStatement' && parent !== 'FormatReplacement') found.push({ from: node.from, to: node.to, severity: 'warning', message: `"${name}" is not defined anywhere in your program. Check the spelling.`, source: 'names' });
    }
    return undefined;
  } });
  return found;
}
const diagnostics = linter((view) => pythonDiagnostics(view.state), { delay: 500 });

// ------------------------------------------------------------------------------------------------------------------ theme
const theme = EditorView.baseTheme({
  '.cm-tooltip.cm-tooltip-autocomplete': { maxWidth: 'min(34rem, 92vw)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': { maxHeight: '14rem', fontFamily: 'inherit' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': { padding: '2px 6px' },
  '.cm-vista-signature, .cm-vista-hover': { padding: '6px 10px', maxWidth: 'min(32rem, 90vw)', fontSize: '12.5px', lineHeight: '1.45' },
  '.cm-vista-signature p, .cm-vista-hover p': { margin: '3px 0 0' },
  '.cm-vista-signature-active': { fontWeight: '700', textDecoration: 'underline' },
  '.cm-vista-signature-note, .cm-vista-signature-doc': { opacity: '0.75' },
  '.cm-vista-hover-title': { fontWeight: '600', whiteSpace: 'pre-wrap' },
  '.cm-tooltip.cm-completionInfo': { maxHeight: '14rem', overflowY: 'auto', maxWidth: '24rem' },
  '.cm-vista-badge': { display: 'inline-block', fontSize: '11px', fontWeight: '600', borderRadius: '4px', padding: '0 6px', margin: '0 0 2px' },
  '.cm-vista-badge-runtime': { background: '#dcfce7', color: '#166534' },
  '.cm-vista-badge-reference': { background: '#fef3c7', color: '#92400e' },
  '.cm-vista-badge-unsupported': { background: '#fee2e2', color: '#991b1b' },
});

/** The Python Lab editing support, in one extension: completion (robot SDK, joints, imports, members, snippets, keywords, built-ins, own names), hover, signature help, diagnostics.
 *  Ctrl+Space opens the list, arrows move, Enter or Tab accepts, Escape closes (Tab only accepts while the list is open, otherwise it still moves focus). */
export const pythonIntelliSense: Extension = [
  autocompletion({ override: pythonCompletionSources, activateOnTyping: true, icons: true, maxRenderedOptions: 12, defaultKeymap: true }),
  Prec.high(keymap.of([{ key: 'Tab', run: acceptCompletion }])),
  signatureField, hover, diagnostics, theme,
];
