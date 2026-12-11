import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Tabs } from '../components/ui/Tabs';
import { SplitPane, useMediaQuery } from '../components/ui/SplitPane';
import { AssignmentPanel, PracticePanel } from '../components/learning/PythonLabDescription';
import { SimulationRunPanel } from '../components/learning/SimulationRunPanel';
import { useRole } from '../contexts/RoleContext';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { ApiError, assignmentApi, learnerApi, type ApiAttemptHistoryItem, type ApiClassroomAssignment } from '../lib/api';
import { pythonLabApi } from '../lib/pythonLabApi';
import { MyRobotExecutions } from '../components/robot/RobotExecutionPanel';
import { simulationStatus, type SimulationStatus } from '../lib/simulationTrajectory';
import { useSimulationRun } from '../hooks/useSimulationRun';
import { STARTER_CODE, blocklyLabAssignmentPath, lessonRefFromSearch, STATE_LABEL, canSubmit, describeFailure, isActive, isTerminal, pickOrganizationId, stateTone, starterCodeOf, type PythonAssignment, type PythonJob } from '../lib/pythonLabModel';

const PythonEditor = lazy(() => import('../components/learning/PythonEditor').then((m) => ({ default: m.PythonEditor })));
const DRAFT_KEY = 'vista.pythonLab.draft.v1';
const readDraft = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

const STATUS_TONE: Record<SimulationStatus, 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'> = { IDLE: 'neutral', RUNNING: 'accent', PASS: 'ok', FAIL: 'danger', NOT_EVALUATED: 'neutral', ERROR: 'warn' };
type WorkTab = 'twin' | 'console' | 'result' | 'history';

/**
 * Student Python Lab: description | editor over Digital Twin, console, result and history, with draggable dividers. "Run & Evaluate" is one click: the program is
 * simulated by an Edge device in MuJoCo, the Digital Twin opens by itself and replays the reported trajectory, and the server's evaluation is shown. Every run is a
 * SIMULATION; nothing here can move a robot, and running never submits. `?assignment=` makes it that assignment's practical (runs are bound to it and can be handed in);
 * without it the Lab is practice only and offers no submission. `?attempt=` shows the run that attempt submitted.
 */
