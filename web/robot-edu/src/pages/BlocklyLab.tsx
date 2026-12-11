import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import * as Blockly from 'blockly';
import { Badge } from '../components/ui/Badge';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { inputClasses } from '../components/ui/Field';
import { SimulationRunPanel } from '../components/learning/SimulationRunPanel';
import { ContinueInPython } from '../components/learning/ContinueInPython';
import { BlocklyCanvas } from '../components/studio/BlocklyCanvas';
import { PRACTICAL_START_STATE, practicalToolbox } from '../components/studio/blocklyConfig';
import { useRole } from '../contexts/RoleContext';
import { useSupabaseSession } from '../contexts/SupabaseSessionContext';
import { ApiError, assignmentApi, type ApiClassroomAssignment } from '../lib/api';
import { blocklyToPython, type BlocklyState } from '../lib/blocklyToPython';
import { pythonLabApi } from '../lib/pythonLabApi';
import { starterWorkspaceOf, canSubmit, describeFailure, evaluationOf, isActive, lessonRefFromSearch, pickOrganizationId, type PythonAssignment, type PythonJob } from '../lib/pythonLabModel';
import { useSimulationRun } from '../hooks/useSimulationRun';

const PythonEditor = lazy(() => import('../components/learning/PythonEditor').then((m) => ({ default: m.PythonEditor })));
const DRAFT_KEY = 'vista.blocklyLab.workspace.v1';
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
  const draftKey = linkedAssignmentId ? `${DRAFT_KEY}.${linkedAssignmentId}` : DRAFT_KEY;
  const organizationId = useMemo(() => pickOrganizationId(memberships), [memberships]);
  // The student's own draft wins; otherwise a linked assignment decides the starting blocks (constraints.starterWorkspace); otherwise the blank start block.
  const [initialState, setInitialState] = useState<Record<string, unknown> | null>(() => (readDraft(draftKey) as Record<string, unknown> | null) ?? (linkedAssignmentId ? null : PRACTICAL_START_STATE as Record<string, unknown>));
  const [detail, setDetail] = useState<ApiClassroomAssignment | null>(null);
  const [state, setState] = useState<BlocklyState>((initialState ?? PRACTICAL_START_STATE) as BlocklyState);
  const [assignments, setAssignments] = useState<PythonAssignment[] | null>(null);
  const [reflection, setReflection] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const workspaceRef = useRef<Blockly.WorkspaceSvg | null>(null);
  // The blocks AS THEY WERE when Run & Evaluate was pressed: the server checks that they regenerate exactly the program that ran, so these (not later edits) are handed in.
  const ranState = useRef<BlocklyState | null>(null);

  const linked = linkedAssignmentId ? assignments?.find((a) => a.classroomAssignmentId === linkedAssignmentId && a.language === 'blockly') ?? null : null;
  const unavailable = Boolean(linkedAssignmentId && assignments && !linked);
  const simRun = useSimulationRun({ token, organizationId: linked?.organizationId ?? organizationId, lessonRef, classroomAssignmentId: linked?.classroomAssignmentId });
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

  const onChange = useCallback((event: Blockly.Events.Abstract) => {
    if (event.isUiEvent) return;
    const ws = workspaceRef.current;
    if (!ws) return;
    const next = Blockly.serialization.workspaces.save(ws) as BlocklyState;
    setState(next);
    try { localStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* optional convenience */ }
  }, [draftKey]);

  // ONE click: generate the Python, create the job once (the hook guards double clicks) and open the Digital Twin. Running never submits.
  const run = async () => {
    setError(null);
    if (!generated.ok) return;
    ranState.current = state;
    await simRun.run(generated.python);
  };
  const submit = async () => {
    if (!current || !linked) return;
    setSubmitting(true); setError(null);
    try {
      await pythonLabApi.submit(token, current.id, { classroomAssignmentId: linked.classroomAssignmentId, reflection: reflection.trim() || undefined, blocklyWorkspace: (ranState.current ?? state) as Record<string, unknown> });
      await simRun.reload();
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not submit this run.'); }
    finally { setSubmitting(false); }
  };

  const failure = current ? describeFailure(current) : null;
  const ownRun = Boolean(current && linked && current.assignmentContext?.classroomAssignmentId === linked.classroomAssignmentId);
  const problems = generated.ok ? [] : generated.problems;
  const edited = Boolean(generated.ok && current?.source && current.source !== generated.python);

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {linkedAssignmentId && <Link className="text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline" to={`/my-learning/${linkedAssignmentId}`}>← Back to the assignment</Link>}
        <h1 className="min-w-0 break-words text-section-title text-lg text-ink">{linked ? linked.title : 'Blockly Lab'}</h1>
        <Badge tone="outline">{linkedAssignmentId ? 'Blockly practical' : 'Practice'}</Badge><Badge tone="accent">SIMULATION</Badge><Badge tone="outline">No robot connected</Badge>
        {lessonRef && <p className="text-sm text-ink-muted">From lesson: <span className="font-medium text-ink">{lessonRef}</span></p>}
      </header>
      {(linked?.instructions || (detail?.learning_objectives?.length ?? 0) > 0) && (
        <details open={(linked?.instructions?.length ?? 0) <= 240} className="group rounded-md border border-line bg-surface px-3 py-1.5 text-sm text-ink-muted">
          <summary className="cursor-pointer select-none text-label text-ink">Instructions{(detail?.learning_objectives?.length ?? 0) > 0 ? ' and learning objectives' : ''}</summary>
          <div className="max-h-40 space-y-2 overflow-auto py-2">
            {linked?.instructions && <p className="whitespace-pre-wrap" data-testid="blockly-instructions">{linked.instructions}</p>}
            {(detail?.learning_objectives?.length ?? 0) > 0 && <section aria-label="Learning objectives" className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5"><h2 className="font-medium text-ink">Learning objectives</h2><ul className="flex flex-wrap gap-x-4">{detail!.learning_objectives!.map((o) => <li key={o} className="before:mr-1.5 before:content-['•']">{o}</li>)}</ul></section>}
          </div>
        </details>)}
      {unavailable && <Alert tone="info">This Blockly assignment is not open for new runs.</Alert>}
      {(error ?? simRun.error) && <Alert tone="danger">{error ?? simRun.error}</Alert>}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 overflow-auto lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section aria-label="Blocks" className="flex min-h-[30rem] min-w-0 flex-col overflow-hidden rounded-lg border border-line bg-surface">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
            <h2 className="mr-auto text-sm font-semibold text-ink">Blocks</h2>
            {current && isActive(current.state) && <Button size="sm" variant="secondary" onClick={simRun.cancel}>Cancel run</Button>}
            <Button size="sm" variant="primary" onClick={run} loading={simRun.starting} disabled={simRun.busy || unavailable || !generated.ok}>Run &amp; Evaluate</Button>
          </div>
          <div className="relative min-h-[22rem] flex-1">
            {initialState ? <BlocklyCanvas initialState={initialState} toolbox={practicalToolbox as Blockly.utils.toolbox.ToolboxDefinition} onReady={(ws) => { workspaceRef.current = ws; }} onChange={onChange} /> : <div className="h-full min-h-[18rem] animate-pulse bg-sunken" role="status" aria-busy="true"><span className="sr-only">Loading your starting blocks…</span></div>}
          </div>
          {(problems.length > 0 || (generated.ok && generated.warnings.length > 0)) && (
            <ul className="space-y-0.5 border-t border-line px-3 py-2 text-xs" data-testid="blockly-problems">
              {problems.map((p) => <li key={p.code + p.message} className="text-danger">{p.message}</li>)}
              {generated.ok && generated.warnings.map((w) => <li key={w.code} className="text-warn">{w.message}</li>)}
            </ul>)}
        </section>
        <div className="flex min-w-0 flex-col gap-2">
          {generated.ok ? (
            // 11rem (176px) with code: about eight readable lines, longer programs scroll inside the editor. An empty program takes one line instead (below).
            <section aria-label="Generated Python" data-testid="generated-python-panel" className="flex h-44 min-w-0 shrink-0 flex-col overflow-hidden rounded-lg border border-line bg-surface">
              <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-3 py-1">
                <h2 className="mr-auto text-label text-ink">Python generated from your blocks <span className="font-normal text-ink-muted">(read-only)</span></h2>
                <ContinueInPython python={generated.python} token={token} assignments={assignments ?? []} fromBlocklyAssignment={Boolean(linkedAssignmentId)} />
              </div>
              <div className="min-h-0 flex-1" data-testid="generated-python">
                <Suspense fallback={<div className="h-full animate-pulse bg-white" aria-busy="true" />}>
                  <PythonEditor value={generated.python} readOnly height="100%" fill testId="generated-python-editor" label="Generated Python code" />
                </Suspense>
              </div>
            </section>
          ) : (
            <section aria-label="Generated Python" className="shrink-0 rounded-lg border border-line bg-surface px-3 py-2" data-testid="generated-python">
              <h2 className="text-label text-ink">Python generated from your blocks <span className="font-normal text-ink-muted">(read-only)</span></h2>
              <p className="mt-0.5 text-sm text-ink-muted" data-testid="generated-python-editor">Fix the problems listed under the blocks to see the Python here.</p>
            </section>
          )}
          {/* With a verdict to read the panel needs room for the Twin, its controls AND the evaluation checks; the lab page scrolls instead of squeezing them into an inner scroller. */}
          <section aria-label="Simulation workspace" className={`flex ${current && evaluationOf(current) ? 'min-h-[38rem]' : 'min-h-[22rem]'} min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-surface`}>
            {(edited || failure) && <div className="border-b border-line px-3 py-1">
              {edited && <p className="text-xs text-warn">The blocks changed after this run. Run &amp; Evaluate again to update the result.</p>}
              {failure && <p role="alert" className="break-words text-sm text-danger">{failure}</p>}
            </div>}
            <div className="min-h-0 flex-1 overflow-auto p-2"><SimulationRunPanel job={current} starting={simRun.starting} notice={simRun.notice} onCancel={simRun.cancel} /></div>
            {linkedAssignmentId && (
              <div className="border-t border-line bg-sunken/50 px-3 py-2" aria-label="Submit to an assignment" role="region" data-testid="submit-panel">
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
          </section>
        </div>
      </div>
    </div>);
}
