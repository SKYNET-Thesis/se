import { AnimatePresence, motion } from 'framer-motion';
import { XIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { requestNotificationDetail } from '../../lib/notificationUi';
import { KIND_STYLE, KindIcon } from './notificationParts';
import { useNotificationFeed, type NotificationView } from './useNotificationFeed';

const LIFETIME_MS = 7000;
const MAX_VISIBLE = 3;

/**
 * A toast for each notification that arrives while the page is open, top right: at most three at a time, gone after about seven seconds
 * (paused while the pointer or focus is on it). The first load of a page only records what already exists, so a refresh never replays history.
 * The server's notification id is the identity: an id is toasted once. Dismissing only hides the toast; the notification stays in the centre.
 */
export function NotificationToasts() {
  const { items, ready } = useNotificationFeed();
  const [toasts, setToasts] = useState<NotificationView[]>([]);
  const known = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (known.current === null) { known.current = new Set(items.map((item) => item.id)); return; }
    const fresh = items.filter((item) => !item.read && !known.current!.has(item.id));
    if (!fresh.length) return;
    for (const item of fresh) known.current.add(item.id);
    setToasts((list) => [...fresh.slice().reverse(), ...list].slice(0, MAX_VISIBLE));
  }, [items, ready]);
  const dismiss = useCallback((id: string) => setToasts((list) => list.filter((toast) => toast.id !== id)), []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-3 right-3 z-[60] flex w-[min(92vw,380px)] flex-col-reverse gap-2.5 lg:bottom-auto lg:top-[4.25rem] lg:flex-col" data-testid="notification-toasts">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => <Toast key={toast.id} toast={toast} onDismiss={dismiss} />)}
      </AnimatePresence>
    </div>);
}

function Toast({ toast, onDismiss }: { toast: NotificationView; onDismiss: (id: string) => void }) {
  const style = KIND_STYLE[toast.kind];
  const [paused, setPaused] = useState(false);
  const left = useRef(LIFETIME_MS); const startedAt = useRef(0);
  useEffect(() => {
    if (paused) return undefined;
    startedAt.current = Date.now();
    const timer = window.setTimeout(() => onDismiss(toast.id), left.current);
    return () => { window.clearTimeout(timer); left.current = Math.max(1000, left.current - (Date.now() - startedAt.current)); };
  }, [paused, onDismiss, toast.id]);
  const open = () => { requestNotificationDetail(toast.id); onDismiss(toast.id); };
  return (
    <motion.div role="status" data-testid="notification-toast" data-kind={toast.kind} layout
      initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
      className={`pointer-events-auto flex items-start gap-3 rounded-xl border border-line px-4 py-3.5 shadow-pop ${style.tint}`}>
      <KindIcon kind={toast.kind} className="h-9 w-9 bg-surface" />
      <button type="button" onClick={open} data-testid="notification-toast-open" className="min-w-0 flex-1 rounded-md text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <span className="block text-xs font-medium text-ink-muted">{style.label}</span>
        <span className="block text-sm font-semibold text-ink">{toast.title}</span>
        <span className="mt-0.5 line-clamp-2 block text-sm text-ink-muted">{toast.message}</span>
      </button>
      <button type="button" onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification" className="-mr-1 rounded-md p-1 text-ink-muted hover:bg-surface/70 hover:text-ink"><XIcon className="h-4 w-4" aria-hidden /></button>
    </motion.div>);
}
