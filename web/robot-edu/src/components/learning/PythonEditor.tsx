import CodeMirror from '@uiw/react-codemirror';
import { python } from '@codemirror/lang-python';

/** Python editor with syntax highlighting (CodeMirror 6). Loaded lazily so it never weighs on pages that do not use it. */
export function PythonEditor({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-md border border-line" data-testid="python-editor" aria-label="Python code editor">
      <CodeMirror value={value} height="22rem" extensions={[python()]} onChange={onChange} basicSetup={{ lineNumbers: true, foldGutter: false, autocompletion: false }} />
    </div>);
}
