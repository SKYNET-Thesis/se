// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StatStrip, type Stat } from './StatStrip';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const had = 'IS_REACT_ACT_ENVIRONMENT' in g; const prior = g.IS_REACT_ACT_ENVIRONMENT;
g.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => { if (had) g.IS_REACT_ACT_ENVIRONMENT = prior; else delete g.IS_REACT_ACT_ENVIRONMENT; });

let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });
const show = async (stats: Stat[]) => { await act(async () => { root.render(<MemoryRouter><StatStrip stats={stats} /></MemoryRouter>); }); };

describe('StatStrip', () => {
  it('lists each label with its figure and hint, without boxes', async () => {
    await show([{ label: 'Students', value: 20 }, { label: 'Awaiting your review', value: '—', hint: 'Counting submissions…', attentionTo: '/q' }]);
    expect(container.textContent).toBe('Students20Awaiting your review—Counting submissions…');
    expect(container.querySelector('dl')?.className).toContain('divide-x');
    expect(container.querySelector('a')).toBeNull();
    expect(container.innerHTML).not.toMatch(/shadow|bg-|border-t/);
  });

  it('highlights and links a waiting figure only while it is above zero', async () => {
    await show([{ label: 'To grade', value: 3, attentionTo: '/teacher/submissions?stage=awaiting' }, { label: 'Released', value: 5 }]);
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/teacher/submissions?stage=awaiting');
    expect(links[0].getAttribute('aria-label')).toBe('To grade: 3');
    expect(links[0].className).toContain('text-highlight-ink');
    await show([{ label: 'To grade', value: 0, attentionTo: '/teacher/submissions' }]);
    expect(container.querySelector('a')).toBeNull();
    expect(container.innerHTML).not.toContain('text-highlight-ink');
  });
});
