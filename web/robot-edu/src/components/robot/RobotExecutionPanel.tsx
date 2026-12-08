import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { labSessionApi } from '../../lib/api';
import { robotExecutionApi, type RobotExecution, type StudentRobotExecution } from '../../lib/robotExecutionApi';
import { describeExecution } from './PhysicalDemonstration';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

const OPEN = new Set(['APPROVED', 'CLAIMED', 'RUNNING']);
const LABEL: Record<RobotExecution['state'], string> = {
  APPROVED: 'Approved — waiting for the Operator at the Edge device', CLAIMED: 'Taken by the Edge device', RUNNING: 'Running', COMPLETED: 'Completed',
  FAILED: 'Failed', STOPPED: 'Stopped', TIMED_OUT: 'Not started in time', CANCELLED: 'Cancelled',
};
export const executionText = (e: RobotExecution) =>
  `${LABEL[e.state]}${e.engine === 'fake-follower' ? ' · fake follower (no real robot moved)' : e.engine === 'so101-follower' ? ' · REAL robot' : e.physical ? ' · approved for the REAL robot' : ''}${e.resultCode ? ` · ${e.resultCode}` : ''}`;

/** Instructor: approve a submitted Python plan for the Edge device, follow it and stop it. Renders nothing while the server has the feature off. */
export function RobotExecutionPanel({ submissionId, classroomId, token, variant = 'inline' }: { submissionId: string; classroomId: string; token: string; /** `card`: its own review card (title and a reminder that it is separate from grading), for the submission review page. */ variant?: 'inline' | 'card' }) {
  const client = useQueryClient();
  const key = ['robot-executions', submissionId];
  const [robotId, setRobotId] = useState('');
  const [physical, setPhysical] = useState(false);
  const executions = useQuery({ queryKey: key, queryFn: () => robotExecutionApi.forSubmission(token, submissionId), retry: false, refetchInterval: 3000 });
  const robots = useQuery({ queryKey: ['robot-executions', 'robots', classroomId], queryFn: () => labSessionApi.robots(classroomId, token), enabled: executions.isSuccess, refetchInterval: 10000 });
  // Read only; the server is the final authority.
  const eligibility = useQuery({ queryKey: ['robot-executions', 'eligibility', submissionId], queryFn: () => robotExecutionApi.eligibility(token, submissionId), enabled: executions.isSuccess, retry: false });
  const capabilities = useQuery({ queryKey: ['robot-executions', 'capabilities'], queryFn: () => robotExecutionApi.capabilities(token), enabled: executions.isSuccess, retry: false });
  const realAllowed = capabilities.data?.physicalEnabled === true;
  const act = useMutation({ mutationFn: (action: () => Promise<unknown>) => action(), onSettled: () => client.invalidateQueries({ queryKey: key }) });
  if (!executions.isSuccess) return null;
  const reserved = (robots.data ?? []).filter((r) => r.reservation === 'this_classroom');
  const chosen = reserved.some((r) => r.robotId === robotId) ? robotId : reserved[0]?.robotId ?? '';
  const open = executions.data.find((e) => OPEN.has(e.state));
  // Approve needs a positive answer: a failed or pending check is "not verified", never "fine". The server still decides again when Approve is pressed.
  const verified = eligibility.data?.eligible === true;
  const unverifiable = eligibility.isError;
  const blocked = !verified;
  return (
    <section aria-label="Robot execution" className={variant === 'card' ? 'rounded-lg border border-line bg-surface p-5' : 'mt-4 rounded-md border border-line p-4'}>
      {variant === 'card'
        ? <div className="flex items-center justify-between gap-3"><h3 className="text-[13px] font-semibold uppercase tracking-wide text-ink-muted">Physical demonstration approval</h3><Badge tone="outline">Separate from grading</Badge></div>
        : <h4 className="text-[13px] font-semibold text-ink">Robot execution</h4>}
      <p className="mt-1 text-xs text-ink-muted">Submitting never starts a robot. Your approval sends this plan to the school&apos;s Edge device, where an Operator must confirm. {realAllowed ? 'It runs on the fake follower unless you tick the real robot.' : 'Fake follower only: real-robot execution is switched off on this server.'}</p>
      {unverifiable ? (
        <div data-testid="approval-eligibility" data-eligible="unknown" role="alert" className="mt-3 rounded-md bg-sunken p-3 text-xs">
          <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
            <Badge tone="warn" dot>Unable to verify eligibility</Badge>
            <Button size="sm" variant="secondary" loading={eligibility.isFetching} onClick={() => void eligibility.refetch()}>Retry</Button>
          </p>
          <p className="mt-2 text-ink-muted">Approve stays off until the server confirms this program may go to a robot. Grading is not affected.</p>
        </div>
      ) : null}
      {eligibility.data ? (
        <div data-testid="approval-eligibility" data-eligible={String(eligibility.data.eligible)} className="mt-3 rounded-md bg-sunken p-3 text-xs">
          <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
            <Badge tone={eligibility.data.eligible ? 'ok' : 'warn'} dot>{eligibility.data.eligible ? 'Ready for approval' : 'Not ready for approval'}</Badge>
            <span className="text-ink-muted">Simulation: {eligibility.data.simulation.engine ?? 'none'}{eligibility.data.simulation.state ? ` · ${eligibility.data.simulation.state.toLowerCase()}` : ''}{eligibility.data.simulation.verdict ? ` · ${eligibility.data.simulation.verdict.replace('_', ' ').toLowerCase()}` : ''}</span>
          </p>
          {eligibility.data.problems.length ? <ul className="mt-2 list-disc space-y-1 pl-4 text-warn">{eligibility.data.problems.map((p) => <li key={p.code}>{p.message}</li>)}</ul> : null}
          <p className="mt-2 text-ink-muted">Approving is separate from grading: a grade, released or not, never starts a robot, and a failed check does not stop you grading.</p>
        </div>
      ) : null}
      {reserved.length === 0 ? <p className="mt-2 text-xs text-ink-muted">Start a Lab Session for this classroom first.</p> : (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select aria-label="Robot" className="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm" value={chosen} onChange={(e) => setRobotId(e.target.value)}>
            {reserved.map((r) => <option key={r.robotId} value={r.robotId}>{r.name} · {r.serialNo}</option>)}
          </select>
          <Button variant="primary" disabled={act.isPending || Boolean(open) || blocked} onClick={() => { const real = realAllowed && physical; setPhysical(false); act.mutate(() => robotExecutionApi.approve(token, submissionId, chosen, real)); }}>{realAllowed && physical ? 'Approve for the REAL robot' : 'Approve and send to Edge'}</Button>
          {realAllowed && <label className="flex w-full items-center gap-2 text-xs text-danger"><input type="checkbox" aria-label="Run on the real robot" checked={physical} onChange={(event) => setPhysical(event.target.checked)} />Run on the REAL robot — the arm will move after the Operator confirms at the robot.</label>}
        </div>
      )}
      {act.error ? <p role="alert" className="mt-2 text-xs text-danger">{(act.error as Error).message}</p> : null}
      <ul className="mt-3 space-y-2">
        {executions.data.map((e) => (
          <li key={e.id} className="flex items-center justify-between gap-3 text-xs">
            <span>{e.id.slice(0, 8)} · {executionText(e)}</span>
            {OPEN.has(e.state) ? <Button variant="danger" size="sm" onClick={() => act.mutate(() => robotExecutionApi.stop(token, e.id))}>Stop</Button> : null}
          </li>
        ))}
      </ul>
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
