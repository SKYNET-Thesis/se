import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { SupportThread } from '../../components/support/SupportThread';
import { useRole } from '../../contexts/RoleContext';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { ApiError } from '../../lib/api';
import { edgeDevicesApi } from '../../lib/edgeDevicesApi';
import type { EdgeDevice } from '../../lib/edgeDevicesModel';
import { supportApi } from '../../lib/supportApi';
import { CATEGORY_LABEL, SUPPORT_CATEGORIES, SUPPORT_STATUS_LABEL, SUPPORT_STATUS_TONE, validText, warrantyText, type SupportDetail, type SupportRequest, type Warranty } from '../../lib/supportModel';

/** School Admin: report a problem with one of YOUR school's devices and follow the answer. Warranty is shown only from a verified record (otherwise "Unknown"). */
export function DeviceSupport() {
  const { session } = useSupabaseSession();
  const { memberships } = useRole();
  const token = session?.access_token ?? '';
  const orgId = useMemo(() => memberships.find((m) => m.status === 'active' && m.roleCode === 'school_admin')?.organizationId ?? null, [memberships]);
  const [devices, setDevices] = useState<EdgeDevice[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [warranty, setWarranty] = useState<Warranty | null>(null);
  const [category, setCategory] = useState<string>('HARDWARE');
  const [title, setTitle] = useState(''); const [description, setDescription] = useState('');
  const [requests, setRequests] = useState<SupportRequest[] | null>(null);
  const [open, setOpen] = useState<SupportDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown, fallback: string) => setError(e instanceof ApiError ? e.message : fallback);

  const refresh = useCallback(async () => { if (!token || !orgId) return; try { setRequests((await supportApi.forOrganization(token, orgId)).items); setError(null); } catch (e) { fail(e, 'Could not load the requests.'); } }, [token, orgId]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { if (token && orgId) edgeDevicesApi.list(token, orgId).then((d) => { setDevices(d); setDeviceId((c) => c || d[0]?.id || ''); }).catch((e) => fail(e, 'Could not load the devices.')); }, [token, orgId]);
  useEffect(() => { setWarranty(null); if (token && deviceId) supportApi.warranty(token, deviceId).then(setWarranty).catch(() => setWarranty(null)); }, [token, deviceId]);

  const submit = async () => {
    setBusy(true);
    try { const created = await supportApi.create(token, deviceId, { category, title: title.trim(), description: description.trim() }); setTitle(''); setDescription(''); setOpen(created); await refresh(); setError(null); }
    catch (e) { fail(e, 'Could not send the request.'); } finally { setBusy(false); }
  };
  const run = async (fn: () => Promise<SupportDetail>) => { setBusy(true); try { setOpen(await fn()); await refresh(); setError(null); } catch (e) { fail(e, 'The action failed.'); } finally { setBusy(false); } };
  const show = async (id: string) => { try { setOpen(await supportApi.get(token, id)); } catch (e) { fail(e, 'Could not open the request.'); } };

  if (!orgId) return <div className="mx-auto max-w-5xl p-6"><EmptyState title="No school to manage" description="Your account has no active School Admin membership." /></div>;
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <PageHeader title="Device support" eyebrow={<Badge tone="outline">Support requests are not a warranty claim</Badge>}
        description="Report a problem with a device of your school and follow VISTA support's answer. Describe what you see; do not paste passwords, enrollment codes or keys." />
      {error && <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
      <section aria-label="Report an issue" className="space-y-3 rounded-lg border border-line p-4">
        <h2 className="text-sm font-semibold">Report an issue</h2>
        {devices.length === 0 ? <p className="text-sm text-ink-muted">Your school has no registered device yet (see Edge devices).</p> : (<>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">Device<select className="mt-1 block h-9 rounded-md border border-line bg-surface px-2 text-sm" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>{devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
            <label className="text-sm">Category<select className="mt-1 block h-9 rounded-md border border-line bg-surface px-2 text-sm" value={category} onChange={(e) => setCategory(e.target.value)}>{SUPPORT_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></label>
            <label className="min-w-64 flex-1 text-sm">Summary<input className="mt-1 block h-9 w-full rounded-md border border-line bg-surface px-2 text-sm" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} /></label>
          </div>
          <p className="text-xs text-ink-muted" data-testid="device-warranty">Warranty for this device: <strong>{warrantyText(warranty)}</strong>. Warranty terms are decided by the device's manufacturer or supplier; VISTA shows a status only after it has been verified.</p>
          <label className="block text-sm">What is happening?<textarea className="mt-1 block min-h-24 w-full rounded-md border border-line bg-surface p-2 text-sm" value={description} maxLength={4000} onChange={(e) => setDescription(e.target.value)} /></label>
          <Button variant="primary" loading={busy} disabled={busy || !deviceId || !validText(title, 3, 160) || !validText(description, 1, 4000)} onClick={submit}>Send to VISTA support</Button>
        </>)}
      </section>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-label="Requests of your school">
          <h2 className="mb-2 text-sm font-semibold">Requests of your school</h2>
          {requests === null ? <div className="h-20 animate-pulse rounded-md bg-sunken" aria-busy="true" /> : requests.length === 0 ? <EmptyState title="No requests" description="Requests you send appear here with their status." /> : (
            <ul className="divide-y divide-line rounded-md border border-line">{requests.map((r) => (
              <li key={r.id}><button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-sunken" onClick={() => void show(r.id)} data-testid={`support-${r.title}`}>
                <span className="truncate">{r.title}<span className="ml-2 text-xs text-ink-muted">{r.deviceName}</span></span><Badge tone={SUPPORT_STATUS_TONE[r.status]} dot>{SUPPORT_STATUS_LABEL[r.status]}</Badge></button></li>))}</ul>)}
        </section>
        <section aria-label="Request">
          {open ? <SupportThread detail={open} actor="school_admin" busy={busy} onComment={async (t) => { await run(() => supportApi.comment(token, open.id, t)); }} onStatus={(to) => void run(() => supportApi.status(token, open.id, to))} />
            : <EmptyState title="Select a request" description="Open one to read the history or reply." />}
        </section>
      </div>
    </div>);
}
