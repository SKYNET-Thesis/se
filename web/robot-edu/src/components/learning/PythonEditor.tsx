import { forwardRef, useImperativeHandle, useMemo, useRef } from 'react';
import CodeMirror, { EditorView, keymap, type ReactCodeMirrorRef } from '@uiw/react-codemirror';
import { python } from '@codemirror/lang-python';
import { indentUnit } from '@codemirror/language';
import { redo, undo } from '@codemirror/commands';
import { EditorState, Prec } from '@codemirror/state';
import { EDITOR_COLOURS, pythonHighlighting } from '../../lib/pythonEditorSupport';
import { pythonIntelliSense } from '../../lib/pythonIntelliSense';
import { formatPython, type FormatResult } from '../../lib/pythonFormat';

const surface = EditorView.theme({
  '&': { fontSize: '13.5px' },
  '.cm-scroller': { fontFamily: '"JetBrains Mono", "Fira Code", "Cascadia Code", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', lineHeight: '1.65' },
  // Long lines wrap on screen only (see `lineWrapping`); `anywhere` also breaks a single unbroken word so nothing is ever clipped.
  '.cm-content, .cm-line': { overflowWrap: 'anywhere' },
  '.cm-content': { minWidth: '0' },
});
const indentation = [indentUnit.of('    '), EditorState.tabSize.of(4)];

export interface PythonEditorHandle {
  /** Tidy the program as ONE undoable edit. Never runs it and never submits it. */
  format: () => Promise<FormatResult>;
  undo: () => void;
  redo: () => void;
}

export interface PythonEditorProps {
  value: string; onChange?: (value: string) => void; readOnly?: boolean; height?: string;
  /** Take the whole height of the parent panel. */ fill?: boolean; testId?: string; label?: string;
  /** Told the outcome of every Format Code, whether it came from the button or from Shift+Alt+F. */
  onFormatted?: (result: FormatResult) => void;
  /** Where the cursor is (1-based), for a status bar. */
  onCursor?: (line: number, column: number) => void;
}

/** Replace only the part that differs, so the cursor stays where the student left it. */
function applyText(view: EditorView, next: string) {
  const current = view.state.doc.toString();
  let start = 0; const max = Math.min(current.length, next.length);
  while (start < max && current[start] === next[start]) start += 1;
  let end = 0; while (end < max - start && current[current.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  view.dispatch({ changes: { from: start, to: current.length - end, insert: next.slice(start, next.length - end) }, userEvent: 'input.format', scrollIntoView: true });
}

/** Python editor and viewer with syntax highlighting and `robot.*` autocomplete (CodeMirror 6; the completions only help typing). Loaded lazily so it never weighs on pages that do not use it. */
export const PythonEditor = forwardRef<PythonEditorHandle, PythonEditorProps>(function PythonEditor(
  { value, onChange, readOnly = false, height = '22rem', fill = false, testId = 'python-editor', label = 'Python code editor', onFormatted, onCursor }, ref) {
  const mirror = useRef<ReactCodeMirrorRef>(null);
  const notify = useRef(onFormatted); notify.current = onFormatted;
  const cursor = useRef(onCursor); cursor.current = onCursor;
  const history = (command: typeof undo) => { const view = mirror.current?.view; if (view) { command(view); view.focus(); } };

  const format = useMemo(() => async (): Promise<FormatResult> => {
    const view = mirror.current?.view;
    if (!view || readOnly) return { ok: false, message: 'This code cannot be edited.' };
    const source = view.state.doc.toString();
    let result = await formatPython(source);
    if (view.state.doc.toString() !== source) result = { ok: false, message: 'You kept typing while the formatter was working, so nothing was changed. Press Format Code again.' };
    if (result.ok && result.changed) applyText(view, result.code);
    else if (!result.ok && result.line && result.line <= view.state.doc.lines) {
      const line = view.state.doc.line(result.line);
      view.dispatch({ selection: { anchor: Math.min(line.to, line.from + Math.max(0, (result.column ?? 1) - 1)) }, scrollIntoView: true });
      view.focus();
    }
    notify.current?.(result);
    return result;
  }, [readOnly]);
  useImperativeHandle(ref, () => ({ format, undo: () => history(undo), redo: () => history(redo) }), [format]); // eslint-disable-line react-hooks/exhaustive-deps

  const extensions = useMemo(() => [
    python(), ...indentation, surface, pythonHighlighting, EditorView.lineWrapping,
    EditorView.updateListener.of((update) => {
      if (!update.selectionSet && !update.docChanged) return;
      const head = update.state.selection.main.head; const line = update.state.doc.lineAt(head);
      cursor.current?.(line.number, head - line.from + 1);
    }),
    ...(readOnly ? [] : [pythonIntelliSense, Prec.high(keymap.of([{ key: 'Shift-Alt-f', preventDefault: true, run: () => { void format(); return true; } }]))]),
  ], [readOnly, format]);

  return (
    <div className={`min-w-0 max-w-full overflow-hidden ${fill ? 'h-full' : 'rounded-md border border-line'}`} style={{ backgroundColor: EDITOR_COLOURS.background }} data-testid={testId} data-theme="bluloco-light" aria-label={label}>
      <CodeMirror ref={mirror} className={fill ? 'h-full' : undefined} value={value} height={height} theme="none" readOnly={readOnly} placeholder="# Write your Python program here, for example: robot.home()"
        extensions={extensions} onChange={onChange} basicSetup={{ lineNumbers: true, foldGutter: false, autocompletion: false, highlightActiveLine: !readOnly, highlightActiveLineGutter: !readOnly }} />
    </div>);
});
