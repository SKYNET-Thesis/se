import { ArrowLeftIcon, BellIcon, SettingsIcon } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { NotificationKind } from '../../queries/notificationModel';
import { cn } from '../../utils/cn';
import { KIND_STYLE, KindIcon, whenOf } from './notificationParts';
import { useNotificationFeed, type NotificationView } from './useNotificationFeed';

type Filter = 'all' | NotificationKind;
const FILTERS: Array<{ value: Filter; label: string }> = [{ value: 'all', label: 'All notifications' }, { value: 'success', label: 'Success' }, { value: 'error', label: 'Errors' }, { value: 'warning', label: 'Warnings' }, { value: 'info', label: 'Information' }];

export function NotificationBell() {
  const feed = useNotificationFeed();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'all' | 'unread'>('all');
  const [filter, setFilter] = useState<Filter>('all');
  const [detailId, setDetailId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); triggerRef.current?.focus(); } };
    document.addEventListener('pointerdown', onPointer); document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onPointer); document.removeEventListener('keydown', onKey); };
  }, [open]);
  useEffect(() => { if (!open) setDetailId(null); }, [open]);
  const visible = useMemo(() => (feed.events ?? []).filter((event) => (tab === 'all' || !event.read) && (filter === 'all' || event.kind === filter)), [feed.events, tab, filter]);
  if (!feed.events) return null;
  const detail = detailId ? feed.events.find((event) => event.id === detailId) ?? null : null;
  const label = feed.unread ? `Notifications, ${feed.unread} unread` : 'Notifications, none unread';
  const openDetail = (event: NotificationView) => { feed.readOne(event.id); setDetailId(event.id); };

  return (
    <div ref={rootRef} className="relative">
      <button ref={triggerRef} type="button" onClick={() => setOpen((value) => !value)} aria-label={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined} data-testid="notification-bell"
        className={cn('relative rounded-md border border-transparent p-2 text-ink-muted transition-colors hover:bg-sunken hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', open && 'border-line bg-surface text-ink shadow-hairline')}>
        <BellIcon className="h-5 w-5" aria-hidden />
        {feed.unread > 0 && <span aria-hidden data-testid="notification-badge" className="absolute -right-0.5 -top-0.5 grid min-w-[18px] place-items-center rounded-full bg-danger px-1 text-[11px] font-semibold leading-[18px] text-white">{feed.unread > 99 ? '99+' : feed.unread}</span>}
      </button>
      {open && (
        <div id={panelId} role="dialog" aria-label="Notifications" data-testid="notification-popover"
          className="fixed inset-x-2 top-14 z-30 sm:absolute sm:inset-x-auto sm:right-[-8px] sm:top-[calc(100%+10px)] sm:w-[min(94vw,600px)]">
          <span aria-hidden className="absolute -top-[7px] right-4 hidden h-3.5 w-3.5 rotate-45 rounded-tl-[3px] border-l border-t border-line bg-surface sm:block" />
          <div className="relative flex max-h-[min(80vh,700px)] min-h-[260px] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-pop">
            {detail ? <NotificationDetailView event={detail} onBack={() => setDetailId(null)} onNavigate={() => setOpen(false)} /> : (
              <>
                <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
                  <label className="relative min-w-0">
                    <span className="sr-only">Filter by type</span>
                    <select value={filter} onChange={(event) => setFilter(event.target.value as Filter)} data-testid="notification-filter"
                      className="max-w-full cursor-pointer appearance-none truncate rounded-md bg-transparent py-1 pr-6 text-base font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                      {FILTERS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                    </select>
                    <span aria-hidden className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-xs text-ink-muted">▾</span>
                  </label>
                  <Link to="/settings" onClick={() => setOpen(false)} aria-label="Notification settings" title="Settings" className="rounded-md p-1.5 text-ink-muted hover:bg-sunken hover:text-ink"><SettingsIcon className="h-[18px] w-[18px]" aria-hidden /></Link>
                </div>
                <div className="flex items-center gap-2 px-5 py-3">
                  <div role="tablist" aria-label="Show" className="flex gap-1">
                    {(['all', 'unread'] as const).map((value) => (
                      <button key={value} type="button" role="tab" aria-selected={tab === value} onClick={() => setTab(value)} data-testid={`notification-tab-${value}`}
                        className={cn('rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors', tab === value ? 'bg-sunken text-ink' : 'text-ink-muted hover:text-ink')}>
                        {value === 'all' ? 'All' : `Unread (${feed.unread})`}
                      </button>))}
                  </div>
                  <button type="button" onClick={feed.readAll} disabled={feed.unread === 0} data-testid="notification-read-all" className="ml-auto rounded-md px-2 py-1.5 text-sm font-medium text-accent hover:underline disabled:cursor-default disabled:text-ink-subtle disabled:no-underline">Mark all as read</button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" data-testid="notification-list">
                  {feed.loading && !feed.events.length ? <p role="status" className="px-4 py-10 text-center text-sm text-ink-muted">Loading notifications…</p>
                    : feed.error && !feed.events.length ? <p role="alert" className="mx-3 my-6 rounded-md bg-danger-soft px-4 py-3 text-sm text-danger">Notifications could not be loaded. Check your connection; they refresh by themselves.</p>
                    : visible.length === 0 ? <Empty text={tab === 'unread' ? 'You have read everything.' : filter !== 'all' ? 'Nothing of this type.' : feed.emptyText} />
                    : <ul>{visible.map((event) => <Item key={event.id} event={event} onOpen={() => openDetail(event)} />)}</ul>}
                  {feed.error && feed.events.length > 0 && <p role="alert" className="mx-3 my-2 rounded-md bg-warn-soft px-3 py-2 text-xs text-ink">Some notifications could not be refreshed.</p>}
                </div>
              </>)}
          </div>
        </div>)}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="grid place-items-center px-6 py-12 text-center" data-testid="notification-empty">
      <span aria-hidden className="mb-3 grid h-12 w-12 place-items-center rounded-full bg-sunken text-ink-subtle"><BellIcon className="h-6 w-6" /></span>
      <p className="text-sm font-medium text-ink">No notifications</p>
      <p className="mt-1 max-w-xs text-sm text-ink-muted">{text}</p>
    </div>);
}

