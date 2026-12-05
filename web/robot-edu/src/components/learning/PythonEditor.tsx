import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { python } from '@codemirror/lang-python';

/** VISTA Web is a light interface: white code area, dark text, light-theme syntax colours. (VISTA Desktop has its own dark editor.) */
const surface = EditorView.theme({
  '&, &.cm-focused': { backgroundColor: '#ffffff', color: '#1f2933', fontSize: '13px' },
  '.cm-gutters': { backgroundColor: '#ffffff', color: '#5b6573', borderRight: '1px solid #d8dde3' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'rgba(38,70,160,0.06)' },
  '.cm-content': { caretColor: '#111827' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#111827', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'rgba(59,130,246,0.28) !important' },
  '.cm-placeholder': { color: '#6b7280' },
}, { dark: false });

/** Python editor and viewer with syntax highlighting (CodeMirror 6). Loaded lazily so it never weighs on pages that do not use it. */
export function PythonEditor({ value, onChange, readOnly = false, height = '22rem', testId = 'python-editor', label = 'Python code editor' }:
  { value: string; onChange?: (value: string) => void; readOnly?: boolean; height?: string; testId?: string; label?: string }) {
  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-md border border-line bg-white" data-testid={testId} aria-label={label}>
      <CodeMirror value={value} height={height} theme="light" readOnly={readOnly} placeholder="# Write your Python program here, for example: robot.home()"
        extensions={[python(), surface]} onChange={onChange} basicSetup={{ lineNumbers: true, foldGutter: false, autocompletion: false, highlightActiveLine: !readOnly }} />
    </div>);
}
