import { useQuery } from '@tanstack/react-query';
import { ApiError } from '../../lib/api';
import { robotExecutionApi, type StudentRobotExecution } from '../../lib/robotExecutionApi';
import { Alert } from '../ui/Alert';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LoadingState } from '../ui/LoadingState';

type View = { label: string; tone: BadgeTone; text: string };
const OPEN = new Set<StudentRobotExecution['state']>(['APPROVED', 'CLAIMED', 'RUNNING']);

/** One label per backend state. Nothing is derived from the simulation and no state is invented: "Not requested" simply means the server holds no execution. */
export function describeExecution(e: StudentRobotExecution): View {
  const where = e.physical ? 'on the robot' : 'as a practice run (no real robot moves)';
  switch (e.state) {
    case 'APPROVED': return { label: 'Approved — waiting for the operator', tone: 'accent', text: `Your instructor approved this program. An operator has not started it yet.` };
    case 'CLAIMED': return { label: 'Starting', tone: 'accent', text: 'The robot station picked the program up and is getting ready.' };
    case 'RUNNING': return { label: 'Running', tone: 'accent', text: `The program is running ${where}.` };
    case 'COMPLETED': return { label: 'Completed', tone: 'ok', text: `The program ran to the end ${where}.` };
    case 'FAILED': return { label: 'Failed', tone: 'danger', text: e.note ?? 'The demonstration did not complete.' };
    case 'STOPPED': return { label: 'Stopped', tone: 'warn', text: e.note ?? 'The demonstration was stopped before it finished.' };
    case 'TIMED_OUT': return { label: 'Not started in time', tone: 'warn', text: e.note ?? 'No operator started this demonstration before the approval expired.' };
    case 'CANCELLED': return { label: 'Cancelled', tone: 'neutral', text: 'This demonstration was cancelled before it started.' };
  }
}
const when = (value: string | null) => (value ? new Date(value).toLocaleString() : null);

/**
 * Student, READ ONLY: what happened on a robot with the program they handed in. Simulation results live in the Lab; this shows only the instructor-approved
 * demonstration. There is nothing here to start, approve, retry or configure.
 */
export function PhysicalDemonstration({ submissionId, earlierSubmissionIds = [], token }: { submissionId: string; /** Other submitted attempts of the same assignment: the instructor may have approved one of those. */ earlierSubmissionIds?: string[]; token: string }) {
  const ids = [submissionId, ...earlierSubmissionIds];
  const query = useQuery({
    queryKey: ['physical-demonstration', ...ids],
    queryFn: async () => (await Promise.all(ids.map((id) => robotExecutionApi.forMySubmission(token, id)))).flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    retry: false,
    refetchInterval: (q) => (q.state.data?.some((e) => OPEN.has(e.state)) ? 5000 : false),
  });
  return (
    <section aria-label="Physical demonstration" data-testid="physical-demonstration" className="mt-8">
      <h2 className="text-section-title text-ink">Physical demonstration</h2>
      <p className="mt-1 max-w-prose text-sm text-ink-muted">Your instructor decides whether a submitted program is shown on the robot. You can follow the result here; the simulation result is separate.</p>
      <div className="mt-3">
        {query.isLoading && <LoadingState compact className="justify-start" label="Checking the demonstration…" />}
        {query.error && <Failure error={query.error} retry={() => void query.refetch()} />}
        {query.data && (query.data.length === 0 ? <NotRequested /> : <Executions items={query.data} />)}
      </div>
    </section>
  );
}

function NotRequested() {
  return (
    <div data-testid="physical-none" className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3 text-sm">
      <Badge tone="neutral" dot>Not requested</Badge>
      <span className="text-ink-muted">No robot demonstration has been approved for your submitted work.</span>
    </div>
  );
}

function Failure({ error, retry }: { error: unknown; retry: () => void }) {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 403 || status === 404) return <Alert tone="info">You cannot see a robot demonstration for this submission.</Alert>;
  if (status === 503) return <Alert tone="info">Robot demonstrations are not available right now.</Alert>;
  return <Alert tone="danger" action={<Button size="sm" variant="secondary" onClick={retry}>Retry</Button>}>The demonstration status could not be loaded.</Alert>;
}

function Executions({ items }: { items: StudentRobotExecution[] }) {
  const [latest, ...earlier] = items; // newest first (server order)
  const view = describeExecution(latest);
  return (
    <div className="space-y-2">
      <div data-testid="physical-latest" data-state={latest.state} className="rounded-lg border border-line bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={view.tone} dot>{view.label}</Badge>
          <Badge tone="outline">{latest.physical ? 'Real robot' : 'Practice run'}</Badge>
        </div>
        <p className="mt-2 text-sm text-ink">{view.text}</p>
        <p className="mt-1 text-xs text-ink-subtle">
          Approved {when(latest.createdAt)}{latest.finishedAt ? ` · Finished ${when(latest.finishedAt)}` : ''}{latest.state === 'COMPLETED' && latest.stepsDone != null ? ` · ${latest.stepsDone} commands` : ''}
        </p>
      </div>
      {earlier.length > 0 && (
        <details className="text-sm text-ink-muted">
          <summary className="cursor-pointer select-none text-label text-ink">Earlier demonstrations ({earlier.length})</summary>
          <ul className="mt-1 divide-y divide-line">
            {earlier.map((e) => <li key={e.id} className="flex flex-wrap items-center gap-2 py-1.5"><Badge tone={describeExecution(e).tone}>{describeExecution(e).label}</Badge><span className="text-xs">{when(e.createdAt)}</span></li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
