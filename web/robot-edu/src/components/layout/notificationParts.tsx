import { AlertTriangleIcon, CheckCircle2Icon, InfoIcon, XCircleIcon, type LucideIcon } from 'lucide-react';
import type { NotificationKind } from '../../queries/notificationModel';
import { formatRelative } from '../../utils/format';
import { cn } from '../../utils/cn';
import type { NotificationView } from './useNotificationFeed';

/** The four kinds share one pastel system: a soft tint behind a stronger icon. */
export const KIND_STYLE: Record<NotificationKind, { icon: LucideIcon; tint: string; ink: string; label: string }> = {
  success: { icon: CheckCircle2Icon, tint: 'bg-ok-soft', ink: 'text-ok', label: 'Success' },
  error: { icon: XCircleIcon, tint: 'bg-danger-soft', ink: 'text-danger', label: 'Error' },
  warning: { icon: AlertTriangleIcon, tint: 'bg-warn-soft', ink: 'text-warn', label: 'Warning' },
  info: { icon: InfoIcon, tint: 'bg-info-soft', ink: 'text-info', label: 'Info' },
};
export function KindIcon({ kind, className }: { kind: NotificationKind; className?: string }) {
  const style = KIND_STYLE[kind]; const Icon = style.icon;
  return <span aria-hidden className={cn('grid shrink-0 place-items-center rounded-full', style.tint, style.ink, className ?? 'h-10 w-10')}><Icon className="h-[18px] w-[18px]" /></span>;
}
export const whenOf = (event: Pick<NotificationView, 'at' | 'timeLabel'>) => (event.at ? formatRelative(event.at) : event.timeLabel ?? '');