function Item({ event, onOpen }: { event: NotificationView; onOpen: () => void }) {
  const when = whenOf(event);
  return (
    <li>
      <button type="button" onClick={onOpen} data-testid="notification-item" data-read={event.read} data-kind={event.kind}
        className="flex w-full items-start gap-3.5 rounded-lg px-3 py-3 text-left transition-colors hover:bg-sunken focus-visible:bg-sunken focus-visible:outline-none">
        <KindIcon kind={event.kind} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3"><span className={cn('truncate text-sm text-ink', event.read ? 'font-medium' : 'font-semibold')}>{event.source}</span><span className="shrink-0 text-xs text-ink-subtle">{when}</span></span>
          <span className={cn('mt-0.5 block text-sm text-ink', event.read ? 'font-normal' : 'font-medium')}>{event.title}</span>
          <span className="mt-0.5 line-clamp-2 block text-sm text-ink-muted">{event.summary}</span>
        </span>
        <span className="mt-1.5 grid h-2.5 w-2.5 shrink-0 place-items-center" aria-label={event.read ? undefined : 'Unread'}>{!event.read && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}</span>
      </button>
    </li>);
}

export function NotificationDetailView({ event, onBack, onNavigate }: { event: NotificationView; onBack: () => void; onNavigate: () => void }) {
  const style = KIND_STYLE[event.kind]; const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { backRef.current?.focus(); }, []);
  const when = whenOf(event);
  return (
    <section aria-label="Notification detail" data-testid="notification-detail" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-3">
        <button ref={backRef} type="button" onClick={onBack} className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-ink-muted hover:bg-sunken hover:text-ink"><ArrowLeftIcon className="h-4 w-4" aria-hidden />Notifications</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="flex items-start gap-4">
          <KindIcon kind={event.kind} className="h-12 w-12" />
          <div className="min-w-0">
            <span className={cn('inline-block rounded-full px-2.5 py-0.5 text-xs font-medium', style.tint, style.ink)}>{style.label}</span>
            <h2 className="mt-1.5 text-lg font-semibold leading-snug text-ink">{event.title}</h2>
            <p className="mt-0.5 text-sm text-ink-muted">{event.source}{when ? ` · ${when}` : ''}</p>
          </div>
        </div>
        <p className="mt-5 text-sm leading-relaxed text-ink">{event.summary}</p>
        {event.details.length > 0 && (
          <dl className="mt-5 divide-y divide-line rounded-lg border border-line text-sm" data-testid="notification-detail-fields">
            {event.details.map((row) => <div key={row.label} className="grid grid-cols-[8.5rem_1fr] gap-3 px-4 py-2.5"><dt className="text-ink-muted">{row.label}</dt><dd className="min-w-0 break-words text-ink">{row.value}</dd></div>)}
          </dl>)}
      </div>
      {event.cta && <div className="border-t border-line px-6 py-3.5"><Link to={event.cta.to} onClick={onNavigate} data-testid="notification-cta" className="inline-flex min-h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">{event.cta.label}</Link></div>}
    </section>);
}
