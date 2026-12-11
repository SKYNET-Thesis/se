import { useState, type MutableRefObject, type ReactNode } from 'react';

/** The cursor position alone: moving the cursor must not re-render the whole Lab. */
function CursorPosition({ report }: { report: MutableRefObject<((line: number, column: number) => void) | null> }) {
  const [at, setAt] = useState({ line: 1, column: 1 });
  report.current = (line, column) => setAt((previous) => (previous.line === line && previous.column === column ? previous : { line, column }));
  return <span className="tabular-nums" data-testid="cursor-position">Ln {at.line}, Col {at.column}</span>;
}

/** Bottom status bar of the Python workspace. Everything shown is the real state of this page. */
export function EditorStatusBar({ report, children }: { report: MutableRefObject<((line: number, column: number) => void) | null>; children: ReactNode }) {
  return (
    <div role="group" aria-label="Run status" aria-live="polite" data-testid="status-bar" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md bg-accent px-3 py-1 text-xs text-on-accent">
      <span>Python</span>
      <CursorPosition report={report} />
      <span className="hidden sm:inline">Spaces: 4</span>
      {children}
      <span className="ml-auto">Simulation only · no robot connected</span>
    </div>
  );
}
