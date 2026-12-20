import { useMemo, useRef, useState } from 'react';
import { Alert } from '../../components/ui/Alert';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { Dialog } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { Field, inputClasses } from '../../components/ui/Field';
import { PageHeader } from '../../components/ui/PageHeader';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { schoolAiModelApi, type ApiCatalogModel, type ApiSchoolAiModel } from '../../lib/api';
import { hashFile, HashCancelled, type FileHashJob } from '../../lib/file-sha256';

const STATUS = { REGISTERED: ['Registered', 'neutral'], VALIDATING: ['Validating', 'warn'], READY: ['Ready', 'ok'], FAILED: ['Failed', 'danger'], DISABLED: ['Disabled', 'neutral'] } as const;
/** The server answers with stable codes; an administrator needs to know what to do. */
const REASONS: Record<string, string> = {
  HUGGINGFACE_ID_INVALID: 'Enter the repository id as owner/name, for example lichtphyz/act_v3_aug_desktop.',
  HUGGINGFACE_MODEL_NOT_FOUND: 'Hugging Face has no public model with this id (private and gated models are not supported).',
  HUGGINGFACE_UNAVAILABLE: 'Hugging Face could not be reached from the server. Try again in a moment.',
  HUGGINGFACE_REVISION_UNKNOWN: 'The repository did not report a commit to pin.',
  LICENSE_NOT_ALLOWED: 'The model card does not state a permissive licence (Apache-2.0, MIT, BSD or CC0), so it cannot be registered.',
  CHECKPOINT_NOT_SAFETENSORS: 'The repository has no model.safetensors checkpoint. Pickle checkpoints are not accepted.',
  CHECKPOINT_TOO_LARGE: 'The checkpoint is larger than the 3 GB limit.',
  POLICY_CONFIG_MISSING: 'The repository has no readable config.json.',
  POLICY_CONFIG_INVALID: 'The policy configuration could not be understood.',
  MODEL_TYPE_MISMATCH: 'The repository is a different type of policy than the one you selected.',
  MODEL_TYPE_NOT_SUPPORTED: 'Only ACT and SmolVLA policies can be imported from Hugging Face.',
  YOLO_FORMAT_NOT_SUPPORTED: 'YOLO weights are .pt files, which can run code when loaded, so they cannot be imported. Ask the system team to add a reviewed YOLO model.',
  ROBOT_NOT_COMPATIBLE: 'The policy is not for a 6-value arm state and action, so it does not fit the SO-101.',
  MODEL_NOT_SUPPORTED: 'This model is not in the system catalogue, so it cannot be registered.',
  MODEL_VERSION_MISMATCH: 'The catalogue now lists a different version. Reload the page and review it again.',
  NO_COMPATIBLE_ROBOT: 'Your school has no registered robot this model is made for. Register a compatible robot first.',
  MODEL_ALREADY_REGISTERED: 'Your school already registered this model version.',
  MODEL_TASK_INVALID: 'Enter a task of at least 3 characters, colours as plain lowercase names (or leave empty for any object) and at least one destination.',
  MODEL_HAS_NO_REGISTRY: 'This model has no registry entry to attach tasks to.',
  MODEL_NOT_READY: 'Only a registered model that is not disabled or failed can be activated.',
  MODEL_REFERENCE_UNTRUSTED: 'This model has no complete, trusted checksum reference from its source, so it cannot be approved without verification. Use "Validate file (advanced)" with the checkpoint file, or ask the system team.',
  MODEL_DISABLED: 'A disabled model cannot be validated or activated again.',
  HUGGINGFACE_REVISION_INVALID: 'The revision must be the full 40-character commit hash.',
};
const message = (error: unknown) => (error instanceof Error ? REASONS[error.message] ?? error.message : 'The request failed.');
const validationText = (m: ApiSchoolAiModel) => (m.validation?.checksumMatches === undefined ? (m.validation?.approval ? 'Approved for distribution on the reference checksum read from the source. The server did not read the file; each station verifies the file it downloads.' : 'Not approved yet.')
  : m.validation.checksumMatches ? `Checksum matched${m.validation.method === 'browser-file-sha256' ? ' (computed in the browser from the chosen file)' : ' (SHA-256 entered by hand)'}. The server did not read the file and no inference was verified.` : 'Checksum did not match the pinned reference.');
