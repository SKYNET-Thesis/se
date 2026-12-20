import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useLessonPractice } from '../hooks/useLessonPractice';
import { LessonPracticePanel } from '../components/learning/LessonPracticePanel';
import { BookOpenIcon, BoxIcon, Redo2Icon, TerminalIcon, Undo2Icon } from 'lucide-react';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Tabs } from '../components/ui/Tabs';
import { SplitPane, useMediaQuery } from '../components/ui/SplitPane';
import { AssignmentPanel, PracticePanel } from '../components/learning/PythonLabDescription';
import { EvaluationCard } from '../components/learning/SimulationRunPanel';
import { SimulationPlayback } from '../components/learning/SimulationPlayback';
import { EditorStatusBar } from '../components/learning/EditorStatusBar';
import { IdeFullscreenButton, IdeNavButton } from '../components/layout/ideChrome';
import type { PythonEditorHandle } from '../components/learning/PythonEditor';
import type { FormatResult } from '../lib/pythonFormat';
import { useRole } from '../contexts/RoleContext';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { ApiError, assignmentApi, learnerApi, type ApiAttemptHistoryItem, type ApiClassroomAssignment } from '../lib/api';
import { pythonLabApi } from '../lib/pythonLabApi';
import { MyRobotExecutions } from '../components/robot/RobotExecutionPanel';
import { SubmitForReviewDialog } from '../components/learning/SubmitForReviewDialog';
import { codingStudioApi } from '../lib/codingStudioApi';
import { parseTrajectory, simulationStatus, type SimulationStatus } from '../lib/simulationTrajectory';
import { useSimulationRun } from '../hooks/useSimulationRun';
import { useRefreshStudentLearning } from '../queries/studentLearningQueries';
import { pythonDraftKey } from '../lib/pythonDraft';
import { STARTER_CODE, blocklyLabAssignmentPath, blocklyLabLessonPath, lessonRefFromSearch, STATE_LABEL, canSubmit, describeFailure, isActive, isTerminal, pickOrganizationId, stateTone, starterCodeOf, type PythonAssignment, type PythonJob } from '../lib/pythonLabModel';

const PythonEditor = lazy(() => import('../components/learning/PythonEditor').then((m) => ({ default: m.PythonEditor })));
const readDraft = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

const STATUS_TONE: Record<SimulationStatus, 'neutral' | 'accent' | 'ok' | 'warn' | 'danger'> = { IDLE: 'neutral', RUNNING: 'accent', PASS: 'ok', FAIL: 'danger', NOT_EVALUATED: 'neutral', ERROR: 'warn' };
type DrawerTab = 'console' | 'result' | 'history';
/** Below the three-column width the Lab shows one thing at a time. */
type NarrowView = 'code' | 'sim' | 'results';

/**
 * Student Python Lab, laid out as a small IDE: toolbar, activity rail, assignment sidebar | editor | Digital Twin, a results panel (console, evaluation, run
 * history) under the sidebar and editor, and a status bar. Before a run the editor has the
 * whole width; "Run & Evaluate" is one click: the program is simulated by an Edge device in MuJoCo and, when a trajectory comes back, the Digital Twin opens
 * beside the editor and replays it. Every run is a SIMULATION; nothing here can move a robot, and running never submits. `?assignment=` makes it that
 * assignment's practical (runs are bound to it and can be handed in); without it the Lab is practice only. `?attempt=` shows the run that attempt submitted.
 */
