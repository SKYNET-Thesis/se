import { useQuery } from '@tanstack/react-query';
import { DatabaseIcon, RotateCwIcon } from 'lucide-react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { LoadingState } from '../../components/ui/LoadingState';
import { PageHeader } from '../../components/ui/PageHeader';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { useRole } from '../../contexts/RoleContext';
import { schoolAiModelApi, type ApiSchoolAiModel } from '../../lib/api';

/**
 * Model Catalogue for Instructors: what the School Administrator activated for this school, read only. The server already narrows the list (own school,
 * active models only, no artifact hashes); this page adds no import, validation or activation control.
 */
export function TeacherAiModels() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const orgId = memberships.find((m) => m.status === 'active' && m.roleCode === 'instructor')?.organizationId ?? null;
  const list = useQuery({ queryKey: ['teacher', 'ai-models', orgId], queryFn: () => schoolAiModelApi.list(orgId ?? '', token), enabled: Boolean(token && orgId), retry: false });
  // Descriptions come from the system catalogue. A model imported from Hugging Face has none, and the page works without this call.
  const catalog = useQuery({ queryKey: ['teacher', 'ai-model-catalog'], queryFn: () => schoolAiModelApi.catalog(token), enabled: Boolean(token && orgId), retry: false });
  // The server is what hides inactive models; this repeats it so a manager who is also an Instructor sees the same catalogue here.
  const models = (list.data ?? []).filter((m) => m.active);
  const describe = (m: ApiSchoolAiModel) => catalog.data?.find((c) => c.key === m.catalogKey && c.version === m.version)?.description;

  return <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
    <PageHeader eyebrow="Read-only" title="AI Models" description="Models your School Administrator has activated for your school. Stations download and verify them in VISTA Desktop. Being listed here does not mean a model has been tested on a real robot." />
    {!orgId && <Alert tone="warn">Your account has no active Instructor membership in a school.</Alert>}
    {orgId && list.isLoading && <LoadingState />}
    {list.isError && <Alert tone="danger">The school's models could not be loaded. <Button size="sm" variant="secondary" icon={<RotateCwIcon className="h-3.5 w-3.5" />} onClick={() => void list.refetch()}>Try again</Button></Alert>}
    {list.data && models.length === 0 && <EmptyState icon={<DatabaseIcon className="h-5 w-5" />} title="No model is activated yet" description="Ask your School Administrator to activate a model for your school." />}
    {models.length > 0 && <ul className="grid gap-3 lg:grid-cols-2">{models.map((m) => <ModelCard key={m.id} model={m} description={describe(m)} />)}</ul>}
  </div>;
}

function ModelCard({ model, description }: { model: ApiSchoolAiModel; description?: string }) {
  const registry = model.validation?.registry;
  const tasks = registry?.supportedTasks?.map((t) => `${t.task} (${t.objects.map((o) => o ?? 'any object').join(', ')} → ${t.destinations.join(', ')})`);
  const rows: Array<[string, string]> = [
    ['Type', registry?.type ? registry.type.toUpperCase() : model.runtime],
    ['Supported tasks', tasks?.length ? tasks.join('; ') : 'Not declared'],
    ['Version', model.version],
    ['Revision', registry?.revision ? registry.revision.slice(0, 12) : 'Not recorded'],
    ['Robot', model.robotType],
    ['Cameras needed', registry?.cameras?.join(', ') || 'Not recorded'],
    ['Compatibility', registry?.compatibility?.length ? registry.compatibility.map((c) => `${c.check}: ${c.status === 'OK' ? 'checked' : 'not verified'}`).join(' · ') : 'Not checked'],
    ['License', model.license],
  ];
  return <li className="rounded-xl border border-line bg-surface p-4" data-testid="teacher-ai-model">
    <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="min-w-0 text-base font-semibold text-ink">{model.name}</h2><Badge tone="ok">Activated for your school</Badge></div>
    {description && <p className="mt-2 text-sm text-ink-muted">{description}</p>}
    <dl className="mt-3 grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">{rows.map(([label, value]) => <div key={label} className="contents"><dt className="text-ink-muted">{label}</dt><dd className="break-words text-ink">{value}</dd></div>)}</dl>
  </li>;
}