const SHA64 = /^[0-9a-f]{64}$/;
const HF_INPUT = /^([A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}|https:\/\/huggingface\.co\/[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}(\/[^\s]*)?)$/;
const mb = (n: number) => `${(n / 1024 ** 2).toFixed(n > 10 * 1024 ** 2 ? 0 : 1)} MB`;
const CHECKSUM_TEXT = { VERIFIED: 'Checksum verified on the station', CHECKSUM_MISMATCH: 'Checksum does NOT match', REVISION_MISMATCH: 'Wrong revision downloaded' } as const;
const RUNTIME_TEXT = { NOT_TESTED: 'Runtime not tested', CONFIG_LOADS: 'Runtime reads the configuration (not a run)', CONFIG_REFUSED: 'Runtime refused the configuration' } as const;
/** One line per station: the file checksum, the runtime check and the physical task are three separate facts, and only the first is a hash comparison. */
const verificationRows = (m: ApiSchoolAiModel): Array<[string, string | undefined]> => {
  const all = Object.values(m.validation?.desktopVerifications ?? {});
  if (!all.length) return [['Desktop verification', 'No station has reported yet. Metadata alone does not verify a checkpoint.']];
  return all.map((v, i) => [`Station ${i + 1}`, `${CHECKSUM_TEXT[v.checksum]} · ${RUNTIME_TEXT[v.runtime]} · Physical task: not verified · ${new Date(v.reportedAt).toLocaleString()}`]);
};
/**
 * Five different facts that must never be read as one. Only the third is a hash comparison, and only a station can make it: the server never reads the checkpoint.
 * `trusted` mirrors the server's rule (complete reference pinned by the server) so the button is offered only when the server would accept it; the server decides.
 */
const hasTrustedReference = (r?: ApiCatalogModel['registry'] | null) => Boolean(r && /^[0-9a-f]{40}$/.test(r.revision ?? '') && r.reference?.artifactSha256Source === 'huggingface-lfs' && SHA64.test(r.reference.artifactSha256 ?? '') && r.reference.commitSha === r.revision);
const lifecycleRows = (m: ApiSchoolAiModel): Array<[string, string]> => {
  const stations = Object.values(m.validation?.desktopVerifications ?? {});
  const count = (f: (v: (typeof stations)[number]) => boolean) => stations.filter(f).length;
  const verified = count((v) => v.checksum === 'VERIFIED'), refused = count((v) => v.checksum !== 'VERIFIED');
  const loads = count((v) => v.runtime === 'CONFIG_LOADS');
  const approvedOn = m.validation?.checksumMatches ? 'after file validation' : m.validation?.approval ? 'on the reference checksum' : '';
  return [
    ['1 · Metadata', m.status === 'DISABLED' ? 'Registered, now disabled' : 'Registered: the server read and pinned the source information'],
    ['2 · Distribution', m.status === 'DISABLED' ? 'Disabled: stations stop using it' : m.active ? `Active, approved for distribution ${approvedOn}`.trim() : m.status === 'READY' ? 'Approved, inactive' : 'Not approved: stations do not receive it'],
    ['3 · Station checksum', !stations.length ? 'Not verified: no station has downloaded and reported it yet' : `${verified} station(s) verified the file${refused ? `, ${refused} refused it (wrong checksum or revision)` : ''}`],
    ['4 · Runtime', loads ? `${loads} station(s) read the configuration (not a run)` : 'Not tested'],
    ['5 · Physical acceptance', 'Not accepted. Active does not mean it can run a robot.'],
  ];
};
const referenceRows = (r?: ApiCatalogModel['registry'] | null): Array<[string, string | undefined]> => (r?.reference ? [
  ['Pinned commit', r.reference.commitSha], ['Git blob id (not a file hash)', r.reference.gitBlobId],
  ['Reference file SHA-256', r.reference.artifactSha256], ['Checkpoint size', r.reference.sizeBytes ? mb(r.reference.sizeBytes) : undefined],
] : []);

