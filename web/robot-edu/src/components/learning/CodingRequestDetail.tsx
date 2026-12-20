import { Suspense, lazy } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '../ui/Alert';
import { Badge } from '../ui/Badge';
import { LoadingState } from '../ui/LoadingState';
import { PythonSimulationEvidence } from '../teacher/PythonSimulationEvidence';
import { PythonSourceViewer } from './PythonSourceViewer';
import { instructorCell } from '../../lib/codingStudioModel';
import { EXECUTION_LABEL, REVIEW_LABEL, executionTone, reviewTone, type CodingRequestStudentDetail } from '../../lib/codingStudioApi';

const BlocklyCanvas = lazy(() => import('../studio/BlocklyCanvas').then((m) => ({ default: m.BlocklyCanvas })));

const ACTION_LABEL: Record<string, string> = {
  SUBMITTED: 'Sent for review', FEEDBACK_PUBLISHED: 'Feedback published', CHANGES_REQUESTED: 'Changes requested', REJECTED: 'Rejected',
  ROBOT_APPROVED: 'Robot demonstration approved', ROBOT_REJECTED: 'Robot demonstration declined',
};
const when = (iso: string) => new Date(iso).toLocaleString();
const shortHash = (hash: string) => `${hash.slice(0, 12)}…${hash.slice(-6)}`;

function Section({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return <section aria-label={title} data-testid={testId} className="space-y-2"><h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{title}</h3>{children}</section>;
}

/** The whole of one Coding Studio request as its Student sees it. Everything here is the frozen hand-in: nothing in it can be edited; a correction is a new revision. */
export function CodingRequestDetail({ detail, loading, error }: { detail: CodingRequestStudentDetail | null; loading: boolean; error: string | null }) {
  if (loading && !detail) return <div className="p-4" data-testid="request-detail-loading"><LoadingState /></div>;
  if (error) return <div className="p-4" data-testid="request-detail-error"><Alert tone="warn">{error}</Alert></div>;
  if (!detail) return null;
  const who = instructorCell(detail);
  const sim = detail.simulation as unknown as { ok?: boolean; verdict?: string | null } | undefined;
  const latest = detail.execution.history[0];
  const language = detail.language === 'blockly' ? 'Blockly' : 'Python';
  const pythonShown = detail.language === 'blockly' ? detail.generatedPython ?? detail.source : detail.source;
  return (
    <div className="space-y-5 p-4" data-testid="request-detail" role="region" aria-label={`Details of ${detail.title}`}>
      <header className="space-y-1">
        <h2 className="break-words text-base font-semibold text-ink">{detail.title}</h2>
        <p className="text-sm text-ink-muted">{detail.classroomName} · {language} · revision {detail.revisionNumber}{detail.superseded ? ' · replaced by a newer revision' : ''} · sent {when(detail.submittedAt)}</p>
        <p className="text-sm text-ink-muted">Sent to <span className="font-medium text-ink">{who.sentTo}</span>{who.reviewedBy ? <> · reviewed by <span className="font-medium text-ink">{who.reviewedBy}</span></> : null}</p>
        {detail.description ? <p className="whitespace-pre-wrap pt-1 text-sm text-ink">{detail.description}</p> : <p className="pt-1 text-sm text-ink-muted">No description was added.</p>}
      </header>

      <Section title="Assessment" testId="request-assessment">
        <p className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={reviewTone(detail.reviewStatus)}>{REVIEW_LABEL[detail.reviewStatus]}</Badge>
          {detail.score !== null ? <span className="tabular-nums font-semibold text-ink">{detail.score} / {detail.scoreMax}</span> : <span className="text-ink-muted">No score published yet.</span>}</p>
        {detail.feedback
          ? <Alert tone={detail.reviewStatus === 'REJECTED' ? 'danger' : detail.reviewStatus === 'CHANGES_REQUESTED' ? 'warn' : 'info'} title="Instructor feedback"><span className="whitespace-pre-wrap">{detail.feedback}</span></Alert>
          : <p className="text-sm text-ink-muted">No feedback has been published yet.</p>}
      </Section>

      <Section title="Program as sent (read only)" testId="request-program">
        {detail.language === 'blockly' && detail.blocklyWorkspace && (
          <div className="h-64 overflow-hidden rounded-md border border-line" data-testid="request-blocks">
            <Suspense fallback={<LoadingState />}><BlocklyCanvas key={detail.id} initialState={detail.blocklyWorkspace} readOnly onReady={(w) => { (w as unknown as { zoomToFit?: () => void }).zoomToFit?.(); }} /></Suspense>
          </div>)}
        <p className="text-xs text-ink-muted">{detail.language === 'blockly' ? 'Python generated from your blocks' : 'Python source'}</p>
        <PythonSourceViewer source={pythonShown} />
        <p className="font-mono text-xs text-ink-muted" title={detail.sourceSha256}>SHA-256 {shortHash(detail.sourceSha256)}</p>
      </Section>

      <Section title="Simulation" testId="request-simulation">
        {detail.simulationEvidence
          ? <PythonSimulationEvidence evidence={detail.simulationEvidence as never} language={detail.language} />
          : <p className="text-sm text-ink-muted">{sim?.ok === undefined ? 'No simulation report is available.' : `Simulation ${sim.ok ? 'PASS' : 'FAIL'}. The recorded motion is not available for replay.`}</p>}
      </Section>

      <Section title="Robot demonstration" testId="request-robot">
        {!latest ? <p className="text-sm text-ink-muted">Not approved. An Instructor decides separately whether a program may run on a robot; a new revision needs its own approval.</p> : (
          <ul className="space-y-1 text-sm">{detail.execution.history.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-2"><Badge tone={executionTone(h.status)}>{EXECUTION_LABEL[h.status]}</Badge>
              <span className="text-ink-muted">{when(h.createdAt)} · {h.physical ? 'real robot' : 'practice run (no real robot)'}{h.stepsDone !== null && h.stepsDone !== undefined ? ` · ${h.stepsDone} steps` : ''}{h.finishedAt ? ` · finished ${when(h.finishedAt)}` : ''}</span></li>))}</ul>)}
      </Section>

      {detail.history && detail.history.length > 0 && (
        <Section title="Review history" testId="request-history">
          <ol className="space-y-1 text-sm">{detail.history.map((h, i) => <li key={i}>{when(h.at)} · {ACTION_LABEL[h.action] ?? h.action.replace(/_/g, ' ').toLowerCase()}{h.actorName ? ` · ${h.actorName}` : ''}</li>)}</ol>
        </Section>)}

      {detail.revisions && detail.revisions.length > 1 && (
        <Section title="Revisions" testId="request-revisions">
          <ol className="space-y-1 text-sm">{detail.revisions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-2">
              {v.current ? <span className="font-semibold text-ink">Revision {v.revisionNumber} (this one)</span> : <Link className="font-semibold text-accent-ink underline underline-offset-4" to={`/coding-requests/${v.id}`}>Revision {v.revisionNumber}</Link>}
              <Badge tone={reviewTone(v.reviewStatus)}>{REVIEW_LABEL[v.reviewStatus]}</Badge>
              <span className="text-ink-muted">{when(v.submittedAt)}{v.score !== null ? ` · ${v.score} / 100` : ''} · <span className="font-mono">{shortHash(v.sourceSha256)}</span></span>
            </li>))}</ol>
        </Section>)}
    </div>
  );
}
