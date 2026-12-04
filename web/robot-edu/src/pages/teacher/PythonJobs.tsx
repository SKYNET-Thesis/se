import { useEffect, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { ApiError } from '../../lib/api';
import { pythonLabApi } from '../../lib/pythonLabApi';
import { describeFailure, stateTone, type PythonJob } from '../../lib/pythonLabModel';

/** Instructor review of Python Lab runs in their organization: program, console, plan, simulation result. Read-only. */
export function PythonJobs() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const organizationId = memberships.find((m) => m.status === 'active' && (m.roleCode === 'instructor' || m.roleCode === 'school_admin'))?.organizationId ?? null;
  const [jobs, setJobs] = useState<PythonJob[] | null>(null);
  const [open, setOpen] = useState<PythonJob | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!session || !organizationId) return;
    pythonLabApi.forOrganization(session.access_token, organizationId).then(setJobs).catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load runs.'));
  }, [session, organizationId]);
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <PageHeader title="Python Lab runs" eyebrow={<Badge tone="accent">SIMULATION</Badge>} description="Programs your students ran in simulation. No run here moved a physical robot." />
      {error && <div role="alert" className="text-sm text-danger">{error}</div>}
      {jobs && jobs.length === 0 && <EmptyState title="No runs yet" description="Student runs appear here." />}
      <div className="grid gap-6 lg:grid-cols-2">
        <ul className="divide-y divide-line rounded-md border border-line">{(jobs ?? []).map((j) => (
          <li key={j.id}><button type="button" className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-sunken" onClick={() => setOpen(j)}><span>{new Date(j.createdAt).toLocaleString()} · {j.sourceSha256.slice(0, 8)}</span><Badge tone={stateTone(j.state)}>{j.state}</Badge></button></li>))}</ul>
        {open && <div className="space-y-3 rounded-lg border border-line p-4 text-sm" data-testid="job-detail">
          <Badge tone={stateTone(open.state)}>{open.state}</Badge>{describeFailure(open) && <p className="text-danger">{describeFailure(open)}</p>}
          <h3 className="font-medium">Program</h3><pre className="max-h-60 overflow-auto rounded-md bg-sunken p-3 text-xs">{open.source}</pre>
          <h3 className="font-medium">Console</h3><pre className="max-h-32 overflow-auto rounded-md bg-sunken p-3 text-xs">{open.stdout || '(no output)'}</pre>
          {open.plan && <><h3 className="font-medium">Plan ({open.plan.steps.length} commands)</h3><p className="text-xs text-ink-muted">Simulation engine: {open.result?.simulation?.engine ?? 'n/a'}</p></>}
        </div>}
      </div>
    </div>);
}
