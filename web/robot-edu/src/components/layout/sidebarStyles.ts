import { cn } from '../../utils/cn';

/** The ink navigation surface, shared by the sidebar and both drawers. `on-dark` turns the focus ring ocean. */
export const navSurface = 'on-dark bg-ink text-on-ink [color-scheme:dark]';

/** A square icon control on that surface. */
export const navIconButton = 'rounded-md p-2 text-on-ink/75 transition-colors duration-150 hover:bg-on-ink/[0.04] hover:text-on-ink';

/**
 * One navigation row. The current page is told apart by an ocean bar, bold white words and a faint white fill, never by
 * colour alone. The focus ring sits inside the row so the scrolling container cannot clip it.
 */
export const navRow = (active: boolean) => cn(
  'relative flex min-h-11 w-full items-center gap-2.5 rounded-md py-1.5 text-left text-sm leading-snug transition-colors duration-150 focus-visible:-outline-offset-2 lg:min-h-9',
  active
    ? 'bg-on-ink/[0.07] font-semibold text-on-ink before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-ocean'
    : 'font-medium text-on-ink/75 hover:bg-on-ink/[0.04] hover:text-on-ink'
);
