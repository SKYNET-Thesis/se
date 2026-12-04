import { useCallback, useEffect, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageHeader } from '../../components/ui/PageHeader';
import { SupportThread } from '../../components/support/SupportThread';
import { useSupabaseSession } from '../../contexts/SupabaseSessionContext';
import { ApiError } from '../../lib/api';
import { supportApi } from '../../lib/supportApi';
import { SUPPORT_STATUS_LABEL, SUPPORT_STATUS_TONE, type SupportDetail, type SupportRequest, type SupportStatus, type WarrantyStatus } from '../../lib/supportModel';

const WARRANTY_OPTIONS: WarrantyStatus[] = ['UNKNOWN', 'ACTIVE', 'EXPIRED', 'NOT_COVERED'];
/** System Administrator as VISTA support operator: inbox of all schools' requests, assign, reply, change status, record a VERIFIED warranty. */
export function SupportInbox() {
  const { session } = useSupabaseSession();
  const token = session?.access_token ?? '';
  const [status, setStatus] = useState('');
  const [items, setItems] = useState<SupportRequest[] | null>(null);
  const [open, setOpen] = useState<SupportDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [w, setW] = useState({ status: 'UNKNOWN', provider: '', reference: '', validFrom: '', validUntil: '', note: '' });
  const fail = (e: unknown, fallback: string) => setError(e instanceof ApiError ? e.message : fallback);
  const refresh = useCallback(async () => { if (!token) return; try { setItems((await supportApi.inbox(token, status || undefined)).items); setError(null); } catch (e) { fail(e, 'Could not load the inbox.'); } }, [token, status]);
  useEffect(() => { void refresh(); }, [refresh]);
  const run = async (fn: () => Promise<SupportDetail>) => { setBusy(true); try { setOpen(await fn()); await refresh(); setError(null); } catch (e) { fail(e, 'The action failed.'); } finally { setBusy(false); } };
  const show = async (id: string) => { try { const d = await supportApi.get(token, id); setOpen(d); setW({ status: d.warranty.status, provider: d.warranty.provider ?? '', reference: d.warranty.reference ?? '', validFrom: d.warranty.validFrom?.slice(0, 10) ?? '', validUntil: d.warranty.validUntil?.slice(0, 10) ?? '', note: d.warranty.note ?? '' }); } catch (e) { fail(e, 'Could not open the request.'); } };
  const saveWarranty = async () => {
    if (!open) return; setBusy(true);
    try { await supportApi.setWarranty(token, open.deviceId, { status: w.status, provider: w.provider, reference: w.reference, validFrom: w.validFrom, validUntil: w.validUntil, note: w.note }); setOpen(await supportApi.get(token, open.id)); setError(null); }
    catch (e) { fail(e, 'Could not save the warranty record.'); } finally { setBusy(false); }
  };
  const input = 'mt-1 block h-8 w-full rounded border border-line bg-surface px-2 text-xs';
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <PageHeader title="Support inbox" eyebrow={<Badge tone="accent">VISTA support</Badge>} description="Device support requests from all schools. Record a warranty only after checking the supplier or manufacturer paperwork." />
      {error && <div role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
      <label className="block text-sm">Status<select className="mt-1 block h-9 rounded-md border border-line bg-surface px-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{(Object.keys(SUPPORT_STATUS_LABEL) as SupportStatus[]).map((s) => <option key={s} value={s}>{SUPPORT_STATUS_LABEL[s]}</option>)}</select></label>
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-label="Requests">
          {items === null ? <div className="h-20 animate-pulse rounded-md bg-sunken" aria-busy="true" /> : items.length === 0 ? <EmptyState title="Inbox is empty" description="No request matches this filter." /> : (
            <ul className="divide-y divide-line rounded-md border border-line">{items.map((r) => (
              <li key={r.id}><button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-sunken" onClick={() => void show(r.id)} data-testid={`inbox-${r.title}`}>
                <span className="truncate">{r.title}<span className="ml-2 text-xs text-ink-muted">{r.deviceName}</span></span><Badge tone={SUPPORT_STATUS_TONE[r.status]} dot>{SUPPORT_STATUS_LABEL[r.status]}</Badge></button></li>))}</ul>)}
        </section>
        <section aria-label="Request" className="space-y-4">
          {open ? (<>
            <SupportThread detail={open} actor="support_operator" busy={busy} onComment={async (t) => { await run(() => supportApi.comment(token, open.id, t)); }} onStatus={(to) => void run(() => supportApi.status(token, open.id, to))} onAssign={() => void run(() => supportApi.assign(token, open.id))} />
            <div className="space-y-2 rounded-md border border-line p-3" aria-label="Warranty record">
              <h3 className="text-sm font-semibold">Warranty record for {open.deviceName}</h3>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs">Status<select className={input} value={w.status} onChange={(e) => setW({ ...w, status: e.target.value })}>{WARRANTY_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
                <label className="text-xs">Provider<input className={input} value={w.provider} maxLength={160} onChange={(e) => setW({ ...w, provider: e.target.value })} /></label>
                <label className="text-xs">Reference<input className={input} value={w.reference} maxLength={160} onChange={(e) => setW({ ...w, reference: e.target.value })} /></label>
                <label className="text-xs">Valid from<input className={input} type="date" value={w.validFrom} onChange={(e) => setW({ ...w, validFrom: e.target.value })} /></label>
                <label className="text-xs">Valid until<input className={input} type="date" value={w.validUntil} onChange={(e) => setW({ ...w, validUntil: e.target.value })} /></label>
                <label className="text-xs">Note<input className={input} value={w.note} maxLength={1000} onChange={(e) => setW({ ...w, note: e.target.value })} /></label>
              </div>
              <p className="text-xs text-ink-muted">Saving anything other than UNKNOWN records you as the verifier and the time.</p>
              <Button size="sm" variant="secondary" disabled={busy} onClick={saveWarranty}>Save warranty record</Button>
            </div></>) : <EmptyState title="Select a request" description="Open one to reply, assign or change its status." />}
        </section>
      </div>
    </div>);
}