/** Label/value rows; only values the registry or the catalogue really has are listed. */
function Facts({ label, rows }: { label: string; rows: Array<[string, string | undefined]> }) {
  return (
    <dl aria-label={label} className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
      {rows.filter(([, value]) => value).map(([name, value]) => (
        <div key={name} className="contents"><dt className="mt-2 text-ink-muted sm:mt-0">{name}</dt><dd className="min-w-0 break-words text-ink">{value}</dd></div>))}
    </dl>
  );
}
const TYPE_LABEL: Record<string, string> = { act: 'ACT policy', smolvla: 'SmolVLA policy', evo1: 'Evo-1 VLA policy' };
const typeText = (r?: ApiCatalogModel['registry'] | null) => (r ? TYPE_LABEL[r.type] ?? r.type : 'Vision-Language-Action (VLA) policy');
const registryRows = (r?: ApiCatalogModel['registry'] | null): Array<[string, string | undefined]> => (r ? [
  ['Hugging Face', r.huggingFaceId], ['Pinned revision', r.revision], ['Cameras needed', r.cameras.join(', ')], ['Input / output', `${r.stateDim} joint values in, ${r.actionDim} out`],
  ['Supported tasks', tasksText(r)], ['Physical acceptance', 'Not accepted yet. Inference on recorded frames is not a robot test.'],
] : []);
const CHECK_LABEL: Record<string, string> = { robotType: 'Robot type', cameras: 'Camera schema', jointOrder: 'Joint order', actionDimension: 'Action dimension', normalization: 'Normalization' };
const compatibilityRows = (r?: ApiCatalogModel['registry'] | null): Array<[string, string | undefined]> => (r?.compatibility ?? []).map((c) => [CHECK_LABEL[c.check] ?? c.check, `${c.status === 'OK' ? 'Checked' : 'Not verified'}. ${c.detail}`]);
const tasksText = (r?: ApiCatalogModel['registry'] | null) => (r?.supportedTasks?.length
  ? r.supportedTasks.map((t) => `${t.task} (${t.objects.map((o) => o ?? 'any object').join(', ')} → ${t.destinations.join(', ')})`).join('; ')
  : 'None declared. A prompt is not run on this model until a task is declared.');
const catalogRows = (c: ApiCatalogModel): Array<[string, string | undefined]> => [
  ['Identifier', c.key], ['Name', c.name], ['Version', c.version], ['Type', typeText(c.registry)], ...registryRows(c.registry), ['Compatible robot', `${c.robotType} (your school needs one registered)`],
  ['Runtime', c.runtime], ['Source', c.source], ['Licence', c.license], ['Description', c.description],
];

