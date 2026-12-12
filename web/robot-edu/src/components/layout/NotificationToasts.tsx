import { AnimatePresence, motion } from 'framer-motion';
import { XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { KIND_STYLE, KindIcon } from './notificationParts';
import { useNotificationFeed, type NotificationView } from './useNotificationFeed';

const LIFETIME_MS = 7000;

/**
 * A toast for an event the person has not been told about yet, top right. Closing it (or letting it fade) only hides the toast:
 * the event stays in the Notification Center, unread. A person is told about an event once, even across reloads.
 */
export function NotificationToasts() {
  const { fresh, acknowledge } = useNotificationFeed();
  const [toasts, setToasts] = useState<NotificationView[]>([]);
  const timers = useRef(new Map<string, number>());
  const dismiss = (id: string) => { window.clearTimeout(timers.current.get(id)); timers.current.delete(id); setToasts((list) => list.filter((toast) => toast.id !== id)); };
  useEffect(() => {
    if (!fresh.length) return;
    const batch = fresh.slice(0, 3);
    acknowledge(fresh.map((event) => event.id)); // told once, even if more arrive than fit on screen
    setToasts((list) => [...batch.filter((event) => !list.some((toast) => toast.id === event.id)), ...list].slice(0, 3));
    for (const event of batch) timers.current.set(event.id, window.setTimeout(() => dismiss(event.id), LIFETIME_MS));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fresh]);
  useEffect(() => () => { timers.current.forEach((timer) => window.clearTimeout(timer)); }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-3 top-[4.25rem] z-[60] flex w-[min(92vw,380px)] flex-col gap-2.5" data-testid="notification-toasts">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => {
          const style = KIND_STYLE[toast.kind];
          return (
            <motion.div key={toast.id} role="status" data-testid="notification-toast" data-kind={toast.kind} layout
              initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }} transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border border-line px-4 py-3.5 shadow-pop ${style.tint}`}>
              <KindIcon kind={toast.kind} className="h-9 w-9 bg-surface" />
              <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-ink">{toast.title}</p><p className="mt-0.5 line-clamp-2 text-sm text-ink-muted">{toast.summary}</p></div>
              <button type="button" onClick={() => dismiss(toast.id)} aria-label="Dismiss notification" className="-mr-1 rounded-md p-1 text-ink-muted hover:bg-surface/70 hover:text-ink"><XIcon className="h-4 w-4" aria-hidden /></button>
            </motion.div>);
        })}
      </AnimatePresence>
    </div>);
}
