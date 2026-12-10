import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { python } from '@codemirror/lang-python';
import { pythonHighlighting, robotAutocomplete } from '../../lib/pythonEditorSupport';

/** VISTA Web is a light interface: white code area, dark text, light-theme syntax colours. (VISTA Desktop has its own dark editor.) */
const surface = EditorView.theme({
  '&, &.cm-focused': { backgroundColor: '#ffffff', color: '#1f2933', fontSize: '13px' },
  '.cm-gutters': { backgroundColor: '#ffffff', color: '#5b6573', borderRight: '1px solid #d8dde3' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'rgba(38,70,160,0.06)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#111827', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'rgba(59,130,246,0.28) !important' },
  '.cm-placeholder': { color: '#6b7280' },
  // Long lines wrap on screen only (see `lineWrapping`); `anywhere` also breaks a single unbroken word so nothing is ever clipped.
  '.cm-content, .cm-line': { overflowWrap: 'anywhere' },
  '.cm-content': { minWidth: '0', caretColor: '#111827' },
}, { dark: false });

/** Python editor and viewer with syntax highlighting and `robot.*` autocomplete (CodeMirror 6; the completions only help typing). Loaded lazily so it never weighs on pages that do not use it. */
export function PythonEditor({ value, onChange, readOnly = false, height = '22rem', fill = false, testId = 'python-editor', label = 'Python code editor' }:
  { value: string; onChange?: (value: string) => void; readOnly?: boolean; height?: string; /** Take the whole height of the parent panel. */ fill?: boolean; testId?: string; label?: string }) {
  return (
    <div className={`min-w-0 max-w-full overflow-hidden bg-white ${fill ? 'h-full' : 'rounded-md border border-line'}`} data-testid={testId} aria-label={label}>
      <CodeMirror className={fill ? 'h-full' : undefined} value={value} height={height} theme="light" readOnly={readOnly} placeholder="# Write your Python program here, for example: robot.home()"
        extensions={[python(), surface, pythonHighlighting, EditorView.lineWrapping, ...(readOnly ? [] : [robotAutocomplete])]} onChange={onChange} basicSetup={{ lineNumbers: true, foldGutter: false, autocompletion: false, highlightActiveLine: !readOnly }} />
    </div>);
}
