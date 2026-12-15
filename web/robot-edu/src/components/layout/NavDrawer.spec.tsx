// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavDrawer } from './NavDrawer';

vi.mock('./SidebarNav', () => ({ SidebarNav: () => <nav aria-label="Main"><a href="/admin/courses">Course catalogue</a></nav> }));

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const had = 'IS_REACT_ACT_ENVIRONMENT' in g; const prior = g.IS_REACT_ACT_ENVIRONMENT;
g.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => { if (had) g.IS_REACT_ACT_ENVIRONMENT = prior; else delete g.IS_REACT_ACT_ENVIRONMENT; });

let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

describe('NavDrawer', () => {
  it('is the ink navigation surface, takes focus, keeps Tab inside and closes on Escape', async () => {
    const onClose = vi.fn();
    await act(async () => { root.render(<MemoryRouter><NavDrawer open onClose={onClose} /></MemoryRouter>); });
    const drawer = container.querySelector('[role="dialog"][aria-label="Admin navigation"]');
    expect(drawer?.className).toContain('bg-ink');
    expect(drawer?.className).toContain('on-dark');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close navigation');

    const tab = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    act(() => { window.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(true);
    expect(drawer?.contains(document.activeElement)).toBe(true);

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
