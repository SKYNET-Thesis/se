import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { Field, inputClasses } from '../../components/ui/Field';
import { PageHeader } from '../../components/ui/PageHeader';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { schoolAiModelApi, type ApiSchoolAiModel } from '../../lib/api';

const STATUS = { REGISTERED: ['Registered', 'neutral'], VALIDATING: ['Validating', 'warn'], READY: ['Ready', 'ok'], FAILED: ['Failed', 'danger'], DISABLED: ['Disabled', 'neutral'] } as const;
const message = (error: unknown) => (error instanceof Error ? error.message : 'The request failed.');

/**
 * School Admin: VLA models of THEIR school, chosen only from the system catalogue. This is a registry: READY means the runtime's checksum matched the catalogue pin,
 * not that the model was loaded, run or connected to a robot. Nothing here runs a model or moves a robot.
 */
export function SchoolAiModels() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const orgId = useMemo(() => memberships.find((m) => m.status === 'active' && m.roleCode === 'school_admin')?.organizationId ?? null, [memberships]);
  const queryClient = useQueryClient();
  // Release readiness: until the database release has been applied the server answers available:false and every other AI Models call would be refused (503).
  const capability = useQuery({ queryKey: ['school-admin', 'ai-models-capability'], queryFn: () => schoolAiModelApi.capability(token), enabled: Boolean(token && orgId) });
  const ready = capability.data?.available === true;
  const list = useQuery({ queryKey: ['school-admin', 'ai-models', orgId], queryFn: () => schoolAiModelApi.list(orgId!, token), enabled: Boolean(token && orgId && ready) });
  const catalog = useQuery({ queryKey: ['school-admin', 'ai-model-catalog'], queryFn: () => schoolAiModelApi.catalog(token), enabled: Boolean(token && orgId && ready) });
  const [importing, setImporting] = useState(false);
  const [catalogKey, setCatalogKey] = useState('');
  const [validating, setValidating] = useState<ApiSchoolAiModel | null>(null);
  const [sha, setSha] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['school-admin', 'ai-models'] });
  const register = useMutation({ mutationFn: () => { const m = catalog.data!.find((c) => c.key === catalogKey)!; return schoolAiModelApi.register(orgId!, token, { catalogKey: m.key, version: m.version }); }, onSuccess: () => { setImporting(false); setCatalogKey(''); return refresh(); } });
  const validate = useMutation({ mutationFn: () => schoolAiModelApi.validate(orgId!, validating!.id, token, sha.trim().toLowerCase()), onSuccess: () => { setValidating(null); setSha(''); return refresh(); } });
  const activate = useMutation({ mutationFn: (id: string) => schoolAiModelApi.activate(orgId!, id, token), onSuccess: refresh });
  const disable = useMutation({ mutationFn: (id: string) => schoolAiModelApi.disable(orgId!, id, token), onSuccess: refresh });
  const chosen = catalog.data?.find((c) => c.key === catalogKey);
  const error = [list, catalog, activate, disable].map((q) => q.error).find(Boolean);

  if (!orgId) return <div className="mx-auto max-w-5xl p-6"><EmptyState title="No school to manage" description="Your account has no active School Admin membership." /></div>;
  if (capability.isSuccess && !capability.data.available) return <div className="mx-auto max-w-5xl p-6"><EmptyState title="AI Models are not available yet" description="This feature is waiting for a database update on the server. Nothing is wrong with your account; please try again after the update." /></div>;
  return (
    <div className="mx-auto w-full min-w-0 max-w-[1240px] space-y-6 px-4 py-6 md:px-8 md:py-9">
      <PageHeader title="AI Models" description="VLA models your school may use, chosen from the system catalogue. Registering or activating a model never runs it and never moves a robot; every robot run still needs Instructor approval and an Operator." actions={<Button onClick={() => { register.reset(); setImporting(true); }}>Import model</Button>} />
      {list.isLoading ? <p role="status" className="text-sm text-ink-muted">Loading models…</p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{message(error)}</p> : null}
      {list.isSuccess && list.data.length === 0 ? <EmptyState title="No models yet" description="Use Import model to register a model from the catalogue." /> : null}
      <ul className="grid gap-4 lg:grid-cols-2">
        {(list.data ?? []).map((m) => (
          <li key={m.id} className="min-w-0 rounded-xl border border-line bg-surface p-5" aria-label={`${m.name} ${m.version}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><h2 className="truncate text-lg font-semibold text-ink">{m.name}</h2><p className="text-sm text-ink-muted">Version {m.version} · {m.source}</p></div>
              <div className="flex gap-2"><Badge tone={STATUS[m.status][1]}>{STATUS[m.status][0]}</Badge><Badge tone={m.active ? 'ok' : 'neutral'}>{m.active ? 'Active' : 'Inactive'}</Badge></div>
            </div>
            <p className="mt-3 text-sm text-ink-muted">Robot: {m.robotType} · Runtime: {m.runtime}</p>
            <p className="text-sm text-ink-muted">Licence: {m.license}</p>
            <p className="text-sm text-ink-muted">{m.validation?.checksumMatches === undefined ? 'Not validated yet.' : m.validation.checksumMatches ? 'Checksum attested. The server did not read the file and no inference was verified.' : 'Checksum did not match the catalogue.'}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {m.status !== 'DISABLED' && m.status !== 'READY' ? <Button variant="secondary" onClick={() => { validate.reset(); setSha(''); setValidating(m); }}>Validate</Button> : null}
              {m.status === 'READY' && !m.active ? <Button onClick={() => activate.mutate(m.id)} disabled={activate.isPending}>Activate</Button> : null}
              {m.status !== 'DISABLED' ? <Button variant="secondary" onClick={() => disable.mutate(m.id)} disabled={disable.isPending}>Disable</Button> : null}
            </div>
          </li>
        ))}
      </ul>
      <Dialog open={importing} onClose={() => setImporting(false)} title="Import model" description="Choose a model the system supports. Nothing is downloaded or run."
        footer={<><Button variant="secondary" onClick={() => setImporting(false)}>Cancel</Button><Button disabled={!chosen || register.isPending} onClick={() => register.mutate()}>Confirm import</Button></>}>
        <div className="space-y-4">
          <Field label="Supported model">
            {(p) => <select {...p} className={inputClasses} value={catalogKey} onChange={(e) => setCatalogKey(e.target.value)}>
              <option value="">Select a model…</option>
              {(catalog.data ?? []).map((c) => <option key={c.key} value={c.key}>{c.name} — {c.version}</option>)}
            </select>}
          </Field>
          {chosen ? (
            <dl className="space-y-1 text-sm" aria-label="Model information">
              <div><dt className="inline text-ink-muted">Source: </dt><dd className="inline">{chosen.source}</dd></div>
              <div><dt className="inline text-ink-muted">Licence: </dt><dd className="inline">{chosen.license}</dd></div>
              <div><dt className="inline text-ink-muted">Compatible robot: </dt><dd className="inline">{chosen.robotType} (your school needs one registered)</dd></div>
              <div><dt className="inline text-ink-muted">Runtime: </dt><dd className="inline">{chosen.runtime}</dd></div>
              <p className="pt-2 text-ink-muted">{chosen.description}</p>
            </dl>
          ) : null}
          {register.isError ? <p role="alert" className="text-sm text-danger">{message(register.error)}</p> : null}
        </div>
      </Dialog>
      <Dialog open={Boolean(validating)} onClose={() => setValidating(null)} title="Validate model" description="Paste the SHA-256 of the checkpoint file as computed on the runtime machine (scripts/vla_attest_artifact.py). It must equal the catalogue pin."
        footer={<><Button variant="secondary" onClick={() => setValidating(null)}>Cancel</Button><Button disabled={!/^[0-9a-fA-F]{64}$/.test(sha.trim()) || validate.isPending} onClick={() => validate.mutate()}>Validate</Button></>}>
        <Field label="Artifact SHA-256">{(p) => <input {...p} className={inputClasses} value={sha} onChange={(e) => setSha(e.target.value)} spellCheck={false} autoComplete="off" />}</Field>
        {validate.isError ? <p role="alert" className="mt-2 text-sm text-danger">{message(validate.error)}</p> : null}
      </Dialog>
    </div>
  );
}
