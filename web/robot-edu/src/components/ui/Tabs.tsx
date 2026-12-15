import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../../utils/cn';

export interface TabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
  tone?: 'danger' | 'warn';
}

interface TabsProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  className?: string;
  size?: 'sm' | 'md';
  /** Counts as muted text beside the label instead of a filled pill. */
  plainCounts?: boolean;
}

export function Tabs<T extends string>({ items, value, onChange, label, className, size = 'md', plainCounts = false }: TabsProps<T>) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  // aria-controls must reference an element that exists; pages that swap content without a labelled panel get no dangling reference.
  const [panels, setPanels] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const next = Object.fromEntries(items.map((item) => [item.id, Boolean(document.getElementById(`panel-${item.id}`))]));
    if (items.some((item) => next[item.id] !== panels[item.id])) setPanels(next);
  });
  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (index + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
    refs.current[next]?.focus();
    onChange(items[next].id);
  };
  return (
    <div role="tablist" aria-label={label} className={cn('flex items-end gap-1 overflow-x-auto shadow-[inset_0_-1px_0_rgb(var(--line))]', className)}>
      {items.map((item, i) => {
        const selected = item.id === value;
        return (
          <button
            key={item.id}
            ref={(el) => refs.current[i] = el}
            role="tab"
            type="button"
            id={`tab-${item.id}`}
            aria-selected={selected}
            aria-controls={panels[item.id] ? `panel-${item.id}` : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 font-medium transition-colors duration-150',
              size === 'sm' ? 'px-2 pb-2 pt-2.5 text-[13px]' : 'px-2 pb-2.5 pt-2 text-[13px] sm:px-3 sm:text-sm',
              selected ? 'border-accent text-ink' : 'border-transparent text-ink-muted hover:text-ink'
            )}>
            
            {item.label}
            {item.count !== undefined && item.count > 0 &&
            <span
              className={plainCounts ? 'tabular font-normal text-ink-muted' : cn(
                'tabular rounded px-1.5 text-2xs font-semibold',
                item.tone === 'danger' ? 'bg-danger-soft text-danger' : item.tone === 'warn' ? 'bg-warn-soft text-warn' : 'bg-sunken text-ink-muted'
              )}>
              
                {item.count}
              </span>
            }
          </button>);

      })}
    </div>);

}