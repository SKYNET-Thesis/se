import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { labSessionApi } from '../../lib/api';
import { codingRobotExecutionApi, robotExecutionApi, type RobotExecution, type StudentRobotExecution } from '../../lib/robotExecutionApi';
import { describeExecution } from './PhysicalDemonstration';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';

const OPEN = new Set(['APPROVED', 'CLAIMED', 'RUNNING']);
const LABEL: Record<RobotExecution['state'], string> = {
  APPROVED: 'Approved — waiting for the Operator at the Edge device', CLAIMED: 'Taken by the Edge device', RUNNING: 'Running', COMPLETED: 'Completed',
  FAILED: 'Failed', STOPPED: 'Stopped', TIMED_OUT: 'Not started in time', CANCELLED: 'Cancelled',
};
export const executionText = (e: RobotExecution) =>
  `${LABEL[e.state]}${e.engine === 'fake-follower' ? ' · fake follower (no real robot moved)' : e.engine === 'so101-follower' ? ' · REAL robot' : e.physical ? ' · approved for the REAL robot' : ''}${e.resultCode === 'REJECTED_BY_INSTRUCTOR' ? ' · rejected by the Instructor' : e.resultCode ? ` · ${e.resultCode}` : ''}`;

export interface ApprovalSummary { student?: string | null; assignment?: string | null; language?: string | null; commands?: number | null; sourceSha256?: string | null }

const TERMINAL = new Set(['COMPLETED', 'FAILED', 'STOPPED', 'TIMED_OUT', 'CANCELLED']);
const short = (v?: string | null) => (v ? `${v.slice(0, 8)}…${v.slice(-4)}` : 'Not recorded');

/**
 * Instructor: a compact card on the submission page. Everything about approving a program for a robot (robot, real or fake follower, confirmation, status)
 * lives in the dialog this card opens. Approving only creates the APPROVED execution: an Operator still starts it at the Desktop Station.
 * Renders nothing while the server has the feature off.
 */
