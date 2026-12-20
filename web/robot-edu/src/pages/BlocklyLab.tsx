import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useLessonPractice } from '../hooks/useLessonPractice';
import * as Blockly from 'blockly';
import { EditorStatusBar } from '../components/learning/EditorStatusBar';
import { IdeFullscreenButton, IdeNavButton } from '../components/layout/ideChrome';
import { SplitPane, useMediaQuery } from '../components/ui/SplitPane';
import { Tabs } from '../components/ui/Tabs';
import { Badge } from '../components/ui/Badge';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { inputClasses } from '../components/ui/Field';
import { EvaluationCard, SimulationRunPanel } from '../components/learning/SimulationRunPanel';
import { ContinueInPython } from '../components/learning/ContinueInPython';
import { BlocklyCanvas } from '../components/studio/BlocklyCanvas';
import { PRACTICAL_START_STATE, practicalToolbox } from '../components/studio/blocklyConfig';
import { useRole } from '../contexts/RoleContext';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { ApiError, assignmentApi, type ApiClassroomAssignment } from '../lib/api';
import { blocklyToPython, type BlocklyState } from '../lib/blocklyToPython';
import { pythonLabApi } from '../lib/pythonLabApi';
import { starterWorkspaceOf, canSubmit, describeFailure, isActive, isTerminal, STATE_LABEL, stateTone, lessonRefFromSearch, pickOrganizationId, pythonLabLessonActivityPath, type PythonAssignment, type PythonJob } from '../lib/pythonLabModel';
import { useSimulationRun } from '../hooks/useSimulationRun';
import { useRefreshStudentLearning } from '../queries/studentLearningQueries';
import { SubmitForReviewDialog } from '../components/learning/SubmitForReviewDialog';
import { codingStudioApi } from '../lib/codingStudioApi';

const PythonEditor = lazy(() => import('../components/learning/PythonEditor').then((m) => ({ default: m.PythonEditor })));
const DRAFT_KEY = 'vista.blocklyLab.workspace.v1';
type SideTab = 'python' | 'simulation';
type BottomTab = 'problems' | 'logs' | 'results';
type NarrowView = 'blocks' | 'python' | 'simulation' | 'results';
const readDraft = (key: string): BlocklyState | null => { try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as BlocklyState : null; } catch { return null; } };

/**
 * Student Blockly Lab (Level 1). The blocks generate the same `robot.*` Python as the Python Lab, so there is ONE pipeline: Run & Evaluate sends that Python to a
 * Simulation Edge (MuJoCo), the Digital Twin opens and replays the reported trajectory by itself, and the server's evaluation is shown. Running never submits and
 * nothing here can move a robot. Submit hands in the run shown (its Python and plan are the truth) together with the blocks, for the instructor to read.
 */
