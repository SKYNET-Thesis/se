import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronLeftIcon } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { inputClasses } from '../../components/ui/Field';
import { LoadingState } from '../../components/ui/LoadingState';
import { PageHeader } from '../../components/ui/PageHeader';
import { PythonSourceViewer } from '../../components/learning/PythonSourceViewer';
import { PythonSimulationEvidence } from '../../components/teacher/PythonSimulationEvidence';
import { RobotExecutionPanel } from '../../components/robot/RobotExecutionPanel';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { useRefreshCodingReviewBadge } from '../../hooks/useCodingReviewBadge';
import { ApiError } from '../../lib/api';
import { EXECUTION_LABEL, REVIEW_LABEL, codingStudioApi, executionTone, reviewTone, type CodingRequestInstructorDetail } from '../../lib/codingStudioApi';

const BlocklyCanvas = lazy(() => import('../../components/studio/BlocklyCanvas').then((m) => ({ default: m.BlocklyCanvas })));
const CLOSED = new Set(['REVIEWED', 'REJECTED', 'CHANGES_REQUESTED']);

/** One Coding Studio request: the frozen program, the MuJoCo evidence, the assessment, and — as a separate decision — approval for a real robot. */
export function TeacherCodingRequestDetail() {
  const { requestId = '' } = useParams();
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const [item, setItem] = useState<CodingRequestInstructorDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [score, setScore] = useState('');
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(() => codingStudioApi.detail(token, requestId).then((d) => { setItem(d); setError(null); return d; }).catch((e) => { setError(e instanceof ApiError ? e.message : 'Could not load this request.'); return null; }), [token, requestId]);
  useEffect(() => { if (token) void load().then((d) => { if (d) { setScore(d.score === null ? '' : String(d.score)); setFeedback(d.feedback ?? ''); } }); }, [token, requestId]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshBadge = useRefreshCodingReviewBadge();
  const act = async (label: string, run: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setActionError(null); setNotice(null);
    try { await run(); setNotice(label); refreshBadge(); await load(); } catch (e) { setActionError(e instanceof ApiError ? e.message : 'That did not work.'); } finally { setBusy(false); }
  };
  const numeric = score.trim() === '' ? null : Number(score);
  const scoreOk = numeric === null || (Number.isFinite(numeric) && numeric >= 0 && numeric <= 100);
  const body = { score: numeric, feedback: feedback.trim() || null };

  if (error) return <div className="mx-auto max-w-4xl p-4"><Alert tone="danger">{error}</Alert></div>;
  if (!item) return <div className="p-4"><LoadingState /></div>;
  const closed = CLOSED.has(item.reviewStatus);
  const approvable = !item.superseded && item.reviewStatus !== 'REJECTED' && item.reviewStatus !== 'CHANGES_REQUESTED';

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4" data-testid="coding-request-detail">
      <Link to="/teacher/coding-studio" className="inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink"><ChevronLeftIcon className="h-4 w-4" />Coding Studio requests</Link>
      <PageHeader title={item.title} description={`${item.student.name} · ${item.classroomName} · ${item.language === 'blockly' ? 'Blockly' : 'Python'} · revision ${item.revisionNumber}`}
        actions={<><Badge tone="outline">Coding Studio</Badge><Badge tone={reviewTone(item.reviewStatus)}>{REVIEW_LABEL[item.reviewStatus]}</Badge></>} />
      {item.superseded && <Alert tone="warn" title="Replaced by a newer revision">The student sent a corrected version. Review that one; this revision can no longer be approved for a robot.</Alert>}
      {item.description && <section aria-label="Objective"><h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Student's objective</h2><p className="mt-1 whitespace-pre-wrap text-sm text-ink">{item.description}</p></section>}

      <section aria-label="Program" className="space-y-3 rounded-lg border border-line bg-surface p-4">
        <h2 className="text-sm font-semibold text-ink">Program as submitted <span className="font-normal text-ink-muted">(read only, frozen)</span></h2>
        {item.language === 'blockly' && item.blocklyWorkspace && (
          <div className="relative h-72 overflow-hidden rounded-md border border-line" data-testid="blockly-readonly">
            <Suspense fallback={<LoadingState />}><BlocklyCanvas key={item.id} initialState={item.blocklyWorkspace} readOnly onReady={(w) => { (w as unknown as { zoomToFit?: () => void }).zoomToFit?.(); }} /></Suspense>
          </div>)}
        <PythonSourceViewer source={item.language === 'blockly' ? item.generatedPython ?? item.source : item.source} />
        <p className="break-all font-mono text-xs text-ink-muted">Source SHA-256 {item.sourceSha256}<br />Plan SHA-256 {item.planSha256}</p>
      </section>

      <section aria-label="Simulation evidence" className="rounded-lg border border-line bg-surface p-4">
        <h2 className="text-sm font-semibold text-ink">Simulation evidence</h2>
        {item.simulationEvidence
          ? <PythonSimulationEvidence evidence={item.simulationEvidence as never} language={item.language} />
          : <p className="mt-2 text-sm text-warn">The simulation report is not available. Do not approve this program for a robot.</p>}
        <p className="mt-2 text-xs text-ink-muted">{!item.simulation.verdict || item.simulation.verdict === 'NOT_EVALUATED' ? 'Free practice — no automatic grading' : `Verdict: ${item.simulation.verdict}`} · {item.simulation.steps ?? '—'} steps</p>
      </section>

      <section aria-label="Assessment" className="space-y-3 rounded-lg border border-line bg-surface p-4">
        <h2 className="text-sm font-semibold text-ink">Assessment <Badge tone="outline">Separate from the Gradebook</Badge></h2>
        <p className="text-xs text-ink-muted">This score is shown to the student only. It never changes course progress, assignment completion, a Gradebook or a quiz, and it never approves a robot.</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-ink-muted">Score (0–100)<input className={`${inputClasses} mt-1 w-28`} inputMode="decimal" value={score} disabled={closed} onChange={(e) => setScore(e.target.value)} aria-invalid={!scoreOk} /></label>
        </div>
        <label className="block text-xs text-ink-muted">Feedback<textarea className={`${inputClasses} mt-1`} rows={4} maxLength={4000} value={feedback} disabled={closed} onChange={(e) => setFeedback(e.target.value)} /></label>
        {!scoreOk && <p role="alert" className="text-xs text-danger">The score must be a number from 0 to 100.</p>}
        {notice && <Alert tone="ok">{notice}</Alert>}
        {actionError && <Alert tone="danger">{actionError}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy || closed || !scoreOk} onClick={() => act('Assessment saved. The student cannot see it yet.', () => codingStudioApi.saveAssessment(token, item.id, body))}>Save Assessment</Button>
          <Button disabled={busy || closed || !scoreOk || numeric === null || !feedback.trim()} onClick={() => act('Feedback published to the student.', () => codingStudioApi.publish(token, item.id, body))}>Publish Feedback</Button>
          <Button variant="secondary" disabled={busy || closed || !feedback.trim()} onClick={() => act('Changes requested.', () => codingStudioApi.requestChanges(token, item.id, feedback.trim()))}>Request Changes</Button>
          <Button variant="danger" disabled={busy || closed || !feedback.trim()} onClick={() => act('Request rejected.', () => codingStudioApi.reject(token, item.id, feedback.trim()))}>Reject</Button>
        </div>
        {closed && <p className="text-xs text-ink-muted">This review is closed. The student can send a corrected revision, which is reviewed again.</p>}
      </section>

      {approvable
        ? <RobotExecutionPanel source="coding_studio" submissionId={item.id} classroomId={item.classroomId} token={token}
            summary={{ student: item.student.name, assignment: `Coding Studio · ${item.title}`, language: item.language === 'blockly' ? 'Blockly' : 'Python', commands: item.plan?.steps?.length ?? null, sourceSha256: item.sourceSha256 }} />
        : <p className="text-sm text-ink-muted" data-testid="no-robot-approval">This request cannot be approved for a robot ({item.superseded ? 'a newer revision exists' : item.reviewStatus === 'REJECTED' ? 'it was rejected' : 'changes were requested'}).</p>}

      <section aria-label="Execution" className="text-sm"><h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Robot execution</h2>
        <p className="mt-1"><Badge tone={executionTone(item.execution.status)}>{EXECUTION_LABEL[item.execution.status]}</Badge></p></section>

      <section aria-label="Review history"><h2 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Review history</h2>
        <ol className="mt-2 space-y-1 text-sm">{item.history.map((h, i) => <li key={i}>{new Date(h.at).toLocaleString()} · {h.action.replace(/_/g, ' ').toLowerCase()}{h.actorName ? ` · ${h.actorName}` : ''}{h.toStatus ? ` → ${h.toStatus.replace('_', ' ').toLowerCase()}` : ''}</li>)}</ol></section>
    </div>
  );
}
