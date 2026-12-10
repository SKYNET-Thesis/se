import { useState } from 'react';
import { Button } from '../ui/Button';

const LEVELS = ['Idea', 'Which commands', 'Small syntax example'];

/** Hints are opened by the student, one at a time and in order. The server only sends them when the instructor leaves them enabled. */
export function PythonLabHints({ hints }: { hints: string[] }) {
  const [open, setOpen] = useState(0);
  if (!hints.length) return <p className="text-sm text-ink-muted" data-testid="no-hints">There are no hints for this assignment.</p>;
  return (
    <div className="space-y-3" data-testid="hints-panel">
      <p className="text-xs text-ink-muted">Try on your own first. Hints open one at a time and never give the full solution.</p>
      <ol className="space-y-2">
        {hints.slice(0, open).map((hint, i) => (
          <li key={i} className="rounded-md border border-line bg-sunken px-3 py-2">
            <p className="text-xs font-semibold text-ink-muted">Hint {i + 1}{LEVELS[i] ? ` · ${LEVELS[i]}` : ''}</p>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink">{hint}</p>
          </li>
        ))}
      </ol>
      {open < hints.length && <Button size="sm" variant="secondary" onClick={() => setOpen(open + 1)}>Show hint {open + 1} of {hints.length}</Button>}
    </div>
  );
}
