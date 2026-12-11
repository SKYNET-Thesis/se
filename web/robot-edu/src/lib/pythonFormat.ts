/**
 * "Format Code": the Ruff formatter (Black-compatible) compiled to WebAssembly and run inside this browser tab. The program is never sent
 * anywhere and never executed. Quotes are kept as typed. Because the formatter also tidies docstrings and merges adjacent string literals,
 * every result is checked here: the string literals and comments of the program must come out exactly as they went in.
 */
import { pythonLanguage } from '@codemirror/lang-python';
import type { Workspace } from '@astral-sh/ruff-wasm-web';

export const MAX_FORMAT_CHARS = 100_000;

export type FormatResult =
  | { ok: true; code: string; changed: boolean }
  | { ok: false; message: string; line?: number; column?: number };

export const RUFF_SETTINGS = { 'line-length': 88, 'indent-width': 4, format: { 'indent-style': 'space', 'quote-style': 'preserve' } } as const;

interface Literal { from: number; to: number; text: string }

function literals(source: string): { strings: Literal[]; comments: string[] } {
  const strings: Literal[] = []; const comments: string[] = [];
  pythonLanguage.parser.parse(source).iterate({
    enter(node) {
      if (node.name === 'String' || node.name === 'FormatString') { strings.push({ from: node.from, to: node.to, text: source.slice(node.from, node.to) }); return false; }
      // Only the space after `#` and trailing blanks may differ.
      if (node.name === 'Comment') comments.push(source.slice(node.from, node.to).replace(/^#\s*/, '').trimEnd());
      return undefined;
    },
  });
  return { strings, comments };
}

const UNSAFE = 'Format Code left your program unchanged: it could not tidy it without altering a string or a comment (for example two strings written next to each other).';

/** Pure apart from the formatter itself; `workspace` is injected so tests can run the same WebAssembly under Node. */
export function formatWith(workspace: Pick<Workspace, 'format' | 'check'>, source: string): FormatResult {
  if (!source.trim()) return { ok: false, message: 'There is no code to format yet.' };
  if (source.length > MAX_FORMAT_CHARS) return { ok: false, message: 'This program is too long to format.' };
  let formatted: string;
  try { formatted = workspace.format(source); } catch (error) {
    const syntax = (workspace.check(source) as Array<{ code: string | null; message: string; start_location: { row: number; column: number } }>)
      .find((d) => !d.code || d.code === 'invalid-syntax');
    if (!syntax) return { ok: false, message: `Format Code could not read this program. ${error instanceof Error ? error.message : ''}`.trim() };
    const { row, column } = syntax.start_location;
    return { ok: false, line: row, column, message: `Not formatted: fix the syntax first. Line ${row}, column ${column}: ${syntax.message}.` };
  }
  const before = literals(source); const after = literals(formatted);
  if (before.strings.length !== after.strings.length || before.comments.join('\n') !== after.comments.join('\n')) return { ok: false, message: UNSAFE };
  // Put the student's own string literals back (the formatter re-indents docstrings, which would change their value).
  for (let i = after.strings.length - 1; i >= 0; i -= 1) {
    const { from, to } = after.strings[i]!;
    formatted = formatted.slice(0, from) + before.strings[i]!.text + formatted.slice(to);
  }
  return { ok: true, code: formatted, changed: formatted !== source };
}

let loading: Promise<Workspace> | null = null;
/** The formatter (a 10 MB WebAssembly file) is downloaded only the first time a student asks for it. */
function loadWorkspace(): Promise<Workspace> {
  loading ??= (async () => {
    const [ruff, wasm] = await Promise.all([import('@astral-sh/ruff-wasm-web'), import('@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm?url')]);
    await ruff.default({ module_or_path: wasm.default });
    return new ruff.Workspace(RUFF_SETTINGS, ruff.PositionEncoding.Utf16);
  })().catch((error) => { loading = null; throw error; });
  return loading;
}

export async function formatPython(source: string): Promise<FormatResult> {
  try { return formatWith(await loadWorkspace(), source); } catch { return { ok: false, message: 'The formatter could not be loaded. Check your connection and try again; your code was not changed.' }; }
}