export function RobotExecutionPanel({ submissionId, classroomId, token, summary, source = 'assignment' }: { /** The submission id, or the Coding Studio request id when `source` is 'coding_studio'. */ submissionId: string; source?: 'assignment' | 'coding_studio'; classroomId: string; token: string; /** Kept for older callers; the card looks the same everywhere. */ variant?: 'inline' | 'card'; summary?: ApprovalSummary }) {
  const client = useQueryClient();
  const api = source === 'coding_studio'
    ? { forSubmission: codingRobotExecutionApi.forRequest, eligibility: codingRobotExecutionApi.eligibility, approve: codingRobotExecutionApi.approve, reject: codingRobotExecutionApi.reject }
    : { forSubmission: robotExecutionApi.forSubmission, eligibility: robotExecutionApi.eligibility, approve: robotExecutionApi.approve, reject: robotExecutionApi.reject };
  const key = ['robot-executions', source, submissionId];
  const [dialog, setDialog] = useState(false);
  const [robotId, setRobotId] = useState('');
  const [mode, setMode] = useState<'simulation' | 'real'>('simulation');
  const [confirmReal, setConfirmReal] = useState(false);
  const executions = useQuery({ queryKey: key, queryFn: () => api.forSubmission(token, submissionId), retry: false, refetchInterval: 3000 });
  const robots = useQuery({ queryKey: ['robot-executions', 'robots', classroomId], queryFn: () => labSessionApi.robots(classroomId, token), enabled: executions.isSuccess, refetchInterval: 10000 });
  // Read only; the server is the final authority.
  const eligibility = useQuery({ queryKey: ['robot-executions', 'eligibility', source, submissionId], queryFn: () => api.eligibility(token, submissionId), enabled: executions.isSuccess, retry: false });
  const capabilities = useQuery({ queryKey: ['robot-executions', 'capabilities'], queryFn: () => robotExecutionApi.capabilities(token), enabled: executions.isSuccess, retry: false });
  const realAllowed = capabilities.data?.physicalEnabled === true;
  const inflight = useRef(false); // set synchronously: two clicks in the same tick must send one request
  const act = useMutation({ mutationFn: (action: () => Promise<unknown>) => action(), onSettled: () => { inflight.current = false; return client.invalidateQueries({ queryKey: key }); } });
  if (!executions.isSuccess) return null;
  const reserved = (robots.data ?? []).filter((r) => r.reservation === 'this_classroom');
  const chosen = reserved.some((r) => r.robotId === robotId) ? robotId : reserved[0]?.robotId ?? '';
  const robotName = (id?: string) => { const r = (robots.data ?? []).find((x) => x.robotId === id); return r ? `${r.name} · ${r.serialNo}` : null; };
  const open = executions.data.find((e) => OPEN.has(e.state));
  const latest = open ?? executions.data[0];
  // Approve needs a positive answer: a failed or pending check is "not verified", never "fine". The server still decides again when Approve is pressed.
  const verified = eligibility.data?.eligible === true;
  const unverifiable = eligibility.isError;
  const real = realAllowed && mode === 'real';
  const canSubmit = !act.isPending && !open && verified && reserved.length > 0 && Boolean(chosen) && (!real || confirmReal);
  const closeDialog = () => { if (!act.isPending) { setDialog(false); setMode('simulation'); setConfirmReal(false); } };

  const action = latest ? (latest.state === 'RUNNING' || latest.state === 'CLAIMED' ? 'View Execution' : TERMINAL.has(latest.state) && latest.state !== 'CANCELLED' && latest.state !== 'TIMED_OUT' ? 'View Result' : 'View Details') : verified && reserved.length > 0 ? 'Review & Approve' : 'View Requirements';
  const eligibleLabel = unverifiable ? 'Unable to verify eligibility' : eligibility.data ? (verified ? 'Ready for approval' : 'Not ready for approval') : 'Checking eligibility…';
  const eligibleTone = unverifiable || (eligibility.data && !verified) ? 'warn' : verified ? 'ok' : 'neutral';

  return (
    <section aria-label="Robot execution" data-testid="physical-approval-card" className="rounded-lg border border-line bg-surface p-5">
      <div className="flex items-center justify-between gap-3"><h3 className="text-[13px] font-semibold uppercase tracking-wide text-ink-muted">Physical Robot Demonstration</h3><Badge tone="outline">Separate from grading</Badge></div>
      <p className="mt-2 text-sm text-ink-muted">Approve this submission for a robot demonstration. An Operator will confirm execution at the Desktop Station.</p>
      <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
        <div className="flex items-center gap-2"><dt className="text-ink-subtle">Eligibility</dt><dd><span data-testid="approval-eligibility" data-eligible={unverifiable ? 'unknown' : String(verified)}><Badge tone={eligibleTone} dot>{eligibleLabel}</Badge></span></dd></div>
        <div className="flex items-center gap-2"><dt className="text-ink-subtle">Approval</dt><dd className="text-ink">{latest ? LABEL[latest.state].split(' — ')[0] : 'Not approved'}</dd></div>
        {latest ? <div className="flex items-center gap-2"><dt className="text-ink-subtle">Robot</dt><dd className="text-ink">{robotName(latest.robotId) ?? 'Robot Resource'}</dd></div> : chosen ? <div className="flex items-center gap-2"><dt className="text-ink-subtle">Robot</dt><dd className="text-ink">{robotName(chosen)}</dd></div> : null}
        {latest ? <div className="flex items-center gap-2"><dt className="text-ink-subtle">Execution</dt><dd className="font-mono text-ink">{latest.id.slice(0, 8)}</dd></div> : null}
      </dl>
      <div className="mt-4"><Button variant={action === 'Review & Approve' ? 'primary' : 'secondary'} onClick={() => setDialog(true)}>{action}</Button></div>

      <Dialog open={dialog} onClose={closeDialog} size="lg" title="Physical Robot Demonstration"
        description="Approving creates a request for the Desktop Operator. It does not start the robot."
        footer={<>
          <Button variant="secondary" disabled={act.isPending} onClick={closeDialog}>Close</Button>
          {!open && reserved.length > 0 ? <Button variant="secondary" loading={act.isPending} disabled={!chosen || act.isPending} onClick={() => { if (inflight.current) return; inflight.current = true; act.mutate(() => api.reject(token, submissionId, chosen)); }}>Reject Physical Execution</Button> : null}
          {!open && reserved.length > 0 ? <Button variant={real ? 'danger' : 'primary'} loading={act.isPending} disabled={!canSubmit} onClick={() => { if (inflight.current) return; inflight.current = true; const useReal = real; act.mutate(() => api.approve(token, submissionId, chosen, useReal), { onSuccess: () => { setMode('simulation'); setConfirmReal(false); } }); }}>{real ? 'Approve for Real Robot' : 'Approve for Simulation Run'}</Button> : null}
        </>}>
        <div className="space-y-5 text-sm">
          <section aria-label="Submission summary">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Submission</h3>
            <dl className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2">
              <div><dt className="text-xs text-ink-subtle">Student</dt><dd>{summary?.student ?? 'Not shown'}</dd></div>
              <div><dt className="text-xs text-ink-subtle">Assignment</dt><dd>{summary?.assignment ?? 'Not shown'}</dd></div>
              <div><dt className="text-xs text-ink-subtle">Language</dt><dd>{summary?.language ?? 'Not recorded'}</dd></div>
              <div><dt className="text-xs text-ink-subtle">Robot commands</dt><dd>{summary?.commands ?? 'Not reported'}</dd></div>
              <div><dt className="text-xs text-ink-subtle">Simulation</dt><dd>{eligibility.data ? `${eligibility.data.simulation.engine ?? 'none'}${eligibility.data.simulation.state ? ` · ${eligibility.data.simulation.state.toLowerCase()}` : ''}${eligibility.data.simulation.verdict ? ` · ${eligibility.data.simulation.verdict.replace('_', ' ').toLowerCase()}` : ''}` : 'Not available'}</dd></div>
              <div><dt className="text-xs text-ink-subtle">Source SHA-256</dt><dd className="font-mono text-xs" title={summary?.sourceSha256 ?? undefined}>{short(summary?.sourceSha256)}</dd></div>
            </dl>
            {unverifiable ? (
              <div role="alert" className="mt-3 rounded-md bg-sunken p-3 text-xs"><p className="flex flex-wrap items-center gap-2 font-medium text-ink"><Badge tone="warn" dot>Unable to verify eligibility</Badge><Button size="sm" variant="secondary" loading={eligibility.isFetching} onClick={() => void eligibility.refetch()}>Retry</Button></p><p className="mt-2 text-ink-muted">Approve stays off until the server confirms this program may go to a robot. Grading is not affected.</p></div>
            ) : eligibility.data && !eligibility.data.eligible ? (
              <div className="mt-3 rounded-md bg-sunken p-3 text-xs"><p className="font-medium text-ink">Not ready for approval</p><ul className="mt-2 list-disc space-y-1 pl-4 text-warn">{eligibility.data.problems.map((p) => <li key={p.code}>{p.message}</li>)}</ul></div>
            ) : null}
            <p className="mt-2 text-xs text-ink-muted">Approving is separate from grading: a grade, released or not, never starts a robot, and a failed check does not stop you grading.</p>
          </section>

          {!open ? (
            <section aria-label="Robot selection">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Robot</h3>
              {reserved.length === 0 ? <p className="mt-2 text-xs text-ink-muted">Start a Lab Session for this classroom first. Only a robot reserved for this classroom can be chosen.</p> : (
                <div className="mt-2 space-y-3">
                  <select aria-label="Robot" className="h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-sm" value={chosen} onChange={(e) => setRobotId(e.target.value)}>
                    {reserved.map((r) => <option key={r.robotId} value={r.robotId}>{r.name} · {r.serialNo} · {r.modelName}{r.connectivity === 'unknown' ? '' : ` · ${r.connectivity}`}</option>)}
                  </select>
                  <fieldset className="space-y-2">
                    <legend className="sr-only">Execution target</legend>
                    <label className="flex items-start gap-2 rounded-md border border-line p-3"><input type="radio" name="exec-mode" aria-label="Simulation run" checked={mode === 'simulation'} onChange={() => { setMode('simulation'); setConfirmReal(false); }} /><span><span className="font-medium text-ink">Fake Follower / Simulation Run</span><span className="block text-xs text-ink-muted">The Operator runs it against the fake follower. No real robot moves.</span></span></label>
                    {realAllowed ? <label className="flex items-start gap-2 rounded-md border border-line p-3"><input type="radio" name="exec-mode" aria-label="Real SO-101 robot" checked={mode === 'real'} onChange={() => setMode('real')} /><span><span className="font-medium text-ink">Real SO-101 Robot</span><span className="block text-xs text-ink-muted">The arm moves after the Operator confirms at the robot.</span></span></label> : <p className="text-xs text-ink-muted">Real-robot execution is switched off on this server: simulation run only.</p>}
                  </fieldset>
                  {real ? <div role="alert" className="rounded-md border border-danger/40 bg-danger-soft p-3 text-xs text-danger"><p className="font-semibold">The real arm will move.</p><label className="mt-2 flex items-start gap-2"><input type="checkbox" aria-label="Confirm real robot" checked={confirmReal} onChange={(e) => setConfirmReal(e.target.checked)} />I confirm this exact program may run on the real SO-101 robot once an Operator starts it at the Station.</label></div> : null}
                </div>
              )}
            </section>
          ) : null}

          <section aria-label="Execution status">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Execution status</h3>
            {executions.data.length === 0 ? <p className="mt-2 text-xs text-ink-muted">No execution has been approved for this submission.</p> : (
              <ul className="mt-2 space-y-2">
                {executions.data.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 text-xs">
                    <span><span className="font-mono">{e.id.slice(0, 8)}</span> · {executionText(e)}{e.rerunOf ? ' · re-run' : ''}{e.rerunGranted ? ' · re-runs allowed' : ''}{robotName(e.robotId) ? ` · ${robotName(e.robotId)}` : ''}</span>
                    {OPEN.has(e.state) ? <Button variant="danger" size="sm" disabled={act.isPending} onClick={() => { if (inflight.current) return; inflight.current = true; act.mutate(() => robotExecutionApi.stop(token, e.id)); }}>Stop</Button> : null}
                    {e.rerunOf === null && e.state !== 'CANCELLED' && e.state !== 'TIMED_OUT' ? <Button variant="secondary" size="sm" disabled={act.isPending} onClick={() => { if (inflight.current) return; inflight.current = true; act.mutate(() => robotExecutionApi.rerunGrant(token, e.id, !e.rerunGranted)); }}>{e.rerunGranted ? 'Withdraw re-run permission' : 'Allow re-runs this Lab Session'}</Button> : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {act.error ? <p role="alert" className="text-xs text-danger">{(act.error as Error).message}</p> : null}
        </div>
      </Dialog>
    </section>
  );
}

/** Student: status and result of executions of their own submissions (read only). Plain polling: Python Lab has no query provider of its own. */
export function MyRobotExecutions({ token }: { token: string }) {
  const [items, setItems] = useState<StudentRobotExecution[]>([]);
  useEffect(() => {
    if (!token) return;
    let alive = true;
    let timer: number | undefined;
    const load = () => robotExecutionApi.mine(token)
      .then((list) => { if (!alive) return; setItems(list); timer = window.setTimeout(load, 5000); })
      .catch(() => { /* feature off or unreachable: show nothing and stop asking */ });
    void load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [token]);
  if (!items.length) return null;
  return (
    <section aria-label="My robot executions" className="space-y-2">
      <h2 className="text-sm font-semibold text-ink">Robot execution of my submissions</h2>
      <ul className="space-y-1 text-xs">{items.map((e) => <li key={e.id}>{e.id.slice(0, 8)} · {describeExecution(e).label}{e.physical ? ' · real robot' : ' · practice run (no real robot)'}</li>)}</ul>
    </section>
  );
}
