import React from 'react';
import { cn } from '../../utils/cn';
import { STATUS_TONE, TONE_DOT, TONE_TEXT, type StatusKey } from './statusTones';

interface StatusBadgeProps {
  status: StatusKey;
  children: React.ReactNode;
  className?: string;
}

/** A dot and the words. The words carry the meaning; coloured words mark statuses that need action. */
export function StatusBadge({ status, children, className }: StatusBadgeProps) {
  const tone = STATUS_TONE[status];
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap text-[13px]', TONE_TEXT[tone], className)}>
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', TONE_DOT[tone])} aria-hidden />
      {children}
    </span>
  );
}
