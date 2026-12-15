import React from 'react';
import { type LucideIcon, AlertCircleIcon, AlertTriangleIcon, CheckCircle2Icon, InfoIcon } from 'lucide-react';
import { cn } from '../../utils/cn';

export type AlertTone = 'info' | 'ok' | 'warn' | 'danger';

const STYLE: Record<AlertTone, { box: string; icon: LucideIcon }> = {
  info: { box: 'border-info/25 bg-info-soft text-info', icon: InfoIcon },
  ok: { box: 'border-ok/25 bg-ok-soft text-ok', icon: CheckCircle2Icon },
  warn: { box: 'border-warn/25 bg-warn-soft text-warn', icon: AlertTriangleIcon },
  danger: { box: 'border-danger/25 bg-danger-soft text-danger', icon: AlertCircleIcon },
};

interface AlertProps {
  tone?: AlertTone;
  title?: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  /** -1 lets a page move focus to the message. */
  tabIndex?: number;
}

/** Inline message. Errors and warnings are announced (role=alert); info/success are polite status. */
export const Alert = React.forwardRef<HTMLDivElement, AlertProps>(function Alert({ tone = 'info', title, children, action, className, tabIndex }, ref) {
  const { box, icon: Icon } = STYLE[tone];
  return (
    <div ref={ref} tabIndex={tabIndex} role={tone === 'danger' || tone === 'warn' ? 'alert' : 'status'} className={cn('flex items-start gap-3 rounded-lg border px-4 py-3 text-sm', box, className)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cn('text-ink', title && 'mt-0.5')}>{children}</div>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
});
