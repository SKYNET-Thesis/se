import { lazy, Suspense } from 'react';

const PythonEditor = lazy(() => import('./PythonEditor').then((module) => ({ default: module.PythonEditor })));

/** Read-only submitted Python source for staff. The fallback is plain text on the same white surface. */
export function PythonSourceViewer({ source }: { source: string }) {
  return (
    <Suspense fallback={<pre className="max-h-80 overflow-auto rounded-md border border-line bg-white p-3 text-xs text-ink" data-testid="python-source">{source}</pre>}>
      <PythonEditor value={source} readOnly height="18rem" testId="python-source" label="Submitted Python source" />
    </Suspense>
  );
}
