import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Field, inputClasses } from '../../components/ui/Field';
import { PageHeader } from '../../components/ui/PageHeader';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { schoolAiModelApi } from '../../lib/api';

const message = (error: unknown) => (error instanceof Error ? error.message : 'The request failed.');

/**
 * Instructor: pick an active school model and enter a prompt. This page cannot run inference or produce an action today: the server has no inference runtime and
 * the model's action units are not verified as robot degrees, so it shows the exact UNAVAILABLE / BLOCKED state the server reports. It never sends anything to a robot or the Desktop.
 */
export function TeacherVlaPrompt() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const orgId = useMemo(() => memberships.find((m) => m.status === 'active' && m.roleCode === 'instructor')?.organizationId ?? memberships.find((m) => m.status === 'active')?.organizationId ?? null, [memberships]);
  const models = useQuery({ queryKey: ['teacher', 'ai-models', orgId], queryFn: () => schoolAiModelApi.list(orgId!, token), enabled: Boolean(token && orgId) });
  const [modelId, setModelId] = useState('');
  const [prompt, setPrompt] = useState('');
  const propose = useMutation({ mutationFn: () => schoolAiModelApi.propose(orgId!, modelId, token, prompt.trim()) });
  const active = (models.data ?? []).filter((m) => m.active && m.status === 'READY');

  return (
    <div className="mx-auto w-full min-w-0 max-w-[880px] space-y-6 px-4 py-6 md:px-8 md:py-9">
      <PageHeader title="VLA prompt" description="Choose a model your School Administrator activated and describe the task. No action is produced or sent to a robot from this page." />
      {models.isLoading ? <p role="status" className="text-sm text-ink-muted">Loading models…</p> : null}
      {models.isError ? <p role="alert" className="text-sm text-danger">{message(models.error)}</p> : null}
      {models.isSuccess && active.length === 0 ? <EmptyState title="No active model" description="Ask your School Administrator to import, validate and activate a model in AI Models." /> : null}
      {active.length > 0 ? (
        <form className="space-y-4 rounded-xl border border-line bg-surface p-5" onSubmit={(e) => { e.preventDefault(); propose.mutate(); }}>
          <Field label="Model">{(p) => <select {...p} className={inputClasses} value={modelId} onChange={(e) => { setModelId(e.target.value); propose.reset(); }}>
            <option value="">Select a model…</option>{active.map((m) => <option key={m.id} value={m.id}>{m.name} — {m.version}</option>)}</select>}</Field>
          <Field label="Prompt">{(p) => <textarea {...p} className={inputClasses} rows={3} maxLength={1000} value={prompt} onChange={(e) => setPrompt(e.target.value)} />}</Field>
          <p className="text-sm text-ink-muted">Image input: not available (no camera pipeline is connected).</p>
          <Button type="submit" disabled={!modelId || !prompt.trim() || propose.isPending}>Request proposal</Button>
          {propose.isError ? <p role="alert" className="text-sm text-danger">{message(propose.error)}</p> : null}
          {propose.data ? (
            <div role="status" className="space-y-2 rounded-md bg-warn-soft p-4 text-sm text-ink" aria-label="Proposal result">
              <p className="flex flex-wrap items-center gap-2"><Badge tone="warn">{propose.data.state}</Badge><Badge tone="danger">Action decoding {propose.data.actionDecoding}</Badge></p>
              <p>{propose.data.message}</p>
              <p className="text-ink-muted">Validation: not run (there is no action to validate).</p>
            </div>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
