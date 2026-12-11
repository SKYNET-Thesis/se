import { Loader2Icon } from 'lucide-react';
import { cn } from '../../utils/cn';

interface LoadingStateProps {
  label?: string;
  className?: string;
  compact?: boolean;
}

/** Spinner + text, announced politely. Use where a list or panel is waiting for data. */
export function LoadingState({ label = 'Loading…', className, compact }: LoadingStateProps) {
  return (
    <div role="status" aria-live="polite" className={cn('flex items-center justify-center gap-2 text-sm text-ink-muted', compact ? 'px-4 py-6' : 'px-6 py-14', className)}>
      <Loader2Icon className="h-4 w-4 animate-spin" aria-hidden />
      <span>{label}</span>
    </div>
  );
}
