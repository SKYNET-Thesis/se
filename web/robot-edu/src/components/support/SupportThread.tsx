import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { MessageForm } from './MessageForm';
import { CATEGORY_LABEL, SUPPORT_STATUS_LABEL, SUPPORT_STATUS_TONE, TRANSITION_LABEL, canComment, nextStatuses, warrantyText, type SupportActor, type SupportDetail, type SupportStatus } from '../../lib/supportModel';

/** One support request: status, warranty (UNKNOWN unless verified), history, comment box and the status changes this actor may make. */
export function SupportThread({ detail, actor, busy, onComment, onStatus, onAssign }: { detail: SupportDetail; actor: SupportActor; busy: boolean; onComment: (text: string) => Promise<void>; onStatus: (to: SupportStatus) => void; onAssign?: () => void }) {
  const moves = nextStatuses(detail.status, actor);
  return (
    <div className="space-y-3 rounded-md border border-line p-3" data-testid="support-thread">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{detail.title}</h3>
        <Badge tone={SUPPORT_STATUS_TONE[detail.status]} dot>{SUPPORT_STATUS_LABEL[detail.status]}</Badge>
      </div>
      <p className="text-xs text-ink-muted">{detail.deviceName} · {CATEGORY_LABEL[detail.category as keyof typeof CATEGORY_LABEL] ?? detail.category} · {detail.assigned ? 'Assigned' : 'Not assigned yet'}</p>
      <p className="text-xs" data-testid="warranty-status">Warranty: <strong>{warrantyText(detail.warranty)}</strong></p>
      <ul className="space-y-2">{detail.events.map((e, i) => (
        <li key={i} className="rounded-md bg-sunken p-2 text-sm">
          <span className="block text-xs text-ink-muted">{e.actorRole === 'support_operator' ? 'VISTA support' : 'School admin'} · {new Date(e.at).toLocaleString()}{e.kind === 'STATUS' ? ` · ${e.fromStatus} → ${e.toStatus}` : e.kind === 'ASSIGNED' ? ' · assigned' : ''}</span>
          {e.message && <span className="whitespace-pre-wrap">{e.message}</span>}
        </li>))}</ul>
      {canComment(detail.status) && <MessageForm label="Add a message" submitLabel="Send" onSend={onComment} />}
      <div className="flex flex-wrap gap-2">
        {onAssign && detail.status !== 'CLOSED' && <Button size="sm" variant="secondary" disabled={busy} onClick={onAssign}>Assign to me</Button>}
        {moves.map((to) => <Button key={to} size="sm" variant={to === 'CLOSED' ? 'danger' : 'secondary'} disabled={busy} onClick={() => onStatus(to)}>{TRANSITION_LABEL[to] ?? to}</Button>)}
      </div>
    </div>);
}
