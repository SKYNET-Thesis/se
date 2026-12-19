import type { ApiInstructorSubmissionDetail } from '../../lib/api';
import type { PythonJob } from '../../lib/pythonLabModel';
import { parseTrajectory } from '../../lib/simulationTrajectory';
import { SimulationPlayback } from '../learning/SimulationPlayback';
import { StatusBadge } from '../ui/StatusBadge';

/** The simulation run the student submitted: figures from the Edge's report and a replay of its recorded motion. Evidence only: it grades nothing. */
export function PythonSimulationEvidence({ evidence, language = 'python' }: { evidence: NonNullable<ApiInstructorSubmissionDetail['python_simulation']>; language?: string }) {
  const report = evidence.simulation as { engine?: string; ok?: boolean; duration_s?: number; maxTrackingErrorDeg?: number; collisions?: unknown[] };
  const trajectory = parseTrajectory({ state: 'COMPLETED', result: { simulation: evidence.simulation }, diagnostic: null } as unknown as PythonJob);
  const figure = (value: unknown, unit: string) => (typeof value === 'number' ? `${value}${unit}` : 'Not reported');
  return (
    <div className="mt-4 space-y-3" data-testid="python-simulation-evidence">
      <p className="flex flex-wrap items-center gap-x-2 text-sm"><StatusBadge status={report.ok ? 'passed' : 'submittedCheckFailed'} className="text-sm font-semibold">{language === 'blockly' ? 'Blockly' : 'Python'} simulation run: {report.ok ? 'PASS' : 'FAIL'}</StatusBadge><span className="text-ink-muted">Simulation only, no robot was moved.</span></p>
      <dl className="grid gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-ink-subtle">Engine</dt><dd>{report.engine ?? 'Not reported'}</dd></div>
        <div><dt className="text-xs text-ink-subtle">Simulated time</dt><dd>{figure(report.duration_s, ' s')}</dd></div>
        <div><dt className="text-xs text-ink-subtle">Largest tracking error</dt><dd>{figure(report.maxTrackingErrorDeg, '°')}</dd></div>
        <div><dt className="text-xs text-ink-subtle">Collisions</dt><dd>{Array.isArray(report.collisions) ? report.collisions.length : 'Not reported'}</dd></div>
      </dl>
      <SimulationPlayback trajectory={trajectory} emptyText="This run recorded no motion that can be replayed." />
    </div>
  );
}
