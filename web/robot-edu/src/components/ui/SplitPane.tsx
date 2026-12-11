import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { cn } from '../../utils/cn';

/** True at widths where the panels sit side by side; below it they stack and there is nothing to drag. */
export function useMediaQuery(query: string): boolean {
  const read = () => (typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : true);
  const [matches, setMatches] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

interface Props {
  direction: 'horizontal' | 'vertical';
  /** When false there is no divider and the panels stack. */
  split: boolean;
  /** A hidden panel stays mounted (no lost editor history, no new WebGL context) and the other one takes the space. */
  hideFirst?: boolean;
  hideSecond?: boolean;
  /** The second panel takes only its own size (a closed drawer). */
  autoSecond?: boolean;
  first: ReactNode;
  second: ReactNode;
  label: string;
  initial: number;
  min: number;
  max: number;
  storageKey: string;
}

const STEP = 2;

/** Two panels with a draggable divider. Sizes are the first panel's share in percent, kept between `min` and `max`. Also works from the keyboard. */
export function SplitPane({ direction, split, first, second, label, initial, min, max, storageKey, hideFirst = false, hideSecond = false, autoSecond = false }: Props) {
  const row = direction === 'horizontal';
  const clamp = useCallback((value: number) => Math.min(max, Math.max(min, value)), [min, max]);
  const [size, setSize] = useState(() => {
    try { const saved = Number(localStorage.getItem(storageKey)); if (saved) return clamp(saved); } catch { /* optional */ }
    return initial;
  });
  const [dragging, setDragging] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const set = (value: number) => {
    const next = clamp(value);
    setSize(next);
    try { localStorage.setItem(storageKey, String(Math.round(next))); } catch { /* optional */ }
  };
  const onMove = (event: PointerEvent) => {
    if (!dragging || !box.current) return;
    const rect = box.current.getBoundingClientRect();
    const total = row ? rect.width : rect.height;
    if (total > 0) set(((row ? event.clientX - rect.left : event.clientY - rect.top) / total) * 100);
  };
  const onKey = (event: KeyboardEvent) => {
    const back = row ? 'ArrowLeft' : 'ArrowUp', forward = row ? 'ArrowRight' : 'ArrowDown';
    if (event.key === back) set(size - STEP);
    else if (event.key === forward) set(size + STEP);
    else if (event.key === 'Home') set(min);
    else if (event.key === 'End') set(max);
    else return;
    event.preventDefault();
  };

  // The element tree is the same in every mode, so switching mode, hiding a panel or crossing a breakpoint never remounts a panel.
  const both = !hideFirst && !hideSecond;
  const divider = split && both && !autoSecond;
  const sized = divider ? { flex: `0 0 ${size}%` } : undefined;
  return (
    <div ref={box} className={cn('flex h-full min-h-0 w-full min-w-0', split && row ? 'flex-row' : 'flex-col', !divider && both && 'gap-2', dragging && 'select-none')}>
      <div className={cn('flex min-h-0 min-w-0 flex-col', hideFirst ? 'hidden' : !divider && (split ? 'flex-1' : hideSecond ? 'flex-1' : 'shrink-0'))} style={sized}>{first}</div>
      {divider ? (
        <div role="separator" tabIndex={0} aria-label={label} aria-orientation={row ? 'vertical' : 'horizontal'} aria-valuenow={Math.round(size)} aria-valuemin={min} aria-valuemax={max}
          title="Drag to resize. Double-click to reset."
          onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture?.(event.pointerId); setDragging(true); }}
          onPointerMove={onMove} onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)}
          onDoubleClick={() => set(initial)} onKeyDown={onKey}
          className={cn('group flex shrink-0 touch-none items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', row ? 'w-2.5 cursor-col-resize' : 'h-2.5 cursor-row-resize')}>
          <span aria-hidden className={cn('rounded-full bg-line-strong transition-colors group-hover:bg-accent', dragging && 'bg-accent', row ? 'h-10 w-1' : 'h-1 w-10')} />
        </div>
      ) : null}
      <div className={cn('flex min-h-0 min-w-0 flex-col', hideSecond ? 'hidden' : autoSecond ? 'shrink-0' : 'flex-1')}>{second}</div>
    </div>
  );
}
