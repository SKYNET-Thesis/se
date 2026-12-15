import { describe, expect, it } from 'vitest';
import { navRow, navSurface } from './sidebarStyles';

describe('navigation surface', () => {
  it('is ink with the focus ring made for dark surfaces', () => {
    expect(navSurface).toContain('bg-ink');
    expect(navSurface).toContain('on-dark');
  });

  it('marks the current row by bar, weight and fill, without using ocean as a fill', () => {
    const active = navRow(true);
    for (const part of ['before:bg-ocean', 'before:w-[3px]', 'font-semibold', 'text-on-ink', 'bg-on-ink/[0.07]']) expect(active).toContain(part);
    expect(active.split(' ')).not.toContain('bg-ocean');
  });

  it('keeps other rows dimmed with a fainter hover, and every row 44px tall on touch screens', () => {
    const idle = navRow(false);
    expect(idle).toContain('text-on-ink/75');
    expect(idle).toContain('hover:bg-on-ink/[0.04]');
    expect(idle).not.toContain('before:');
    expect(idle).toContain('min-h-11');
  });
});
