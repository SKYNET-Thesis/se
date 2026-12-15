import React from 'react';
import { Link } from 'react-router-dom';
import { cn } from '../../utils/cn';
import { ATTENTION_TEXT } from './statusTones';

export interface Stat {
  label: string;
  value: React.ReactNode;
  hint?: string;
  /** Work waiting for the reader: while the value is above zero it is highlighted and links here. */
  attentionTo?: string;
}

/** Unboxed figures in one row, separated by hairlines. */
export function StatStrip({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <dl className={cn('flex items-stretch divide-x divide-line', className)}>
      {stats.map(({ label, value, hint, attentionTo }) => (
        <div key={label} className="flex min-w-0 flex-col justify-between px-4 first:pl-0 last:pr-0 sm:px-8">
          <dt className="text-[13px] text-ink-muted">{label}</dt>
          <dd className="mt-1 text-[28px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-ink">
            {attentionTo && typeof value === 'number' && value > 0
              ? <Link to={attentionTo} aria-label={`${label}: ${value}`} className={cn('rounded-sm underline decoration-1 underline-offset-4 hover:decoration-2', ATTENTION_TEXT)}>{value}</Link>
              : value}
          </dd>
          {hint && <dd className="text-xs text-ink-muted">{hint}</dd>}
        </div>
      ))}
    </dl>
  );
}
