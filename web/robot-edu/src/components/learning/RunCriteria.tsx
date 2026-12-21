import { describeCriteria } from '../../lib/simulationCriteria';

/** The assignment's own simulation criteria in plain words, so the student knows what a passing run must show before running it. Nothing when there are none. */
export function criteriaLinesOf(constraints: unknown): string[] {
  const raw = constraints && typeof constraints === 'object' ? (constraints as { simulationCriteria?: unknown }).simulationCriteria : null;
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? describeCriteria(raw as Record<string, unknown>) : [];
}

export function RunCriteria({ constraints, className = '' }: { constraints: unknown; className?: string }) {
  const lines = criteriaLinesOf(constraints);
  if (!lines.length) return null;
  return (
    <section aria-label="What a passing run must show" data-testid="run-criteria" className={`space-y-1 ${className}`}>
      <h3 className="text-sm font-semibold text-ink">What a passing run must show</h3>
      <ul className="list-disc space-y-0.5 pl-5 text-xs text-ink-muted">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
    </section>
  );
}
