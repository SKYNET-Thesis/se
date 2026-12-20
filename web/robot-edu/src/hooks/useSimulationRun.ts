import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/api';
import { pythonLabApi } from '../lib/pythonLabApi';
import { isActive, newIdempotencyKey, type PythonJob } from '../lib/pythonLabModel';

/**
 * One simulation run, shared by the Python Lab and the Blockly Lab: create the job, follow it until it is terminal, and say honestly what is going on.
 *
 * Guarantees:
 *  - one click = one job. A second `run()` while a request is in flight or a job is active does nothing (a ref, not React state, so a double click in the same tick is caught).
 *  - the idempotency key is reused for the same program while the run is unfinished (a retry after a network error never creates a second job) and renewed once that run finished
 *    (a failed or timed-out program can be run again).
 *  - it only reads job state. It never submits, and it has no way to reach a physical robot.
 */
export type RunNoticeKind = 'edge-offline' | 'queue-slow' | 'run-slow' | 'poll-failed';
export interface RunNotice { kind: RunNoticeKind; message: string }
export interface SimulationRunOptions {
  token: string;
  organizationId: string | null;
  lessonRef?: string;
  classroomAssignmentId?: string;
  /** A Guided Practice opened from a Lesson: the run belongs to the activity, not to a classroom assignment (nothing is submitted or graded). */
  activityId?: string;
  pollMs?: number;
  /** A job still queued after this long makes the hook ask whether a Simulation Edge is reachable. */
  queuedWarnMs?: number;
  /** A job that has started and is still not finished after this long is reported as slow. */
  runWarnMs?: number;
}
export interface SimulationRun {
  job: PythonJob | null;
  /** The create request is in flight. */
  starting: boolean;
  /** The job exists and is not finished. */
  active: boolean;
  /** Not safe to run again: starting or active. */
  busy: boolean;
  error: string | null;
  notice: RunNotice | null;
  run: (source: string) => Promise<PythonJob | null>;
  cancel: () => Promise<void>;
  /** Show another job (history, a restored run). */
  select: (job: PythonJob | null) => void;
  /** Fetch the selected job again (e.g. after a submission changed it). */
  reload: () => Promise<void>;
}

export const NOTICE_TEXT: Record<RunNoticeKind, string> = {
  'edge-offline': 'The Simulation Edge appears to be offline: none has reported in recently. Your program is waiting in the queue: it runs if an Edge comes back within one hour, otherwise it times out. You can cancel this run.',
  'queue-slow': 'Still waiting for a Simulation Edge to pick up your program.',
  'run-slow': 'This run is taking longer than expected. The Simulation Edge may have stopped. You can cancel it and run again.',
  'poll-failed': 'Lost contact with the server. Retrying…',
};
const notice = (kind: RunNoticeKind): RunNotice => ({ kind, message: NOTICE_TEXT[kind] });
const RECHECK_EDGE_MS = 15_000;

export function useSimulationRun({ token, organizationId, lessonRef, classroomAssignmentId, activityId, pollMs = 1500, queuedWarnMs = 20_000, runWarnMs = 60_000 }: SimulationRunOptions): SimulationRun {
  const [job, setJob] = useState<PythonJob | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState<RunNotice | null>(null);
  const [pollFailed, setPollFailed] = useState(false);
  const jobRef = useRef<PythonJob | null>(null);
  const inFlight = useRef(false);
  const keyRef = useRef<{ signature: string; key: string; jobId: string | null } | null>(null);

  const commit = useCallback((next: PythonJob | null) => { jobRef.current = next; setJob(next); }, []);
  const active = job ? isActive(job.state) : false;
  const jobId = job?.id ?? null;
  const jobState = job?.state ?? null;
  const jobOrganization = job?.organizationId ?? organizationId;

  const run = useCallback(async (source: string): Promise<PythonJob | null> => {
    if (inFlight.current) return null;
    if (jobRef.current && isActive(jobRef.current.state)) return null;
    if (!organizationId) { setError('Your account has no active student membership, so programs cannot be run.'); return null; }
    inFlight.current = true; setStarting(true); setError(null);
    try {
      const signature = `${classroomAssignmentId ?? ''}\u0000${activityId ?? ''}\u0000${lessonRef ?? ''}\u0000${source}`;
      const previous = keyRef.current;
      const previousFinished = Boolean(previous?.jobId && jobRef.current?.id === previous.jobId && !isActive(jobRef.current.state));
      const attempt = previous && previous.signature === signature && !previousFinished ? previous : { signature, key: newIdempotencyKey(), jobId: null };
      keyRef.current = attempt;
      const created = await pythonLabApi.create(token, { organizationId, source, idempotencyKey: attempt.key, lessonRef, ...(classroomAssignmentId ? { classroomAssignmentId } : activityId ? { activityId } : {}) });
      attempt.jobId = created.id;
      commit(created);
      return created;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start the run. Check your connection and try again.');
      return null;
    } finally { inFlight.current = false; setStarting(false); }
  }, [token, organizationId, lessonRef, classroomAssignmentId, activityId, commit]);

  const cancel = useCallback(async () => {
    const current = jobRef.current;
    if (!current) return;
    try { commit(await pythonLabApi.cancel(token, current.id)); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not cancel the run.'); }
  }, [token, commit]);

  const reload = useCallback(async () => {
    const current = jobRef.current;
    if (!current) return;
    try { const fresh = await pythonLabApi.get(token, current.id); if (jobRef.current?.id === fresh.id) commit(fresh); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not refresh the run.'); }
  }, [token, commit]);

  const select = useCallback((next: PythonJob | null) => { setError(null); commit(next); }, [commit]);

  // Follow an active job. One request at a time; a response for a job that is no longer shown is dropped.
  useEffect(() => {
    if (!token || !jobId || !active) return undefined;
    let stopped = false; let pending = false;
    const tick = async () => {
      if (pending) return;
      pending = true;
      try {
        const fresh = await pythonLabApi.get(token, jobId);
        if (stopped) return;
        if (jobRef.current?.id === fresh.id) commit(fresh);
        setPollFailed(false);
      } catch { if (!stopped) setPollFailed(true); } finally { pending = false; }
    };
    const timer = window.setInterval(() => { void tick(); }, pollMs);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [token, jobId, active, pollMs, commit]);
  useEffect(() => { if (!active) setPollFailed(false); }, [active]);

  // Slow queue / slow run. Timers belong to one job in one state; any change cancels them and clears the notice.
  useEffect(() => {
    setSlow(null);
    if (!token || !jobId) return undefined;
    let cancelled = false; let timer: number | undefined;
    if (jobState === 'CREATED') {
      const check = async () => {
        let next: RunNotice = notice('queue-slow');
        try {
          if (jobOrganization && !(await pythonLabApi.simulationStatus(token, jobOrganization)).edgeOnline) next = notice('edge-offline');
        } catch { /* the delay is still real: keep saying we are waiting */ }
        if (cancelled) return;
        setSlow(next);
        timer = window.setTimeout(() => { void check(); }, RECHECK_EDGE_MS);
      };
      timer = window.setTimeout(() => { void check(); }, queuedWarnMs);
    } else if (jobState === 'VALIDATING' || jobState === 'SIMULATING') {
      timer = window.setTimeout(() => { if (!cancelled) setSlow(notice('run-slow')); }, runWarnMs);
    }
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [token, jobId, jobState, jobOrganization, queuedWarnMs, runWarnMs]);

  return { job, starting, active, busy: starting || active, error, notice: pollFailed ? notice('poll-failed') : slow, run, cancel, select, reload };
}
