import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Suspense, lazy } from 'react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { useRole } from '../contexts/RoleContext';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { ApiError } from '../lib/api';
import { pythonLabApi } from '../lib/pythonLabApi';
import { MyRobotExecutions } from '../components/robot/RobotExecutionPanel';
import { useLocation } from 'react-router-dom';
import { STARTER_CODE, lessonRefFromSearch, STATE_LABEL, canSubmit, describeFailure, isActive, isTerminal, newIdempotencyKey, pickOrganizationId, stateTone, type PythonAssignment, type PythonJob } from '../lib/pythonLabModel';

const PythonEditor = lazy(() => import('../components/learning/PythonEditor').then((m) => ({ default: m.PythonEditor })));
const DRAFT_KEY = 'vista.pythonLab.draft.v1';
const loadDraft = () => { try { return localStorage.getItem(DRAFT_KEY) || STARTER_CODE; } catch { return STARTER_CODE; } };

/** Student Python Lab. Every run is a SIMULATION executed by an Edge device in a sandbox; nothing here can move a robot. */
export function PythonLab() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const lessonRef = lessonRefFromSearch(useLocation().search);
  const organizationId = useMemo(() => pickOrganizationId(memberships), [memberships]);
  const [source, setSource] = useState(loadDraft);
  const [jobs, setJobs] = useState<PythonJob[]>([]);
  const [current, setCurrent] = useState<PythonJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [assignments, setAssignments] = useState<PythonAssignment[]>([]);
  const [assignmentId, setAssignmentId] = useState('');
  const [reflection, setReflection] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const keyRef = useRef<{ source: string; lessonRef?: string; key: string } | null>(null);

  const refresh = useCallback(async () => {
    if (!token) return;
    try { const list = await pythonLabApi.list(token); setJobs(list); setCurrent((c) => (c ? list.find((j) => j.id === c.id) ?? c : list[0] ?? null)); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not load your runs.'); }
  }, [token]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { if (!token) return; pythonLabApi.assignments(token).then((list) => { setAssignments(list); setAssignmentId((cur) => cur || list[0]?.classroomAssignmentId || ''); }).catch(() => setAssignments([])); }, [token]);
  useEffect(() => { try { localStorage.setItem(DRAFT_KEY, source); } catch { /* optional convenience */ } }, [source]);
  const polling = current ? isActive(current.state) : false;
  useEffect(() => {
    if (!polling) return undefined;
    const id = window.setInterval(() => { void refresh(); }, 1500);
    return () => window.clearInterval(id);
  }, [polling, refresh]);

  const run = async () => {
    if (!organizationId) { setError('Your account has no active student membership, so programs cannot be run.'); return; }
    setBusy(true); setError(null);
    // The same program keeps the same idempotency key, so a double click or a retry after a network error never creates a second job.
    if (!keyRef.current || keyRef.current.source !== source || keyRef.current.lessonRef !== lessonRef) keyRef.current = { source, lessonRef, key: newIdempotencyKey() };
    try { const job = await pythonLabApi.create(token, { organizationId, source, idempotencyKey: keyRef.current.key, lessonRef }); setCurrent(job); await refresh(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not start the run.'); }
    finally { setBusy(false); }
  };
  const submitToAssignment = async () => {
    if (!current || !assignmentId) return;
    setSubmitting(true); setError(null);
    try { await pythonLabApi.submit(token, current.id, { classroomAssignmentId: assignmentId, reflection: reflection.trim() || undefined }); await refresh(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not submit this run.'); }
    finally { setSubmitting(false); }
  };
  const cancel = async () => { if (!current) return; try { setCurrent(await pythonLabApi.cancel(token, current.id)); } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not cancel.'); } };

  const failure = current ? describeFailure(current) : null;
  const sim = current?.result?.simulation ?? null;
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <PageHeader title="Python Lab" eyebrow={<><Badge tone="accent">SIMULATION</Badge><Badge tone="outline">No robot connected</Badge></>}
        description="Write a Python program for the SO-101 arm. It runs in an isolated sandbox on an Edge device and is checked against the robot's limits. Nothing you run here moves a real robot." />
      {lessonRef && <p className="text-sm text-ink-muted" data-testid="python-lab-lesson">From lesson: <span className="font-medium text-ink">{lessonRef}</span></p>}
      {error && <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <section aria-label="Program editor" className="min-w-0 space-y-3">
          <Suspense fallback={<div className="h-[22rem] animate-pulse rounded-md border border-line bg-white" aria-busy="true" />}>
            <PythonEditor value={source} onChange={setSource} />
          </Suspense>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" onClick={run} loading={busy} disabled={busy || !source.trim() || (current ? isActive(current.state) : false)}>Run simulation</Button>
            {current && isActive(current.state) && <Button variant="secondary" onClick={cancel}>Cancel run</Button>}
            <Button variant="ghost" onClick={() => setSource(STARTER_CODE)}>Reset to starter code</Button>
            <Button variant="secondary" disabled title="Physical execution is not available: it requires a commissioned robot and separate instructor approval.">Run on real robot (unavailable)</Button>
          </div>
          <p className="text-xs text-ink-muted">A run only simulates your program. To hand it in, submit a completed run to an assignment below. Physical execution is disabled until a commissioned robot and an instructor approval exist.</p>
          <MyRobotExecutions token={token ?? ''} />
        </section>
      <section aria-label="Result" aria-live="polite" className="min-w-0 space-y-3">
          {!current ? <EmptyState title="No run yet" description="Run your program to see its status, console output and the robot plan here." /> : (
            <div className="space-y-3 rounded-lg border border-line p-4">
              <div className="flex flex-wrap items-center gap-2"><Badge tone={stateTone(current.state)} dot>{current.state}</Badge><span className="text-sm text-ink-muted">{STATE_LABEL[current.state]}</span>{current.attempts > 1 && <Badge tone="warn">attempt {current.attempts}</Badge>}</div>
              {failure && <p role="alert" className="text-sm text-danger">{failure}</p>}
              <div><h3 className="text-sm font-medium">Console</h3><pre className="mt-1 max-h-48 overflow-auto rounded-md border border-line bg-white p-3 text-xs text-ink" data-testid="console">{current.stdout || (isTerminal(current.state) ? '(no output)' : '…')}</pre></div>
              {current.plan && <div><h3 className="text-sm font-medium">Robot plan ({current.plan.steps.length} commands)</h3><ol className="mt-1 max-h-40 list-decimal overflow-auto rounded-md border border-line bg-white py-2 pl-8 pr-3 text-xs text-ink">{current.plan.steps.map((s, i) => <li key={i}><code className="break-all">{JSON.stringify(s)}</code></li>)}</ol></div>}
              {sim && <div className="rounded-md bg-ok-soft p-3 text-sm text-ok" data-testid="sim-result">Simulation passed ({sim.engine}) — {sim.duration_s ?? sim.simTime}s{sim.engine === 'mujoco' ? `, ${sim.mjSteps} physics steps, max tracking error ${sim.maxTrackingErrorDeg}°, ${(sim.collisions?.length ?? 0) === 0 ? 'no self-collision' : 'collision'}` : `, peak speed ${sim.maxSpeedDegPerS}°/s`}. <span className="text-ink-muted">Simulated only; no robot moved.</span></div>}
            </div>)}
          {current && current.state === 'COMPLETED' && (
            <div className="space-y-2 rounded-lg border border-line p-4" data-testid="submit-panel" aria-label="Submit to an assignment">
              <h3 className="text-sm font-medium">Hand in this run</h3>
              {current.submission?.submissionId ? (
                <p className="text-sm text-ok" data-testid="submitted-note">Submitted to your instructor. Your grade appears in My Learning after your instructor releases it. Nothing is graded automatically.</p>
              ) : assignments.length === 0 ? (
                <p className="text-sm text-ink-muted">No Python assignment is open for you right now. Ask your instructor to publish one.</p>
              ) : (<>
                <label className="block text-sm">Assignment
                  <select className="mt-1 block w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm" value={assignmentId} onChange={(e) => setAssignmentId(e.target.value)} aria-label="Assignment">
                    {assignments.map((a) => <option key={a.classroomAssignmentId} value={a.classroomAssignmentId}>{a.title} — {a.classroomName}</option>)}
                  </select></label>
                <label className="block text-sm">Reflection (optional)
                  <textarea className="mt-1 block w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm" rows={2} maxLength={5000} value={reflection} onChange={(e) => setReflection(e.target.value)} /></label>
                <Button variant="primary" onClick={submitToAssignment} loading={submitting} disabled={submitting || !canSubmit(current) || !assignmentId}>Submit to assignment</Button>
              </>)}
            </div>)}
          <div><h3 className="text-sm font-medium">My runs</h3>
            {jobs.length === 0 ? <p className="text-sm text-ink-muted">Nothing yet.</p> : <ul className="mt-1 divide-y divide-line rounded-md border border-line">{jobs.slice(0, 10).map((j) => (
              <li key={j.id}><button type="button" className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-sunken" onClick={() => setCurrent(j)}><span>{new Date(j.createdAt).toLocaleString()}</span><Badge tone={stateTone(j.state)}>{j.state}</Badge></button></li>))}</ul>}
          </div>
        </section>
      </div>
    </div>);
}
