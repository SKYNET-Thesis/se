import { useMemo } from 'react';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { SimulationPlayback } from './SimulationPlayback';
import type { RunNotice } from '../../hooks/useSimulationRun';
import { NOT_EVALUATED_TEXT, STATE_LABEL, evaluationOf, isActive, stateTone, type PythonJob } from '../../lib/pythonLabModel';
import { parseTrajectory } from '../../lib/simulationTrajectory';

/**
 * The Digital Twin of one simulation run, with its state, its notices and its evaluation. Always visible from the first click of Run & Evaluate: the
 * student never has to open or start anything. The arm moves only by replaying the trajectory the MuJoCo simulator reported (SimulationPlayback starts
 * it by itself); while there is no data it says so instead of animating something else. Reading only: no submit, no robot.
 */
export interface SimulationRunPanelProps {
  job: PythonJob | null;
  /** The create request is in flight (the job does not exist yet). */
  starting: boolean;
  notice: RunNotice | null;
  onCancel?: () => void;
  /** The program changed after this run: its state is history, not a statement about the current program. */
  previous?: boolean;
  /** The workspace shows the evaluation in its own results panel. */
  hideEvaluation?: boolean;
}

function emptyText(job: PythonJob | null, starting: boolean): string {
  if (starting) return 'Starting the run…';
  if (!job) return 'Run & Evaluate your program to see the simulated arm move.';
  if (isActive(job.state)) return 'Simulating… the replay starts by itself when the run finishes.';
  if (job.state === 'TIMED_OUT' || job.state === 'CANCELLED') return 'The program never reached the simulator, so there is nothing to replay.';
  return 'This run recorded no motion samples, so there is nothing to replay.';
}

export function EvaluationCard({ job }: { job: PythonJob }) {
  const evaluation = evaluationOf(job);
  if (!evaluation) return null;
  const { verdict } = evaluation;
  const headline = verdict === 'PASS' ? 'Your program meets every check of this assignment.'
    : verdict === 'FAIL' ? 'Your program ran, but it does not meet every check of this assignment.'
      : NOT_EVALUATED_TEXT[evaluation.reason ?? ''] ?? 'This run could not be evaluated.';
  return (
    <section aria-label="Evaluation" data-testid="evaluation-card" data-verdict={verdict} className="shrink-0 space-y-1.5 rounded-md border border-line bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-ink">Evaluation</h3>
        <Badge tone={verdict === 'PASS' ? 'ok' : verdict === 'FAIL' ? 'danger' : 'neutral'} dot>{verdict === 'NOT_EVALUATED' ? 'NOT EVALUATED' : verdict}</Badge>
      </div>
      <p className="text-sm text-ink">{headline}</p>
      {evaluation.checks.length > 0 && (
        <ul className="space-y-0.5 text-xs">
          {evaluation.checks.map((c) => (
            <li key={c.id} data-status={c.status} className={c.status === 'fail' ? 'text-danger' : c.status === 'pass' ? 'text-ok' : 'text-ink-muted'}>
              <span aria-hidden>{c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : '?'} </span>{c.message}
            </li>))}
        </ul>
      )}
      <p className="text-xs text-ink-muted">Simulation only. Evaluating a run does not submit it and does not grade it; your instructor grades what you submit.</p>
    </section>
  );
}

export function SimulationRunPanel({ job, starting, notice, onCancel, previous = false, hideEvaluation = false }: SimulationRunPanelProps) {
  const trajectory = useMemo(() => parseTrajectory(job), [job]);
  const active = job ? isActive(job.state) : false;
  const phase = starting ? 'Starting…' : job ? STATE_LABEL[job.state] : 'Not run yet';
  return (
    <section aria-label="Simulation run" data-testid="simulation-run-panel" className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2" role="status" aria-live="polite">
        {previous ? <Badge tone="warn" dot>Previous result — Code modified</Badge> : job && !starting ? <Badge tone={stateTone(job.state)} dot>{job.state}</Badge> : <Badge tone="neutral" dot>{starting ? 'STARTING' : 'IDLE'}</Badge>}
        <span className="text-sm text-ink" data-testid="run-phase">{previous ? `Previous run: ${phase}` : phase}</span>
      </div>
      {notice && (
        <div role="status" data-testid="run-notice" data-kind={notice.kind} className="flex shrink-0 flex-wrap items-center gap-2 rounded-md border border-line bg-warn-soft px-3 py-2 text-sm text-warn">
          <span className="min-w-0 flex-1">{notice.message}</span>
          {active && onCancel && <Button size="sm" variant="secondary" onClick={onCancel}>Cancel run</Button>}
        </div>
      )}
      <div className="min-h-[260px] flex-1">
        <SimulationPlayback fill workspace runId={job?.id} trajectory={trajectory} emptyText={emptyText(job, starting)} />
      </div>
      {job && !hideEvaluation && <EvaluationCard job={job} />}
    </section>
  );
}