export function PythonLab() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const search = useLocation().search;
  const lessonRef = lessonRefFromSearch(search);
  const params = new URLSearchParams(search);
  const linkedAssignmentId = params.get('assignment') ?? '';
  const linkedAttemptId = params.get('attempt') ?? '';
  const draftKey = linkedAssignmentId ? `${DRAFT_KEY}.${linkedAssignmentId}` : DRAFT_KEY;
  const organizationId = useMemo(() => pickOrganizationId(memberships), [memberships]);
  const [source, setSource] = useState(() => readDraft(draftKey) || STARTER_CODE);
  // A program the student typed, restored or reset is theirs: an assignment starter that loads later must not overwrite it.
  const sourceTouched = useRef(Boolean(readDraft(draftKey)));
  const [jobs, setJobs] = useState<PythonJob[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [assignments, setAssignments] = useState<PythonAssignment[] | null>(null);
  const [detail, setDetail] = useState<ApiClassroomAssignment | null>(null);
  const [attempts, setAttempts] = useState<ApiAttemptHistoryItem[] | null>(null);
  const [tab, setTab] = useState<WorkTab>('twin');
  const wide = useMediaQuery('(min-width: 1024px)');
  const [reflection, setReflection] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const restored = useRef(false);

  // A Blockly assignment is answered in the Blockly Lab: the Python Lab never takes it as its own practical (the server refuses it too: it needs the blocks).
  const blocklyAssignment = linkedAssignmentId ? assignments?.find((a) => a.classroomAssignmentId === linkedAssignmentId && a.language === 'blockly') ?? null : null;
  const linked = linkedAssignmentId && !blocklyAssignment ? assignments?.find((a) => a.classroomAssignmentId === linkedAssignmentId) ?? null : null;
  const unavailable = Boolean(linkedAssignmentId && assignments && !linked);
  const simRun = useSimulationRun({ token, organizationId: linked?.organizationId ?? organizationId, lessonRef, classroomAssignmentId: linked?.classroomAssignmentId });
  const current = simRun.job;
  const shownJobId = useRef<string | null>(null);
  shownJobId.current = current?.id ?? null;

  const refresh = useCallback(async () => {
    if (!token) return;
    try {
      const list = await pythonLabApi.list(token);
      setJobs(list);
      const mine = linkedAssignmentId ? list.filter((j) => j.assignmentContext?.classroomAssignmentId === linkedAssignmentId || j.submission?.attemptId === linkedAttemptId) : list;
      // A submitted attempt shows the run it submitted; a new try never presents an earlier submitted run as its own.
      const initial = linkedAttemptId && list.find((j) => j.submission?.attemptId === linkedAttemptId)
        || (linkedAssignmentId ? mine.find((j) => !j.submission?.submissionId) : mine[0]) || null;
      // Nothing is shown yet: show the run this page is about. An active run follows itself (useSimulationRun polls it).
      if (!shownJobId.current) simRun.select(initial);
      if (!restored.current) {
        restored.current = true;
        const submittedView = linkedAttemptId && initial?.submission?.attemptId === linkedAttemptId;
        if (linkedAssignmentId && initial?.source && (submittedView || !readDraft(draftKey))) { sourceTouched.current = true; setSource(initial.source); }
      }
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not load your runs.'); }
  }, [token, linkedAssignmentId, linkedAttemptId, draftKey, simRun.select]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!token) return;
    pythonLabApi.assignments(token).then(setAssignments).catch(() => setAssignments([]));
  }, [token]);
  // Description extras and attempt count for the practical. Missing ones are simply not shown; the Lab still works.
  const loadAttempts = useCallback(() => {
    if (!token || !linkedAssignmentId) return;
    Promise.resolve(learnerApi.attemptHistory(linkedAssignmentId, token)).then((list) => setAttempts(Array.isArray(list) ? list : null)).catch(() => setAttempts(null));
  }, [token, linkedAssignmentId]);
  useEffect(() => { loadAttempts(); }, [loadAttempts]);
  useEffect(() => {
    if (!token || !linkedAssignmentId) return;
    Promise.resolve(assignmentApi.detail(linkedAssignmentId, token)).then((d) => setDetail(d ?? null)).catch(() => setDetail(null));
  }, [token, linkedAssignmentId]);
  // Only what the student typed is kept as a draft; a loaded starter or restored program must not look like one.
  const edit = (value: string) => { sourceTouched.current = true; setSource(value); try { localStorage.setItem(draftKey, value); } catch { /* optional convenience */ } };
  // The assignment decides the starting program (constraints.starterCode); otherwise the generic starter applies.
  const assignmentStarter = starterCodeOf(detail?.constraints);
  const starter = assignmentStarter ?? STARTER_CODE;
  useEffect(() => { if (assignmentStarter && !sourceTouched.current) setSource(assignmentStarter); }, [assignmentStarter]);
  // When a run ends, the history list is reloaded once (the run itself is followed by useSimulationRun).
  const wasActive = useRef(false);
  useEffect(() => { if (wasActive.current && !simRun.active) void refresh(); wasActive.current = simRun.active; }, [simRun.active]); // eslint-disable-line react-hooks/exhaustive-deps

  // ONE click: the Digital Twin opens by itself and the run is created once (useSimulationRun guards double clicks). Running never submits.
  const run = async () => {
    setError(null); setTab('twin');
    const job = await simRun.run(source);
    if (job) await refresh();
  };
  const submitToAssignment = async () => {
    if (!current || !linked) return;
    setSubmitting(true); setError(null);
    try { await pythonLabApi.submit(token, current.id, { classroomAssignmentId: linked.classroomAssignmentId, reflection: reflection.trim() || undefined }); await simRun.reload(); await refresh(); loadAttempts(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not submit this run.'); }
    finally { setSubmitting(false); }
  };

  const status: SimulationStatus = simRun.starting ? 'RUNNING' : simulationStatus(current);
  const failure = current ? describeFailure(current) : null;
  const sim = current?.result?.simulation ?? null;
  const edited = Boolean(current?.source && current.source !== source);
  const history = linkedAssignmentId ? jobs.filter((j) => j.assignmentContext?.classroomAssignmentId === linkedAssignmentId) : jobs;
  // A run belongs to this practical only if it was started for it (or is the attempt's own submission).
  const ownRun = Boolean(current && linked && (current.assignmentContext?.classroomAssignmentId === linked.classroomAssignmentId || (linkedAttemptId && current.submission?.attemptId === linkedAttemptId)));

  const panel = (id: WorkTab, children: ReactNode) => (
    <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} hidden={tab !== id} className={tab === id ? 'min-h-0 flex-1 overflow-auto p-2' : 'hidden'}>{children}</div>
  );

  const description = (
    <section aria-label="Description" className={`flex min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface ${wide ? 'min-h-0 flex-1' : 'h-80 shrink-0'}`}>
      {linked ? <AssignmentPanel summary={linked} detail={detail} attempts={attempts} />
        : linkedAssignmentId ? <p className="p-4 text-sm text-ink-muted">{assignments ? 'This assignment’s description is not available.' : 'Loading the assignment…'}</p>
          : <PracticePanel assignments={assignments ?? []} />}
    </section>
  );

  const editor = (
    <section aria-label="Program editor" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <h2 className="mr-auto text-sm font-semibold text-ink">Python program</h2>
        <Button size="sm" variant="ghost" onClick={() => edit(starter)}>Reset to starter code</Button>
        <Button size="sm" variant="secondary" disabled title="Not from this page: a real run needs a submitted program, your instructor's approval and an Operator at the robot.">Run on real robot (unavailable)</Button>
        {current && isActive(current.state) && <Button size="sm" variant="secondary" onClick={simRun.cancel}>Cancel run</Button>}
        <Button size="sm" variant="primary" onClick={run} loading={simRun.starting} disabled={simRun.busy || unavailable || (Boolean(linkedAssignmentId) && !linked) || Boolean(detail?.lock_reason) || !source.trim()}>Run &amp; Evaluate</Button>
      </div>
      <div className={wide ? 'min-h-0 flex-1' : 'h-[24rem]'}>
        <Suspense fallback={<div className="h-full animate-pulse bg-white" aria-busy="true" />}>
          <PythonEditor value={source} onChange={edit} height="100%" fill />
        </Suspense>
      </div>
    </section>
  );

  const workspace = (
    <section aria-label="Simulation workspace" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-2 border-b border-line px-2">
        <Tabs<WorkTab> label="Simulation workspace" size="sm" value={tab} onChange={setTab} className="mr-auto shadow-none"
          items={[{ id: 'twin', label: 'Digital Twin' }, { id: 'console', label: 'Console' }, { id: 'result', label: 'Simulation Result' }, { id: 'history', label: 'Run History' }]} />
        <div className="flex flex-wrap items-center gap-1.5 py-1.5" aria-label="Run status" aria-live="polite" role="group">
          <span data-testid="sim-status"><Badge tone={STATUS_TONE[status]} dot>{status.replace('_', ' ')}</Badge></span>
          {current ? <><Badge tone={stateTone(current.state)}>{current.state}</Badge>{isActive(current.state) && <span className="text-xs text-ink-muted">{STATE_LABEL[current.state]}</span>}</> : <span className="text-xs text-ink-muted">No run yet.</span>}
          {current && current.attempts > 1 && <Badge tone="warn">attempt {current.attempts}</Badge>}
        </div>
      </div>
      {(edited || failure) && <div className="border-b border-line px-3 py-1">
        {edited && <p className="text-xs text-warn">The code was changed after this run. Run &amp; Evaluate again to update the result.</p>}
        {failure && <p role="alert" className="max-h-20 overflow-auto break-words text-sm text-danger">{failure}</p>}
      </div>}
      <div className={wide ? 'flex min-h-0 flex-1 flex-col' : 'flex h-[26rem] flex-col'}>
        {panel('twin', <SimulationRunPanel job={current} starting={simRun.starting} notice={simRun.notice} onCancel={simRun.cancel} />)}
        {panel('console', <pre className="min-h-full whitespace-pre-wrap break-words rounded-md border border-line bg-white p-3 text-xs text-ink" data-testid="console">{current ? current.stdout || (isTerminal(current.state) ? '(no output)' : '…') : 'Run your program to see its output.'}</pre>)}
        {panel('result', <div className="space-y-3">
          {sim && <div className="rounded-md bg-sunken p-3 text-sm text-ink" data-testid="sim-result">{sim.engine === 'mujoco' ? `MuJoCo simulation finished — ${sim.duration_s ?? sim.simTime}s, ${sim.mjSteps} physics steps, max tracking error ${sim.maxTrackingErrorDeg}°, ${(sim.collisions?.length ?? 0) === 0 ? 'no self-collision' : 'collision'}` : `Run on a test engine (${sim.engine ?? 'unknown'}), not the MuJoCo simulator`}. <span className="text-ink-muted">Simulated only; no robot moved. The evaluation is shown with the Digital Twin.</span></div>}
          {failure && <p className="break-words text-sm text-danger">{failure}</p>}
          {current?.plan && <details open><summary className="cursor-pointer text-sm font-medium">Robot plan ({current.plan.steps.length} commands)</summary><ol className="mt-1 list-decimal rounded-md border border-line bg-white py-2 pl-8 pr-3 text-xs text-ink">{current.plan.steps.map((s, i) => <li key={i}><code className="break-all">{JSON.stringify(s)}</code></li>)}</ol></details>}
          {!sim && !failure && !current?.plan && <p className="text-sm text-ink-muted">The validation result and robot plan appear here after a run.</p>}
        </div>)}
        {panel('history', <div className="space-y-3">
          <section aria-label="My runs"><h2 className="text-sm font-semibold text-ink">{linkedAssignmentId ? 'Runs for this assignment' : 'My runs'}</h2>
            {history.length === 0 ? <p className="text-sm text-ink-muted">Nothing yet.</p> : <ul className="mt-1 divide-y divide-line rounded-md border border-line bg-surface">{history.slice(0, 10).map((j) => (
              <li key={j.id}><button type="button" aria-current={j.id === current?.id} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-sunken aria-[current=true]:bg-sunken" onClick={() => { simRun.select(j); setTab('twin'); }}><span>{new Date(j.createdAt).toLocaleString()}{j.submission?.submissionId ? ' · submitted' : ''}</span><Badge tone={stateTone(j.state)}>{j.state}</Badge></button></li>))}</ul>}
          </section>
          <MyRobotExecutions token={token} />
        </div>)}
      </div>
      {linkedAssignmentId && (
        <div className="border-t border-line px-2 py-1.5" aria-label="Submit to an assignment" role="region" data-testid="submit-panel">
          {current?.submission?.submissionId && ownRun ? (
            <p className="text-sm text-ok" data-testid="submitted-note">Submitted to your instructor. Your grade appears in My Learning after your instructor releases it. Nothing is graded automatically.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <label className="min-w-0 flex-1 text-xs text-ink-muted"><span className="sr-only">Reflection (optional)</span>
                <input className="block w-full rounded-md border border-line bg-surface px-2 py-1.5 text-sm text-ink" placeholder="Reflection (optional)" title="Running never submits anything by itself." maxLength={5000} value={reflection} onChange={(e) => setReflection(e.target.value)} /></label>
              <Button size="sm" variant="secondary" onClick={submitToAssignment} loading={submitting} disabled={submitting || !ownRun || !canSubmit(current)}>Submit to assignment</Button>
              {(!ownRun || !canSubmit(current) || edited) && <p className="w-full text-xs text-ink-muted">{!ownRun || !canSubmit(current) ? 'A run can be handed in once its simulation has completed.' : 'Submitting hands in the code of the run shown, not the unrun edits in the editor.'}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {linkedAssignmentId && <Link className="text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline" to={`/my-learning/${linkedAssignmentId}`}>← Back to the assignment</Link>}
        <h1 className="min-w-0 break-words text-lg font-semibold text-ink">{linked ? linked.title : 'Python Lab'}</h1>
        <Badge tone="outline">{linkedAssignmentId ? 'Python practical' : 'Practice'}</Badge><Badge tone="accent">SIMULATION</Badge><Badge tone="outline">No robot connected</Badge>
        {lessonRef && <p className="text-sm text-ink-muted" data-testid="python-lab-lesson">From lesson: <span className="font-medium text-ink">{lessonRef}</span></p>}
      </header>
      {detail?.lock_reason && <div role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink">{detail.lock_reason}</div>}
      {blocklyAssignment && <div role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink" data-testid="blockly-assignment-redirect">“{blocklyAssignment.title}” is a Blockly assignment. Build it with blocks in the <Link className="font-semibold text-accent-ink underline" to={blocklyLabAssignmentPath(blocklyAssignment.classroomAssignmentId)}>Blockly Lab</Link>; it cannot be answered with Python.</div>}
      {unavailable && !blocklyAssignment && <div role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink">This assignment is not open for new Python runs. Your earlier runs stay visible.</div>}
      {(error ?? simRun.error) && <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error ?? simRun.error}</div>}
      <div className="min-h-0 flex-1 overflow-auto">
        <div className={wide ? 'h-full min-h-[34rem]' : ''}>
          <SplitPane direction="horizontal" split={wide} label="Resize description and code" storageKey="vista.pythonLab.split.columns" initial={34} min={22} max={55} first={description}
            second={<SplitPane direction="vertical" split={wide} label="Resize editor and results" storageKey="vista.pythonLab.split.rows" initial={44} min={20} max={75} first={editor} second={workspace} />} />
        </div>
      </div>
    </div>);
}