export function PythonLab() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const location = useLocation();
  const search = location.search;
  const fromBlocks = Boolean((location.state as { fromBlocks?: boolean } | null)?.fromBlocks);
  const lessonRef = lessonRefFromSearch(search);
  const params = new URLSearchParams(search);
  const linkedAssignmentId = params.get('assignment') ?? '';
  const linkedAttemptId = params.get('attempt') ?? '';
  /** `?activity=` opens the practical of a Guided Practice from its Lesson (no classroom assignment): runs belong to the activity, nothing is submitted or graded. */
  const activityId = linkedAssignmentId ? '' : params.get('activity') ?? '';
  const practiceQuery = useLessonPractice(activityId);
  const practice = practiceQuery.data ?? null;
  /** `?request=` reopens a program sent for review: its code is loaded and what is sent next is a NEW revision of it. */
  const reopenId = params.get('request') ?? '';
  const draftKey = pythonDraftKey(linkedAssignmentId || (activityId ? `activity.${activityId}` : ''));
  const organizationId = useMemo(() => pickOrganizationId(memberships), [memberships]);
  const [source, setSource] = useState(() => readDraft(draftKey) || STARTER_CODE);
  // A program the student typed, restored or reset is theirs: an assignment starter that loads later must not overwrite it.
  const sourceTouched = useRef(Boolean(readDraft(draftKey)));
  const [jobs, setJobs] = useState<PythonJob[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [assignments, setAssignments] = useState<PythonAssignment[] | null>(null);
  const [detail, setDetail] = useState<ApiClassroomAssignment | null>(null);
  const [attempts, setAttempts] = useState<ApiAttemptHistoryItem[] | null>(null);
  const [tab, setTab] = useState<DrawerTab>('console');
  const wide = useMediaQuery('(min-width: 1100px)');
  const [view, setView] = useState<NarrowView>('code');
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Remembered per layout: a sidebar open beside the editor on a desktop must not bury the editor when the window becomes narrow.
  const [sidebarChoice, setSidebarChoices] = useState({ wide: true, narrow: false });
  const sidebarOpen = wide ? sidebarChoice.wide : sidebarChoice.narrow;
  const setSidebarChoice = (open: boolean) => setSidebarChoices((previous) => ({ ...previous, [wide ? 'wide' : 'narrow']: open }));
  const [twinOpen, setTwinOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [formatNote, setFormatNote] = useState<FormatResult | null>(null);
  const [formatting, setFormatting] = useState(false);
  const editorRef = useRef<PythonEditorHandle>(null);
  const cursorReport = useRef<((line: number, column: number) => void) | null>(null);
  const [saved, setSaved] = useState<'none' | 'saved' | 'failed'>(() => (readDraft(draftKey) ? 'saved' : 'none'));
  /** Runs started on this page: only they open panels by themselves. */
  const startedHere = useRef(new Set<string>());
  const announced = useRef({ replay: '', done: '' });
  const [reflection, setReflection] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const refreshStudentLearning = useRefreshStudentLearning();
  const submitLock = useRef(false);
  const restored = useRef(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reopened, setReopened] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    if (!token || !reopenId) return;
    let alive = true;
    codingStudioApi.mineOne(token, reopenId).then((r) => { if (!alive || r.language !== 'python') return; sourceTouched.current = true; setSource(r.source); setReopened({ id: r.id, title: r.title }); }).catch(() => { /* not found: the editor simply starts as usual */ });
    return () => { alive = false; };
  }, [token, reopenId]);

  // A Blockly assignment is answered in the Blockly Lab: the Python Lab never takes it as its own practical (the server refuses it too: it needs the blocks).
  const blocklyAssignment = linkedAssignmentId ? assignments?.find((a) => a.classroomAssignmentId === linkedAssignmentId && a.language === 'blockly') ?? null : null;
  const linked = linkedAssignmentId && !blocklyAssignment ? assignments?.find((a) => a.classroomAssignmentId === linkedAssignmentId) ?? null : null;
  const unavailable = Boolean(linkedAssignmentId && assignments && !linked);
  const simRun = useSimulationRun({ token, organizationId: linked?.organizationId ?? practice?.organizationId ?? organizationId, lessonRef: lessonRef ?? practice?.lessonRef, classroomAssignmentId: linked?.classroomAssignmentId, activityId: practice ? activityId : undefined });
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
  const edit = (value: string) => { sourceTouched.current = true; setFormatNote(null); setSource(value); try { localStorage.setItem(draftKey, value); setSaved('saved'); } catch { setSaved('failed'); } };
  // The assignment decides the starting program (constraints.starterCode); otherwise the generic starter applies.
  const assignmentStarter = starterCodeOf(detail?.constraints) ?? practice?.template.starterCode ?? null;
  const starter = assignmentStarter ?? STARTER_CODE;
  useEffect(() => { if (assignmentStarter && !sourceTouched.current) setSource(assignmentStarter); }, [assignmentStarter]);
  // When a run ends, the history list is reloaded once (the run itself is followed by useSimulationRun).
  const wasActive = useRef(false);
  useEffect(() => { if (wasActive.current && !simRun.active) { void refresh(); if (practice) void refreshStudentLearning(); } wasActive.current = simRun.active; }, [simRun.active]); // eslint-disable-line react-hooks/exhaustive-deps

  // ONE click, one job (useSimulationRun guards double clicks). Running never submits and never reformats.
  const run = async () => {
    setError(null);
    const job = await simRun.run(source);
    if (job) { startedHere.current.add(job.id); await refresh(); }
  };
  const submitToAssignment = async () => {
    if (!current || !linked || submitLock.current) return;
    submitLock.current = true; // a second click in the same tick is dropped before React re-renders the disabled button
    setSubmitting(true); setError(null);
    try { await pythonLabApi.submit(token, current.id, { classroomAssignmentId: linked.classroomAssignmentId, reflection: reflection.trim() || undefined }); await simRun.reload(); await refresh(); loadAttempts(); await refreshStudentLearning(); }
    catch (e) { setError(e instanceof ApiError ? e.message : 'Could not submit this run.'); }
    finally { submitLock.current = false; setSubmitting(false); }
  };

  const status: SimulationStatus = simRun.starting ? 'RUNNING' : simulationStatus(current);
  const failure = current ? describeFailure(current) : null;
  const sim = current?.result?.simulation ?? null;
  const edited = Boolean(current?.source && current.source !== source);
  // The shown run is of older code: it is reported as a previous result, never as the state of what is in the editor now.
  const previous = edited && !simRun.starting && Boolean(current && isTerminal(current.state));
  const history = linkedAssignmentId ? jobs.filter((j) => j.assignmentContext?.classroomAssignmentId === linkedAssignmentId) : jobs;
  // A run belongs to this practical only if it was started for it (or is the attempt's own submission).
  const ownRun = Boolean(current && linked && (current.assignmentContext?.classroomAssignmentId === linked.classroomAssignmentId || (linkedAttemptId && current.submission?.attemptId === linkedAttemptId)));

  // The replay on screen is the latest one that actually has samples; when that is not the run being shown, the panel says so.
  const hasReplay = useMemo(() => Boolean(parseTrajectory(current)), [current]);
  const lastReplay = useRef<PythonJob | null>(null);
  if (hasReplay) lastReplay.current = current;
  const replayJob = lastReplay.current;
  const trajectory = useMemo(() => parseTrajectory(replayJob), [replayJob]);
  const earlier = Boolean(replayJob && (simRun.starting || (current && replayJob.id !== current.id)));
  const stale = Boolean(replayJob?.source && replayJob.source !== source);
  // The 3D viewer is created the first time it is needed and then kept, so closing or resizing never makes a second WebGL context.
  const viewerMounted = useRef(false);
  if (twinOpen && trajectory) viewerMounted.current = true;

  useEffect(() => {
    if (!current) return;
    const mine = startedHere.current.has(current.id);
    const submittedView = Boolean(linkedAttemptId && current.submission?.attemptId === linkedAttemptId);
    if ((mine || submittedView) && hasReplay && announced.current.replay !== current.id) { announced.current.replay = current.id; setTwinOpen(true); if (mine) setView('sim'); }
    if (mine && isTerminal(current.state) && announced.current.done !== current.id) {
      announced.current.done = current.id;
      setTab(current.state === 'COMPLETED' ? 'result' : 'console'); setDrawerOpen(true);
      if (!hasReplay) setView('results');
    }
  }, [current, hasReplay, linkedAttemptId]);

  const expandButton = useRef<HTMLButtonElement>(null);
  const exitButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!fullscreen) return undefined;
    exitButton.current?.focus();
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', close);
    return () => { window.removeEventListener('keydown', close); expandButton.current?.focus(); };
  }, [fullscreen]);

  const format = async () => {
    setFormatting(true);
    try { await editorRef.current?.format(); } finally { setFormatting(false); }
  };
  const showRun = (job: PythonJob) => {
    simRun.select(job);
    if (parseTrajectory(job)) { setTwinOpen(true); setView('sim'); }
  };

  const panel = (id: DrawerTab, children: ReactNode) => (
    <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} hidden={tab !== id} className={tab === id ? 'min-h-0 flex-1 overflow-auto p-2' : 'hidden'}>{children}</div>
  );

  const description = (
    <section aria-label="Description" className={`flex min-w-0 flex-col overflow-hidden rounded-md border border-line bg-surface ${wide ? 'min-h-0 flex-1' : 'h-64 shrink-0'}`}>
      <p className="shrink-0 border-b border-line px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{linkedAssignmentId || activityId ? 'Assignment' : 'Practice guide'}</p>
      <div className="min-h-0 flex-1">
        {practice ? <div className="h-full overflow-auto p-3"><LessonPracticePanel practice={practice} /></div>
          : activityId ? <p className="p-4 text-sm text-ink-muted">{practiceQuery.isError ? 'This practice could not be opened.' : 'Loading the practice…'}</p>
          : linked ? <AssignmentPanel summary={linked} detail={detail} attempts={attempts} />
          : linkedAssignmentId ? <p className="p-4 text-sm text-ink-muted">{assignments ? 'This assignment’s description is not available.' : 'Loading the assignment…'}</p>
            : <PracticePanel assignments={assignments ?? []} />}
      </div>
    </section>
  );

  const editor = (
    <section aria-label="Program editor" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-line bg-[#F9F9F9]">
      <div className="flex items-center gap-2 border-b border-line bg-sunken">
        <h2 className="border-r border-t-2 border-line border-t-accent bg-[#F9F9F9] px-3 py-1 text-xs font-medium text-ink">Python program</h2>
      </div>
      {formatNote && (
        <p role={formatNote.ok ? 'status' : 'alert'} data-testid="format-note" className={`border-b border-line bg-surface px-3 py-1 text-xs ${formatNote.ok ? 'text-ok' : 'text-danger'}`}>
          {formatNote.ok ? (formatNote.changed ? 'Code formatted. Ctrl+Z undoes it.' : 'Your code is already formatted.') : formatNote.message}
        </p>)}
      <div className="min-h-0 flex-1">
        <Suspense fallback={<div className="h-full animate-pulse bg-sunken" aria-busy="true" />}>
          <PythonEditor ref={editorRef} value={source} onChange={edit} onFormatted={setFormatNote} onCursor={(line, column) => cursorReport.current?.(line, column)} height="100%" fill />
        </Suspense>
      </div>
    </section>
  );

  const twin = (
    <section aria-label="Digital Twin" data-testid="twin-panel" data-fullscreen={fullscreen} {...(fullscreen ? { role: 'dialog', 'aria-modal': true } : {})}
      className={fullscreen ? 'fixed inset-0 z-[70] flex flex-col bg-surface p-2' : `flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-line bg-surface ${wide ? '' : 'min-h-[22rem]'}`}>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-2">
        <h2 className="mr-auto min-w-0 truncate text-sm font-semibold text-ink">Digital Twin</h2>
        {stale && <span data-testid="stale-badge"><Badge tone="warn">STALE</Badge></span>}
        {trajectory && twinOpen && (fullscreen
          ? <Button ref={exitButton} size="sm" variant="secondary" onClick={() => setFullscreen(false)}>Exit fullscreen</Button>
          : <Button ref={expandButton} size="sm" variant="secondary" onClick={() => setFullscreen(true)}>Fullscreen</Button>)}
        {wide && !fullscreen && <Button size="sm" variant="ghost" onClick={() => setTwinOpen(false)} aria-label="Close Digital Twin">Close</Button>}
      </div>
      {trajectory && (earlier || stale) && (
        <p role="status" data-testid="replay-note" className="border-b border-line bg-warn-soft px-3 py-1 text-xs text-warn">
          {earlier ? `This replay is from an earlier run (${new Date(replayJob!.createdAt).toLocaleTimeString()}), not from the latest one.` : 'This replay is from the code as it was when you ran it. Run & Evaluate again to update it.'}
        </p>)}
      <div className="min-h-0 flex-1 p-2">
        {trajectory && (twinOpen || viewerMounted.current)
          ? <SimulationPlayback fill workspace runId={replayJob!.id} trajectory={trajectory} emptyText="" />
          : trajectory ? <div className="grid h-full place-items-center"><Button size="sm" variant="secondary" onClick={() => setTwinOpen(true)}>Show the last replay</Button></div>
            : <p className="p-4 text-sm text-ink-muted">There is no replay yet. Run &amp; Evaluate your program to see the simulated arm move.</p>}
      </div>
    </section>
  );

  const drawerShown = !wide || drawerOpen;
  const drawer = (
    <section aria-label="Simulation workspace" data-testid="results-drawer" data-open={drawerShown} className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface ${drawerShown ? 'flex-1' : ''}`}>
      <div className="flex items-center gap-x-2 border-b border-line px-2">
        <Tabs<DrawerTab> label="Run results" size="sm" value={tab} onChange={(next) => { setTab(next); setDrawerOpen(true); }} className="mr-auto min-w-0 shadow-none"
          items={[{ id: 'console', label: 'Console', count: failure && !previous ? 1 : 0, tone: 'danger' }, { id: 'result', label: 'Evaluation' }, { id: 'history', label: 'Run History' }]} />
        {wide && <Button size="sm" variant="ghost" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(!drawerOpen)}>{drawerOpen ? 'Hide results' : 'Show results'}</Button>}
      </div>
      <div className={drawerShown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        {panel('console', <div className="space-y-2">
          {previous && <p className="text-xs font-semibold text-warn">Previous result — Code modified</p>}
          {failure && <p role={previous ? undefined : 'alert'} className={`break-words text-sm ${previous ? 'text-ink-muted' : 'text-danger'}`}>{failure}</p>}
          <pre className="whitespace-pre-wrap break-words rounded-md border border-line bg-sunken p-3 text-xs text-ink" data-testid="console">{current ? current.stdout || (isTerminal(current.state) ? '(no output)' : '…') : 'Run your program to see its output.'}</pre>
        </div>)}
        {panel('result', <div className="space-y-3">
          {previous && <p className="text-xs font-semibold text-warn">Previous result — Code modified</p>}
          {current && <EvaluationCard job={current} />}
          {sim && <div className="rounded-md bg-sunken p-3 text-sm text-ink" data-testid="sim-result">{sim.engine === 'mujoco' ? `MuJoCo simulation finished — ${sim.duration_s ?? sim.simTime}s, ${sim.mjSteps} physics steps, max tracking error ${sim.maxTrackingErrorDeg}°, ${(sim.collisions?.length ?? 0) === 0 ? 'no self-collision' : 'collision'}` : `Run on a test engine (${sim.engine ?? 'unknown'}), not the MuJoCo simulator`}. <span className="text-ink-muted">Simulated only; no robot moved.</span></div>}
          {failure && <p className={`break-words text-sm ${previous ? 'text-ink-muted' : 'text-danger'}`}>{failure}</p>}
          {current?.plan && <details><summary className="cursor-pointer text-sm font-medium">Robot plan ({current.plan.steps.length} commands)</summary><ol className="mt-1 list-decimal rounded-md border border-line bg-surface py-2 pl-8 pr-3 text-xs text-ink">{current.plan.steps.map((s, i) => <li key={i}><code className="break-all">{JSON.stringify(s)}</code></li>)}</ol></details>}
          {!sim && !failure && !current?.plan && <p className="text-sm text-ink-muted">The evaluation and robot plan appear here after a run.</p>}
        </div>)}
        {panel('history', <div className="space-y-3">
          <section aria-label="My runs"><h2 className="text-sm font-semibold text-ink">{linkedAssignmentId ? 'Runs for this assignment' : 'My runs'}</h2>
            {history.length === 0 ? <p className="text-sm text-ink-muted">Nothing yet.</p> : <ul className="mt-1 divide-y divide-line rounded-md border border-line bg-surface">{history.slice(0, 10).map((j) => (
              <li key={j.id}><button type="button" aria-current={j.id === current?.id} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-sunken aria-[current=true]:bg-sunken" onClick={() => showRun(j)}><span>{new Date(j.createdAt).toLocaleString()}{j.submission?.submissionId ? ' · submitted' : ''}</span><Badge tone={stateTone(j.state)}>{j.state}</Badge></button></li>))}</ul>}
          </section>
          <MyRobotExecutions token={token} />
        </div>)}
      </div>
    </section>
  );

  const railButton = (label: string, icon: ReactNode, pressed: boolean, onClick: () => void, disabled = false) => (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}
      className={`grid h-9 w-9 place-items-center rounded-md border-l-2 disabled:opacity-40 ${pressed ? 'border-accent bg-accent-soft text-accent-ink' : 'border-transparent text-ink-muted hover:bg-surface hover:text-ink'}`}>{icon}</button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5 p-1.5">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-line bg-surface px-3 py-1.5" role="toolbar" aria-label="Program toolbar">
        <IdeNavButton />
        <Link className="text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline" to={linkedAssignmentId ? `/my-learning/${linkedAssignmentId}` : practice ? `/courses/${practice.courseId}/lessons/${practice.lessonId}/activities/${practice.activityId}` : '/my-learning'}>{linkedAssignmentId ? '← Back to the assignment' : practice ? '← Back to the lesson' : '← My Learning'}</Link>
        <h1 className="min-w-0 break-words text-sm font-semibold text-ink">{linked ? linked.title : practice ? practice.assignment.title : 'Coding Studio'}</h1>
        <Badge tone="outline">{linkedAssignmentId ? 'Python practical' : practice ? 'Lesson practice' : 'Practice'}</Badge>
        {current?.submission?.submissionId && ownRun && <Badge tone="ok">Submitted</Badge>}
        {(lessonRef ?? practice?.lessonRef) && <p className="text-sm text-ink-muted" data-testid="python-lab-lesson">From lesson: <span className="font-medium text-ink">{lessonRef ?? practice?.lessonRef}</span></p>}
        {saved !== 'none' && <span data-testid="save-state" className={`text-xs ${saved === 'saved' ? 'text-ink-muted' : 'text-danger'}`}>{saved === 'saved' ? 'Draft saved in this browser' : 'This browser could not save the draft'}</span>}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          {!wide && <Button size="sm" variant="ghost" aria-expanded={sidebarOpen} onClick={() => setSidebarChoice(!sidebarOpen)}>{sidebarOpen ? 'Hide description' : 'Description & Robot API'}</Button>}
          {wide && !twinOpen && trajectory && <Button size="sm" variant="secondary" onClick={() => setTwinOpen(true)}>Show Digital Twin</Button>}
          <Button size="sm" variant="ghost" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={() => editorRef.current?.undo()} icon={<Undo2Icon className="h-3.5 w-3.5" />} />
          <Button size="sm" variant="ghost" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" onClick={() => editorRef.current?.redo()} icon={<Redo2Icon className="h-3.5 w-3.5" />} />
          <Button size="sm" variant="secondary" onClick={format} loading={formatting} disabled={formatting || !source.trim()} title="Tidy the indentation and spacing (Shift+Alt+F)" aria-keyshortcuts="Shift+Alt+F">Format Code</Button>
          <Button size="sm" variant="ghost" onClick={() => edit(starter)} aria-label="Reset to starter code" title="Reset to starter code">Reset</Button>
          {current && isActive(current.state) && <Button size="sm" variant="secondary" onClick={simRun.cancel}>Cancel run</Button>}
          {!linkedAssignmentId && <Button size="sm" variant="secondary" onClick={() => setReviewOpen(true)} title="Send this program and its simulation to your Instructor">Submit for Review</Button>}
          {!linkedAssignmentId && <Link className="text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline" to="/coding-requests">My Requests</Link>}
          <Button size="sm" variant="primary" onClick={run} loading={simRun.starting} disabled={simRun.busy || unavailable || (Boolean(linkedAssignmentId) && !linked) || (Boolean(activityId) && !practice) || Boolean(detail?.lock_reason) || !source.trim()}>Run &amp; Evaluate</Button>
          <IdeFullscreenButton />
        </div>
      </header>
      {fromBlocks && <div role="status" data-testid="from-blocks-note" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink">This program was generated from your blocks. Edit it, then Run &amp; Evaluate. Nothing has been run or submitted.</div>}
      {activityId && practiceQuery.isError && <div role="alert" data-testid="practice-unavailable" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{practiceQuery.error instanceof ApiError ? practiceQuery.error.message : 'This practice could not be opened.'}</div>}
      {practice && practice.template.language === 'blockly' && <Navigate replace to={blocklyLabLessonPath(activityId)} />}
      {detail?.lock_reason && <div role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink">{detail.lock_reason}</div>}
      {blocklyAssignment && <div role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink" data-testid="blockly-assignment-redirect">“{blocklyAssignment.title}” is a Blockly assignment. Build it with blocks in the <Link className="font-semibold text-accent-ink underline" to={blocklyLabAssignmentPath(blocklyAssignment.classroomAssignmentId)}>Blockly Lab</Link>; it cannot be answered with Python.</div>}
      {unavailable && !blocklyAssignment && <div role="status" className="rounded-md border border-line bg-sunken px-3 py-2 text-sm text-ink">This assignment is not open for new Python runs. Your earlier runs stay visible.</div>}
      {(error ?? simRun.error) && <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error ?? simRun.error}</div>}
      {simRun.notice && (
        <div role="status" data-testid="run-notice" data-kind={simRun.notice.kind} className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-warn-soft px-3 py-2 text-sm text-warn">
          <span className="min-w-0 flex-1">{simRun.notice.message}</span>
          {simRun.active && <Button size="sm" variant="secondary" onClick={simRun.cancel}>Cancel run</Button>}
        </div>)}
      {(edited || failure) && (
        <div className="flex flex-wrap items-center gap-x-3 text-xs">
          {edited && <span className="text-warn" data-testid="previous-note">Previous result — Code modified. Run &amp; Evaluate again; earlier runs stay in Run History.</span>}
          {failure && !edited && <span className="min-w-0 max-w-full truncate text-danger" title={failure}>{failure}</span>}
        </div>)}
      {!wide && <Tabs<NarrowView> label="Lab view" value={view} onChange={setView} items={[{ id: 'code', label: 'Code' }, { id: 'sim', label: 'Simulation' }, { id: 'results', label: 'Results' }]} />}
      <div className="flex min-h-0 flex-1 gap-1.5">
        {wide && (
          <nav aria-label="Workspace panels" className="flex w-10 shrink-0 flex-col items-center gap-1 rounded-md border border-line bg-sunken py-1">
            {railButton(sidebarOpen ? 'Hide description' : 'Description & Robot API', <BookOpenIcon className="h-4 w-4" />, sidebarOpen, () => setSidebarChoice(!sidebarOpen))}
            {railButton(drawerOpen ? 'Collapse results panel' : 'Expand results panel', <TerminalIcon className="h-4 w-4" />, drawerOpen, () => setDrawerOpen(!drawerOpen))}
            {railButton(twinOpen ? 'Hide the Digital Twin' : 'Open the Digital Twin', <BoxIcon className="h-4 w-4" />, twinOpen, () => setTwinOpen(!twinOpen), !trajectory)}
          </nav>)}
        <div className="min-h-0 min-w-0 flex-1 overflow-auto">
          <div className="h-full min-h-[28rem]">
            <SplitPane direction="horizontal" split={wide} label="Resize editor and Digital Twin" storageKey="vista.pythonLab.v3.twin" initial={64} min={45} max={76}
              hideFirst={!wide && view === 'sim'} hideSecond={wide ? !twinOpen : view !== 'sim'} second={twin}
              first={<SplitPane direction="vertical" split={wide} label="Resize editor and results" storageKey="vista.pythonLab.v3.drawer" initial={68} min={35} max={82}
                hideFirst={!wide && view === 'results'} hideSecond={!wide && view !== 'results'} autoSecond={wide && !drawerOpen} second={drawer}
                first={<SplitPane direction="horizontal" split={wide} label="Resize description and code" storageKey="vista.pythonLab.v3.sidebar" initial={28} min={20} max={45}
                  hideFirst={!sidebarOpen} first={description} second={editor} />} />} />
          </div>
        </div>
      </div>
      {linkedAssignmentId && (
        <div className="rounded-lg border border-line bg-surface px-2 py-1.5" aria-label="Submit to an assignment" role="region" data-testid="submit-panel">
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
      {!linkedAssignmentId && <SubmitForReviewDialog open={reviewOpen} onClose={() => setReviewOpen(false)} token={token} job={current} currentSource={source} language="python" previousRequestId={reopened?.id} defaultTitle={reopened?.title ?? ''} />}
      <EditorStatusBar report={cursorReport}>
        <span data-testid="sim-status">{previous ? <Badge tone="warn" dot>Previous result — Code modified</Badge> : <Badge tone={STATUS_TONE[status]} dot>{status.replace('_', ' ')}</Badge>}</span>
        <span data-testid="run-phase">{simRun.starting ? 'Starting…' : current ? `${previous ? 'Previous run: ' : ''}${STATE_LABEL[current.state]}` : 'Not run yet'}</span>
        {current && current.attempts > 1 && <span>attempt {current.attempts}</span>}
      </EditorStatusBar>
    </div>);
}