/**
 * School Admin: VLA models of THEIR school, chosen only from the system catalogue. This is a registry: READY means the runtime's checksum matched the catalogue pin,
 * not that the model was loaded, run or connected to a robot. Nothing here runs a model or moves a robot, and nothing is uploaded or downloaded.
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
  const [source, setSource] = useState<'catalogue' | 'huggingface'>('catalogue');
  const [hf, setHf] = useState({ name: '', type: 'act', huggingFaceId: '' });
  const hfReady = hf.name.trim().length >= 2 && HF_INPUT.test(hf.huggingFaceId.trim());
  const hfBody = () => ({ name: hf.name.trim(), type: hf.type, huggingFaceId: hf.huggingFaceId.trim() });
  const resolve = useMutation({ mutationFn: () => schoolAiModelApi.resolveHuggingFace(orgId!, token, hfBody()) });
  const registerHf = useMutation({ mutationFn: () => schoolAiModelApi.registerHuggingFace(orgId!, token, hfBody()), onSuccess: () => { setImporting(false); setHf({ name: '', type: 'act', huggingFaceId: '' }); resolve.reset(); return refresh(); } });
  const [validating, setValidating] = useState<ApiSchoolAiModel | null>(null);
  const [details, setDetails] = useState<ApiSchoolAiModel | null>(null);
  const [disabling, setDisabling] = useState<ApiSchoolAiModel | null>(null);
  const [sha, setSha] = useState('');
  // Validate dialog: the hash of a chosen file is computed here, in a worker; the file itself is never sent anywhere.
  const [fileHash, setFileHash] = useState<{ name: string; size: number; sha: string } | null>(null);
  const [hashing, setHashing] = useState<{ name: string; bytes: number; total: number } | null>(null);
  const [hashError, setHashError] = useState('');
  const job = useRef<FileHashJob | null>(null);
  const resetHash = () => { job.current?.cancel(); job.current = null; setFileHash(null); setHashing(null); setHashError(''); };
  const chooseFile = (file: File | undefined) => {
    resetHash(); setSha('');
    if (!file) return;
    if (!/\.safetensors$/i.test(file.name)) { setHashError('Choose the model.safetensors checkpoint file.'); return; }
    setHashing({ name: file.name, bytes: 0, total: file.size });
    const current = hashFile(file, (bytes, total) => setHashing({ name: file.name, bytes, total }));
    job.current = current;
    current.promise.then((value) => { if (job.current !== current) return; job.current = null; setHashing(null); setFileHash({ name: file.name, size: file.size, sha: value }); setSha(value); },
      (error) => { if (job.current !== current && error instanceof HashCancelled) return; job.current = null; setHashing(null); if (!(error instanceof HashCancelled)) setHashError('The file could not be read. Choose it again or enter the SHA-256 by hand.'); });
  };
  const [tasking, setTasking] = useState<ApiSchoolAiModel | null>(null);
  const [draft, setDraft] = useState({ task: '', objects: '', tray: false, box: false, bin: false });
  const openTasks = (m: ApiSchoolAiModel) => {
    const t = (m.validation?.registry ?? entryOf(m)?.registry)?.supportedTasks?.[0];
    declare.reset();
    setDraft({ task: t?.task ?? '', objects: (t?.objects ?? []).filter(Boolean).join(', '), tray: Boolean(t?.destinations.includes('tray')), box: Boolean(t?.destinations.includes('box')), bin: Boolean(t?.destinations.includes('bin')) });
    setTasking(m);
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['school-admin', 'ai-models'] });
  const register = useMutation({ mutationFn: () => { const m = catalog.data!.find((c) => c.key === catalogKey)!; return schoolAiModelApi.register(orgId!, token, { catalogKey: m.key, version: m.version }); }, onSuccess: () => { setImporting(false); setCatalogKey(''); return refresh(); } });
  const validate = useMutation({ mutationFn: () => { const value = sha.trim().toLowerCase(); const fromFile = fileHash !== null && fileHash.sha === value; return schoolAiModelApi.validate(orgId!, validating!.id, token, value, fromFile ? { method: 'browser-file-sha256', fileName: fileHash.name, sizeBytes: fileHash.size } : { method: 'manual-sha256' }); }, onSuccess: () => { resetHash(); setValidating(null); setSha(''); return refresh(); } });
  const activate = useMutation({ mutationFn: (id: string) => schoolAiModelApi.activate(orgId!, id, token), onSuccess: refresh });
  const declare = useMutation({
    mutationFn: () => {
      const colours = draft.objects.split(',').map((c) => c.trim().toLowerCase()).filter(Boolean);
      const destinations = (['tray', 'box', 'bin'] as const).filter((d) => draft[d]);
      return schoolAiModelApi.declareTasks(orgId!, tasking!.id, token, draft.task.trim() ? [{ task: draft.task.trim(), objects: colours.length ? colours : [null], destinations }] : []);
    },
    onSuccess: () => { setTasking(null); return refresh(); },
  });
  const disable = useMutation({ mutationFn: (id: string) => schoolAiModelApi.disable(orgId!, id, token), onSuccess: () => { setDisabling(null); return refresh(); } });
  const chosen = catalog.data?.find((c) => c.key === catalogKey);
  const registered = (c: ApiCatalogModel) => (list.data ?? []).some((m) => m.catalogKey === c.key && m.version === c.version);
  const entryOf = (m: ApiSchoolAiModel) => catalog.data?.find((c) => c.key === m.catalogKey);

  if (!orgId) return <div className="mx-auto max-w-5xl p-6"><EmptyState title="No school to manage" description="Your account has no active School Admin membership." /></div>;
  if (capability.isSuccess && !capability.data.available) return <div className="mx-auto max-w-5xl p-6"><EmptyState title="AI Models are not available yet" description="This feature is waiting for a database update on the server. Nothing is wrong with your account; please try again after the update." /></div>;
  const loadError = capability.error ?? list.error ?? catalog.error;
  return (
    <div className="mx-auto w-full min-w-0 max-w-[1240px] space-y-6 px-4 py-6 md:px-8 md:py-9">
      <PageHeader title="AI Models" description="VLA models your school may use, from the system catalogue or read from a public Hugging Face repository. Registering or activating a model never runs it and never moves a robot; every robot run still needs Instructor approval and an Operator." actions={<Button onClick={() => { register.reset(); setCatalogKey(''); setSource('catalogue'); resolve.reset(); registerHf.reset(); setImporting(true); }} disabled={!ready}>Import model</Button>} />
      {capability.isLoading || list.isLoading ? <p role="status" className="text-sm text-ink-muted">Loading models…</p> : null}
      {loadError ? <Alert tone="danger" action={<Button size="sm" variant="secondary" onClick={() => { void capability.refetch(); if (ready) { void list.refetch(); void catalog.refetch(); } }}>Retry</Button>}>{message(loadError)}</Alert> : null}
      {activate.error ? <Alert tone="danger">{message(activate.error)}</Alert> : null}
      {list.isSuccess && list.data.length === 0 ? <EmptyState title="No models yet" description="Your school has not registered a model. Use Import model to see what the system catalogue supports; no model is required." /> : null}
      <ul className="grid gap-4 lg:grid-cols-2">
        {(list.data ?? []).map((m) => (
          <li key={m.id} className="flex min-w-0 flex-col rounded-xl border border-line bg-surface p-5" aria-label={`${m.name} ${m.version}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0"><h2 className="break-words text-lg font-semibold text-ink">{m.name}</h2><p className="break-words text-sm text-ink-muted">Version {m.version}</p></div>
              <div className="flex gap-2"><Badge tone={STATUS[m.status][1]}>{STATUS[m.status][0]}</Badge><Badge tone={m.active ? 'ok' : 'neutral'}>{m.active ? 'Active' : 'Inactive'}</Badge></div>
            </div>
            <p className="mt-3 text-sm text-ink-muted">Robot: {m.robotType} · Runtime: {m.runtime}</p>
            <p className="text-sm text-ink-muted">{validationText(m)}</p>
            <Facts label="Model status" rows={lifecycleRows(m)} />
            {m.status === 'DISABLED' ? <p className="text-sm text-ink-muted">Disabled models stay listed and cannot be activated again.</p> : null}
            {m.status === 'REGISTERED' && !hasTrustedReference(m.validation?.registry ?? entryOf(m)?.registry) ? <p className="text-sm text-warn">No trusted checksum reference from the source, so it cannot be approved without verification. Use Validate file (advanced).</p> : null}
            <div className="mt-auto flex flex-wrap gap-2 pt-4">
              <Button variant="ghost" onClick={() => setDetails(m)}>Details</Button>
              {m.status === 'READY' && !m.active ? <Button onClick={() => activate.mutate(m.id)} disabled={activate.isPending}>Activate</Button> : null}
              {m.status === 'REGISTERED' && hasTrustedReference(m.validation?.registry ?? entryOf(m)?.registry) ? <Button onClick={() => activate.mutate(m.id)} disabled={activate.isPending}>Approve &amp; activate</Button> : null}
              {m.status !== 'DISABLED' && m.validation?.checksumMatches !== true ? <Button variant="secondary" onClick={() => { validate.reset(); resetHash(); setSha(''); setValidating(m); }}>Validate file (advanced)</Button> : null}
              {m.status !== 'DISABLED' && (m.validation?.registry ?? entryOf(m)?.registry) ? <Button variant="secondary" onClick={() => openTasks(m)}>Tasks</Button> : null}
              {m.status !== 'DISABLED' ? <Button variant="secondary" onClick={() => { disable.reset(); setDisabling(m); }}>Disable</Button> : null}
            </div>
          </li>
        ))}
      </ul>

      <Dialog open={importing} onClose={() => setImporting(false)} title="Import model" description="Register a model the system supports. Nothing is uploaded, downloaded or run."
        footer={<><Button variant="secondary" onClick={() => setImporting(false)}>Cancel</Button>
          {source === 'catalogue'
            ? <Button disabled={!chosen || registered(chosen) || register.isPending} loading={register.isPending} onClick={() => register.mutate()}>Confirm import</Button>
            : resolve.isSuccess && !resolve.isPending
              ? <Button disabled={registerHf.isPending} loading={registerHf.isPending} onClick={() => registerHf.mutate()}>Confirm import</Button>
              : <Button disabled={!hfReady || resolve.isPending} loading={resolve.isPending} onClick={() => resolve.mutate()}>Check model</Button>}</>}>
        <div className="space-y-4">
          <div role="tablist" aria-label="Model source" className="flex gap-2">
            {(['catalogue', 'huggingface'] as const).map((k) => <Button key={k} variant={source === k ? 'primary' : 'secondary'} role="tab" aria-selected={source === k} onClick={() => setSource(k)}>{k === 'catalogue' ? 'From the catalogue' : 'From Hugging Face'}</Button>)}
          </div>
          {source === 'huggingface' ? (
            <div className="space-y-4">
              <Field label="Model name">{(p) => <input {...p} className={inputClasses} value={hf.name} maxLength={80} onChange={(e) => { resolve.reset(); setHf({ ...hf, name: e.target.value }); }} />}</Field>
              <Field label="Model type">{(p) => <select {...p} className={inputClasses} value={hf.type} onChange={(e) => { resolve.reset(); setHf({ ...hf, type: e.target.value }); }}>
                <option value="act">ACT</option><option value="smolvla">SmolVLA</option><option value="yolo">YOLO</option></select>}</Field>
              <Field label="Hugging Face model ID or URL" hint="owner/name or the huggingface.co page address. The server pins the current commit and reads the file SHA-256 Hugging Face reports; nothing is downloaded.">{(p) => <input {...p} className={inputClasses} value={hf.huggingFaceId} spellCheck={false} autoComplete="off" onChange={(e) => { resolve.reset(); setHf({ ...hf, huggingFaceId: e.target.value }); }} />}</Field>
              {resolve.isPending ? <p role="status" className="text-sm text-ink-muted">Reading Hugging Face…</p> : null}
              {resolve.isSuccess ? <Facts label="Model read from Hugging Face" rows={[...catalogRows(resolve.data), ...referenceRows(resolve.data.registry), ['Checkpoint SHA-256', resolve.data.checksumSha256], ['Next step', 'After import: check the model, declare its tasks, then Approve & activate. You do not download the model or enter a checksum: each station downloads this exact commit and verifies the file itself.']]} /> : null}
              {resolve.isError ? <p role="alert" className="text-sm text-danger">{message(resolve.error)}</p> : null}
              {registerHf.isError ? <p role="alert" className="text-sm text-danger">{message(registerHf.error)}</p> : null}
            </div>) : null}
        {source === 'catalogue' ? <div className="space-y-4">
          {catalog.isLoading ? <p role="status" className="text-sm text-ink-muted">Loading the catalogue…</p> : null}
          {catalog.error ? <Alert tone="danger">{message(catalog.error)}</Alert> : null}
          {catalog.isSuccess && catalog.data.length === 0 ? <p className="text-sm text-ink-muted">The system catalogue has no models yet. A model appears here once the system team adds it.</p> : null}
          {catalog.data?.length ? (
            <Field label="Supported model" hint="Only models in the system catalogue can be registered; links and files are not accepted.">
              {(p) => <select {...p} className={inputClasses} value={catalogKey} onChange={(e) => { register.reset(); setCatalogKey(e.target.value); }}>
                <option value="">Select a model…</option>
                {catalog.data.map((c) => <option key={c.key} value={c.key}>{c.name} — {c.version}{registered(c) ? ' (already registered)' : ''}</option>)}
              </select>}
            </Field>) : null}
          {chosen ? <Facts label="Model information" rows={[...catalogRows(chosen), ['Next step', 'After import: check the model, declare its tasks, then activate it. Stations verify the downloaded file themselves.']]} /> : null}
          {chosen && registered(chosen) ? <p className="text-sm text-warn">{REASONS.MODEL_ALREADY_REGISTERED}</p> : null}
          {register.isError ? <p role="alert" className="text-sm text-danger">{message(register.error)}</p> : null}
        </div> : null}
        </div>
      </Dialog>

      <Dialog open={Boolean(details)} onClose={() => setDetails(null)} title="Model details" footer={<Button variant="secondary" onClick={() => setDetails(null)}>Close</Button>}>
        {details ? <Facts label="Registered model" rows={[
          ['Identifier', details.catalogKey], ['Name', details.name], ['Version', details.version], ['Type', typeText(details.validation?.registry ?? entryOf(details)?.registry)], ...registryRows(details.validation?.registry ?? entryOf(details)?.registry),
          ...compatibilityRows(details.validation?.registry ?? entryOf(details)?.registry),
          ['Description', entryOf(details)?.description ?? (details.validation?.registry?.origin === 'huggingface' ? 'Imported from Hugging Face; the server read and pinned its metadata.' : 'This model is no longer in the system catalogue.')],
          ['Compatible robot', details.robotType], ['Runtime', details.runtime], ['Source', details.source], ['Licence', details.license],
          ...referenceRows(details.validation?.registry ?? entryOf(details)?.registry), ['Status', `${STATUS[details.status][0]}, ${details.active ? 'active' : 'inactive'}`], ['Validation', validationText(details)], ...verificationRows(details),
          ['Inference', 'Not connected. This server has no inference runtime for the model.'], ['Registered', new Date(details.createdAt).toLocaleString()],
        ]} /> : null}
      </Dialog>

      <Dialog open={Boolean(tasking)} onClose={() => setTasking(null)} title="Supported tasks" description="What this checkpoint was trained to do, from its model card and dataset. Instructors' prompts outside it are refused. Leave the task empty to remove the declaration."
        footer={<><Button variant="secondary" onClick={() => setTasking(null)}>Cancel</Button>
          <Button loading={declare.isPending} disabled={declare.isPending || (draft.task.trim() !== '' && !draft.tray && !draft.box && !draft.bin)} onClick={() => declare.mutate()}>Save</Button></>}>
        <div className="space-y-4">
          <Field label="Task">{(p) => <input {...p} className={inputClasses} value={draft.task} maxLength={200} onChange={(e) => setDraft({ ...draft, task: e.target.value })} />}</Field>
          <Field label="Object colours" hint="Lowercase names separated by commas, for example red, blue. Leave empty when the model does not tell colours apart.">{(p) => <input {...p} className={inputClasses} value={draft.objects} onChange={(e) => setDraft({ ...draft, objects: e.target.value })} />}</Field>
          <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="mb-1 text-ink-muted">Destinations</legend>
            {(['tray', 'box', 'bin'] as const).map((d) => <label key={d} className="flex items-center gap-2"><input type="checkbox" checked={draft[d]} onChange={(e) => setDraft({ ...draft, [d]: e.target.checked })} />{d}</label>)}
          </fieldset>
          {declare.isError ? <p role="alert" className="text-sm text-danger">{message(declare.error)}</p> : null}
        </div>
      </Dialog>

      <Dialog open={Boolean(validating)} onClose={() => { resetHash(); setValidating(null); }} title="Validate file (advanced)"
        description="Optional. Models with a trusted reference are approved without this; stations verify the file they download. Choose the checkpoint file on this computer if you want to check it yourself. Its SHA-256 is computed here in your browser while the file is read in pieces; the file is never uploaded. You can also paste a SHA-256 by hand."
        footer={<><Button variant="secondary" onClick={() => { resetHash(); setValidating(null); }}>Cancel</Button><Button disabled={!SHA64.test(sha.trim().toLowerCase()) || validate.isPending || hashing !== null} loading={validate.isPending} onClick={() => validate.mutate()}>Validate</Button></>}>
        {(() => {
          const reference = (validating?.validation?.registry ?? (validating ? entryOf(validating)?.registry : undefined))?.reference?.artifactSha256;
          const value = sha.trim().toLowerCase();
          return (
            <div className="space-y-4">
              <Field label="Checkpoint file (model.safetensors)" hint="Large files are read in a background worker, so this page stays usable. Nothing is uploaded.">{(p) => <input {...p} type="file" accept=".safetensors" className={inputClasses} onChange={(e) => chooseFile(e.target.files?.[0])} />}</Field>
              {hashing ? <div role="status" className="space-y-1 text-sm text-ink-muted">
                <p>Computing SHA-256 of {hashing.name}: {hashing.total ? Math.min(100, Math.floor((hashing.bytes / hashing.total) * 100)) : 0}% ({mb(hashing.bytes)} of {mb(hashing.total)})</p>
                <progress className="w-full" max={hashing.total || 1} value={hashing.bytes} aria-label="SHA-256 progress" />
                <Button size="sm" variant="secondary" onClick={() => { resetHash(); }}>Stop</Button></div> : null}
              {hashError ? <p role="alert" className="text-sm text-danger">{hashError}</p> : null}
              {fileHash ? <p role="status" className="text-sm text-ink-muted">SHA-256 of {fileHash.name} ({mb(fileHash.size)}) computed and filled in below.</p> : null}
              <Field label="Artifact SHA-256" hint="64 hexadecimal characters. Filled in from the file, or enter it by hand.">{(p) => <input {...p} className={inputClasses} value={sha} onChange={(e) => { setSha(e.target.value); }} spellCheck={false} autoComplete="off" />}</Field>
              {reference && SHA64.test(value) ? (value === reference
                ? <p role="status" className="text-sm text-ok">Matches the Hugging Face reference SHA-256 for the pinned commit.</p>
                : <p role="alert" className="text-sm text-danger">Does not match the Hugging Face reference SHA-256. The file is a different version, or it is damaged. Do not validate it.</p>) : null}
              {reference ? <p className="break-all text-xs text-ink-muted">Reference: {reference}</p> : <p className="text-xs text-ink-muted">This model has no stored Hugging Face reference; the server compares with its pinned checksum when you validate.</p>}
              {validate.isError ? <p role="alert" className="text-sm text-danger">{message(validate.error)}</p> : null}
            </div>);
        })()}
      </Dialog>

      <ConfirmDialog open={Boolean(disabling)} title={`Disable ${disabling?.name ?? 'this model'}?`} description="Instructors stop seeing it. A disabled model cannot be activated or registered again."
        confirmLabel="Disable model" loading={disable.isPending} error={disable.isError ? message(disable.error) : undefined}
        onConfirm={() => disable.mutate(disabling!.id)} onCancel={() => setDisabling(null)} />
    </div>
  );
}