export function BlocklyLab() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const search = useLocation().search;
  const lessonRef = lessonRefFromSearch(search);
  const params = new URLSearchParams(search);
  const linkedAssignmentId = params.get('assignment') ?? '';
  /** `?activity=` opens the practical of a Guided Practice from its Lesson (no classroom assignment): runs belong to the activity, nothing is submitted or graded. */
  const activityId = linkedAssignmentId ? '' : params.get('activity') ?? '';
  const practiceQuery = useLessonPractice(activityId);
  const practice = practiceQuery.data ?? null;
  const reopenId = params.get('request') ?? '';
  const draftKey = linkedAssignmentId ? `${DRAFT_KEY}.${linkedAssignmentId}` : activityId ? `${DRAFT_KEY}.activity.${activityId}` : DRAFT_KEY;
  const organizationId = useMemo(() => pickOrganizationId(memberships), [memberships]);
  // The student's own draft wins; otherwise a linked assignment decides the starting blocks (constraints.starterWorkspace); otherwise the blank start block.
  const [initialState, setInitialState] = useState<Record<string, unknown> | null>(() => (readDraft(draftKey) as Record<string, unknown> | null) ?? (linkedAssignmentId || activityId ? null : PRACTICAL_START_STATE as Record<string, unknown>));
  const [detail, setDetail] = useState<ApiClassroomAssignment | null>(null);
  const [state, setState] = useState<BlocklyState>((initialState ?? PRACTICAL_START_STATE) as BlocklyState);
  const [assignments, setAssignments] = useState<PythonAssignment[] | null>(null);
  const [reflection, setReflection] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const refreshStudentLearning = useRefreshStudentLearning();
  const submitLock = useRef(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reopened, setReopened] = useState<{ id: string; title: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);
  // The blocks AS THEY WERE when Run & Evaluate was pressed: the server checks that they regenerate exactly the program that ran, so these (not later edits) are handed in.
  const ranState = useRef<BlocklyState | null>(null);
  const wide = useMediaQuery('(min-width: 1100px)');
  const [view, setView] = useState<NarrowView>('blocks');
  const [sideChoice, setSideChoice] = useState<SideTab>('python');
  const [sideOpen, setSideOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState<BottomTab>('problems');
  const [bottomChoice, setBottomChoice] = useState<boolean | null>(null);
  const [saved, setSaved] = useState<'none' | 'saved' | 'failed'>(() => (readDraft(draftKey) ? 'saved' : 'none'));
  const announced = useRef('');

  const linked = linkedAssignmentId ? assignments?.find((a) => a.classroomAssignmentId === linkedAssignmentId && a.language === 'blockly') ?? null : null;
  const unavailable = Boolean(linkedAssignmentId && assignments && !linked);
  const simRun = useSimulationRun({ token, organizationId: linked?.organizationId ?? practice?.organizationId ?? organizationId, lessonRef: lessonRef ?? practice?.lessonRef, classroomAssignmentId: linked?.classroomAssignmentId, activityId: practice ? activityId : undefined });
  const current: PythonJob | null = simRun.job;
  const generated = useMemo(() => blocklyToPython(state), [state]);

  useEffect(() => {
    if (!token) return;
    pythonLabApi.assignments(token).then(setAssignments).catch(() => setAssignments([]));
  }, [token]);

  useEffect(() => {
    if (!token || !linkedAssignmentId) return;
    let alive = true;
    Promise.resolve(assignmentApi.detail(linkedAssignmentId, token)).then((d) => d ?? null).catch(() => null).then((d) => {
      if (!alive) return;
      setDetail(d);
      setInitialState((current) => {
        if (current) return current;
        const starter = starterWorkspaceOf(d?.constraints);
        if (starter) setState(starter as BlocklyState);
        return (starter ?? PRACTICAL_START_STATE) as Record<string, unknown>;
      });
    });
    return () => { alive = false; };
  }, [token, linkedAssignmentId]);

  // A lesson practice starts from the template's own blocks; the student's own draft (already in `initialState`) always wins.
  useEffect(() => {
    if (!practice || practice.template.language !== 'blockly') return;
    setInitialState((current) => {
      if (current) return current;
      const starter = (practice.template.starterWorkspace ?? PRACTICAL_START_STATE) as Record<string, unknown>;
      setState(starter as BlocklyState);
      return starter;
    });
  }, [practice]);
  // The simulation finished: the Lesson's progress is read again (a passing run completes a Guided Practice).
  const wasActive = useRef(false);
  useEffect(() => { if (wasActive.current && !simRun.active && practice) void refreshStudentLearning(); wasActive.current = simRun.active; }, [simRun.active]); // eslint-disable-line react-hooks/exhaustive-deps

  // `?request=` reopens a program sent for review: its blocks are loaded and what is sent next is a NEW revision of it.
  useEffect(() => {
    if (!token || !reopenId) return;
    let alive = true;
    codingStudioApi.mineOne(token, reopenId).then((r) => {
      if (!alive || r.language !== 'blockly' || !r.blocklyWorkspace) return;
      setInitialState(r.blocklyWorkspace); setState(r.blocklyWorkspace as unknown as BlocklyState); setReopened({ id: r.id, title: r.title });
    }).catch(() => { /* not found: the canvas simply starts as usual */ });
    return () => { alive = false; };
  }, [token, reopenId]);

  const onChange = useCallback((event: Blockly.Events.Abstract) => {
    if (event.isUiEvent) return;
    const ws = workspaceRef.current;
    if (!ws) return;
    const next = Blockly.serialization.workspaces.save(ws) as BlocklyState;
    setState(next);
    try { localStorage.setItem(draftKey, JSON.stringify(next)); setSaved('saved'); } catch { setSaved('failed'); }
  }, [draftKey]);

  // ONE click: generate the Python, create the job once (the hook guards double clicks) and open the Digital Twin. Running never submits.
  const run = async () => {
    setError(null);
    if (!generated.ok) return;
    ranState.current = state;
    setSideChoice('simulation'); setSideOpen(true); setView('simulation');
    await simRun.run(generated.python);
  };
  const submit = async () => {
    if (!current || !linked || submitLock.current) return;
    submitLock.current = true; // a second click in the same tick is dropped before React re-renders the disabled button
    setSubmitting(true); setError(null);
    try {
      await pythonLabApi.submit(token, current.id, { classroomAssignmentId: linked.classroomAssignmentId, reflection: reflection.trim() || undefined, blocklyWorkspace: (ranState.current ?? state) as Record<string, unknown> });
      await simRun.reload();
      await refreshStudentLearning();
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not submit this run.'); }
    finally { submitLock.current = false; setSubmitting(false); }
  };

  const failure = current ? describeFailure(current) : null;
  const ownRun = Boolean(current && linked && current.assignmentContext?.classroomAssignmentId === linked.classroomAssignmentId);
  const problems = generated.ok ? [] : generated.problems;
  const warnings = generated.ok ? generated.warnings : [];
  const edited = Boolean(generated.ok && current?.source && current.source !== generated.python);
  // The shown run is of older blocks: a previous result, never the state of the blocks on screen.
  const previous = edited && !simRun.starting && Boolean(current && isTerminal(current.state));
  const side: SideTab = wide ? sideChoice : view === 'simulation' ? 'simulation' : 'python';
  const bottomOpen = bottomChoice ?? problems.length > 0;
  // The 3D viewer is created when the Simulation view is first needed and then kept.
  const viewerMounted = useRef(false);
  if (side === 'simulation' && (wide ? sideOpen : view === 'simulation')) viewerMounted.current = true;

  // When a run ends its result opens by itself.
  useEffect(() => {
    if (!current || !isTerminal(current.state) || announced.current === current.id) return;
    announced.current = current.id;
    setBottomTab('results'); setBottomChoice(true);
  }, [current]);

  const objectives = practice ? (practice.objectives.length ? practice.objectives.map((o) => `${o.code} — ${o.description}`) : practice.assignment.learningObjectives) : detail?.learning_objectives ?? [];
  const instructions = linked?.instructions ?? practice?.assignment.instructions;
  const problemList = (problems.length > 0 || warnings.length > 0) && (
    <ul className="space-y-0.5 text-xs" data-testid="blockly-problems">
      {problems.map((p) => <li key={p.code + p.message} className="text-danger">{p.message}</li>)}
      {warnings.map((w) => <li key={w.code} className="text-warn">{w.message}</li>)}
    </ul>);

  const canvas = (
    <section aria-label="Blocks" className="flex min-h-[22rem] min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-line bg-surface">
      <div className="relative min-h-0 flex-1">
        {initialState ? <BlocklyCanvas initialState={initialState} toolbox={practicalToolbox as Blockly.utils.toolbox.ToolboxDefinition} onReady={(ws) => { workspaceRef.current = ws; }} onChange={onChange} /> : <div className="h-full min-h-[18rem] animate-pulse bg-sunken" role="status" aria-busy="true"><span className="sr-only">Loading your starting blocks…</span></div>}
      </div>
      {!wide && problemList && <div className="max-h-24 overflow-auto border-t border-line px-3 py-2">{problemList}</div>}
    </section>
  );

  const panel = (id: BottomTab, children: React.ReactNode) => (
    <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} hidden={bottomTab !== id} className={bottomTab === id ? 'min-h-0 flex-1 overflow-auto p-2' : 'hidden'}>{children}</div>
  );
  const bottomShown = !wide || bottomOpen;
  const bottom = (
    <section aria-label="Program results" data-testid="results-drawer" data-open={bottomShown} className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-line bg-surface ${bottomShown ? 'flex-1' : ''}`}>
      <div className="flex items-center gap-2 border-b border-line px-2">
        <Tabs<BottomTab> label="Program results" size="sm" value={bottomTab} onChange={(next) => { setBottomTab(next); setBottomChoice(true); }} className="mr-auto min-w-0 shadow-none"
          items={[{ id: 'problems', label: 'Problems', count: problems.length + warnings.length, tone: problems.length ? 'danger' : 'warn' }, { id: 'logs', label: 'Logs' }, { id: 'results', label: 'Results' }]} />
        {wide && <Button size="sm" variant="ghost" aria-expanded={bottomOpen} onClick={() => setBottomChoice(!bottomOpen)}>{bottomOpen ? 'Hide panel' : 'Show panel'}</Button>}
      </div>
      <div className={bottomShown ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        {panel('problems', (wide && problemList) || <p className="text-sm text-ink-muted">{problemList ? 'The problems are listed under the blocks.' : 'No problems in your blocks.'}</p>)}
        {panel('logs', <pre className="whitespace-pre-wrap break-words rounded-md border border-line bg-sunken p-3 text-xs text-ink" data-testid="console">{current ? current.stdout || (isTerminal(current.state) ? '(no output)' : '…') : 'Run your blocks to see their output.'}</pre>)}
        {panel('results', <div className="space-y-2">
          {previous && <p className="text-xs font-semibold text-warn">Previous result — Code modified</p>}
          {failure && <p role={previous ? undefined : 'alert'} className={`break-words text-sm ${previous ? 'text-ink-muted' : 'text-danger'}`}>{failure}</p>}
          {current ? <EvaluationCard job={current} /> : <p className="text-sm text-ink-muted">The evaluation appears here after a run.</p>}
        </div>)}
      </div>
    </section>
  );

  const sideColumn = (
    <section aria-label="Python and simulation" className="flex min-h-[22rem] min-w-0 flex-1 flex-col overflow-hidden rounded-md border border-line bg-surface">
      {wide && (
        <div className="flex items-center gap-2 border-b border-line px-2">
          <Tabs<SideTab> label="Side panel" size="sm" value={side} onChange={setSideChoice} className="mr-auto min-w-0 shadow-none" items={[{ id: 'python', label: 'Python code' }, { id: 'simulation', label: 'Simulation' }]} />
          <Button size="sm" variant="ghost" onClick={() => setSideOpen(false)} aria-label="Hide side panel">Close</Button>
        </div>)}
      <div className={side === 'python' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        {generated.ok ? (
          <section aria-label="Generated Python" data-testid="generated-python-panel" className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-1">
              <h2 className="mr-auto text-label text-ink">Python generated from your blocks <span className="font-normal text-ink-muted">(read-only)</span></h2>
              <ContinueInPython python={generated.python} token={token} assignments={assignments ?? []} fromBlocklyAssignment={Boolean(linkedAssignmentId)} />
            </div>
            <div className="min-h-0 flex-1" data-testid="generated-python">
              <Suspense fallback={<div className="h-full animate-pulse bg-sunken" aria-busy="true" />}>
                <PythonEditor value={generated.python} readOnly height="100%" fill testId="generated-python-editor" label="Generated Python code" />
              </Suspense>
            </div>
          </section>
        ) : (
          <section aria-label="Generated Python" className="px-3 py-2" data-testid="generated-python">
            <h2 className="text-label text-ink">Python generated from your blocks <span className="font-normal text-ink-muted">(read-only)</span></h2>
            <p className="mt-0.5 text-sm text-ink-muted" data-testid="generated-python-editor">Fix the problems listed for your blocks to see the Python here.</p>
          </section>
        )}
      </div>
      <div aria-label="Simulation workspace" role="region" className={side === 'simulation' ? 'min-h-0 flex-1 overflow-auto p-2' : 'hidden'}>
        {viewerMounted.current && <SimulationRunPanel job={current} starting={simRun.starting} notice={simRun.notice} onCancel={simRun.cancel} previous={previous} hideEvaluation />}
      </div>
    </section>
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5 p-1.5">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-line bg-surface px-3 py-1.5" role="toolbar" aria-label="Program toolbar">
        <IdeNavButton />
        <Link className="text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline" to={linkedAssignmentId ? `/my-learning/${linkedAssignmentId}` : practice ? `/courses/${practice.courseId}/lessons/${practice.lessonId}/activities/${practice.activityId}` : '/my-learning'}>{linkedAssignmentId ? '← Back to the assignment' : practice ? '← Back to the lesson' : '← My Learning'}</Link>
        <h1 className="min-w-0 break-words text-sm font-semibold text-ink">{linked ? linked.title : practice ? practice.assignment.title : 'Coding Studio'}</h1>
        <Badge tone="outline">{linkedAssignmentId ? 'Blockly practical' : practice ? 'Lesson practice' : 'Practice'}</Badge>
        {(lessonRef ?? practice?.lessonRef) && <p className="text-sm text-ink-muted">From lesson: <span className="font-medium text-ink">{lessonRef ?? practice?.lessonRef}</span></p>}
        {saved !== 'none' && <span data-testid="save-state" className={`text-xs ${saved === 'saved' ? 'text-ink-muted' : 'text-danger'}`}>{saved === 'saved' ? 'Draft saved in this browser' : 'This browser could not save the draft'}</span>}
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
          {!linkedAssignmentId && !practice && <Link className="text-xs text-ink-muted underline-offset-4 hover:text-ink hover:underline" to="/studio" title="Block programs saved in this browser, with the 2D preview">My saved programs</Link>}
          {wide && !sideOpen && <Button size="sm" variant="ghost" onClick={() => setSideOpen(true)}>Show side panel</Button>}
          {current && isActive(current.state) && <Button size="sm" variant="secondary" onClick={simRun.cancel}>Cancel run</Button>}
          {!linkedAssignmentId && <Button size="sm" variant="secondary" onClick={() => setReviewOpen(true)} title="Send these blocks and their simulation to your Instructor">Submit for Review</Button>}
          {!linkedAssignmentId && <Link className="text-xs text-ink-muted underline-offset-4 hover:text-ink hover:underline" to="/coding-requests">My Requests</Link>}
          <Button size="sm" variant="primary" onClick={run} loading={simRun.starting} disabled={simRun.busy || unavailable || (Boolean(activityId) && !practice) || !generated.ok}>Run &amp; Evaluate</Button>
          <IdeFullscreenButton />
        </div>
      </header>
      {(instructions || objectives.length > 0 || practice) && (
        <details open={(instructions?.length ?? 0) <= 240} className="group rounded-md border border-line bg-surface px-3 py-1 text-sm text-ink-muted">
          <summary className="cursor-pointer select-none text-label text-ink">Instructions{objectives.length > 0 ? ' and learning objectives' : ''}</summary>
          <div className="max-h-32 space-y-2 overflow-auto py-1.5">
            {practice && <p role="note" data-testid="practice-notice" className="rounded-md border border-line bg-sunken px-2 py-1 text-ink">{practice.notice.message}</p>}
            {instructions && <p className="whitespace-pre-wrap" data-testid="blockly-instructions">{instructions}</p>}
            {practice && practice.template.hints.length > 0 && <details><summary className="cursor-pointer font-medium text-ink">Hints ({practice.template.hints.length})</summary><ol className="mt-1 list-decimal pl-5">{practice.template.hints.map((h) => <li key={h}>{h}</li>)}</ol></details>}
            {objectives.length > 0 && <section aria-label="Learning objectives" className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5"><h2 className="font-medium text-ink">Learning objectives</h2><ul className="flex flex-wrap gap-x-4">{objectives.map((o) => <li key={o} className="before:mr-1.5 before:content-['•']">{o}</li>)}</ul></section>}
          </div>
        </details>)}
      {!linkedAssignmentId && <SubmitForReviewDialog open={reviewOpen} onClose={() => setReviewOpen(false)} token={token} job={current} currentSource={generated.ok ? generated.python : ''} language="blockly" blocklyWorkspace={(ranState.current ?? state) as unknown as Record<string, unknown>} previousRequestId={reopened?.id} defaultTitle={reopened?.title ?? ''} />}
      {unavailable && <Alert tone="info">This Blockly assignment is not open for new runs.</Alert>}
      {activityId && practiceQuery.isError && <Alert tone="danger">{practiceQuery.error instanceof ApiError ? practiceQuery.error.message : 'This practice could not be opened.'}</Alert>}
      {practice && practice.template.language === 'python' && <Navigate replace to={pythonLabLessonActivityPath(activityId)} />}
      {(error ?? simRun.error) && <Alert tone="danger">{error ?? simRun.error}</Alert>}
      {edited && <p className="text-xs text-warn" data-testid="previous-note">Previous result — Code modified. Run &amp; Evaluate again to update it.</p>}
      {!wide && <Tabs<NarrowView> label="Lab view" value={view} onChange={(next) => { setView(next); if (next === 'results' && bottomTab === 'problems' && current) setBottomTab('results'); }} items={[{ id: 'blocks', label: 'Blocks' }, { id: 'python', label: 'Python' }, { id: 'simulation', label: 'Simulation' }, { id: 'results', label: 'Results' }]} />}
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="h-full min-h-[24rem]">
          <SplitPane direction="horizontal" split={wide} label="Resize blocks and side panel" storageKey="vista.blocklyLab.v1.side" initial={68} min={50} max={78}
            hideFirst={!wide && (view === 'python' || view === 'simulation')} hideSecond={wide ? !sideOpen : view !== 'python' && view !== 'simulation'} second={sideColumn}
            first={<SplitPane direction="vertical" split={wide} label="Resize blocks and results" storageKey="vista.blocklyLab.v1.bottom" initial={74} min={45} max={85}
              hideFirst={!wide && view === 'results'} hideSecond={!wide && view !== 'results'} autoSecond={wide && !bottomOpen} first={canvas} second={bottom} />} />
        </div>
      </div>
      {linkedAssignmentId && (
        <div className="rounded-md border border-line bg-surface px-2 py-1.5" aria-label="Submit to an assignment" role="region" data-testid="submit-panel">
          {current?.submission?.submissionId && ownRun ? (
            <p className="text-sm text-ok" data-testid="submitted-note">Submitted to your instructor. Your grade appears in My Learning after your instructor releases it. Nothing is graded automatically.</p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <label className="min-w-0 flex-1 text-xs text-ink-muted"><span className="sr-only">Reflection (optional)</span>
                <input className={`${inputClasses} py-1.5`} placeholder="Reflection (optional)" title="Running never submits anything by itself." maxLength={5000} value={reflection} onChange={(e) => setReflection(e.target.value)} /></label>
              <Button size="sm" variant="secondary" onClick={submit} loading={submitting} disabled={submitting || !ownRun || !canSubmit(current)}>Submit to assignment</Button>
              <p className="w-full text-xs text-ink-muted">{!ownRun || !canSubmit(current) ? 'A run can be handed in once its simulation has completed.' : edited ? 'Submitting hands in the run shown and the blocks it was made from, not your later edits.' : 'Submitting hands in the run shown and your blocks.'}</p>
            </div>)}
        </div>)}
      <EditorStatusBar language="Blockly">
        <Badge tone={previous ? 'warn' : current && !simRun.starting ? stateTone(current.state) : 'neutral'} dot>{previous ? 'Previous result — Code modified' : simRun.starting ? 'STARTING' : current?.state ?? 'IDLE'}</Badge>
        {current && <span>{previous ? 'Previous run: ' : ''}{STATE_LABEL[current.state]}</span>}
      </EditorStatusBar>
    </div>);
}
