// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from './AppShell';
import { IdeNavButton } from './ideChrome';

vi.mock('./SidebarNav', () => ({ SidebarNav: () => <nav aria-label="Global navigation">My Learning</nav> }));
vi.mock('./VistaMark', () => ({ VistaMark: () => <span>VISTA</span> }));
vi.mock('./NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('./NotificationToasts', () => ({ NotificationToasts: () => null }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ client: { auth: { signOut: vi.fn() } }, session: { user: { email: 'student@example.com', user_metadata: {} } } }) }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ role: 'student' }) }));

describe('IDE focus mode', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const open = async (path: string) => act(async () => {
    root.render(<MemoryRouter initialEntries={[path]}><Routes><Route element={<AppShell />}><Route path="*" element={<IdeNavButton />} /></Route></Routes></MemoryRouter>);
  });

  it.each(['/python-lab', '/blockly-lab'])('%s hides the LMS sidebar and header and keeps the navigation one click away', async (path) => {
    await open(path);
    expect(container.querySelector('aside')?.className).toContain('hidden');
    expect(container.querySelector('aside')?.className).not.toContain('lg:flex');
    expect(container.querySelector('header')).toBeNull();
    await act(async () => { (container.querySelector('[aria-label="Open navigation"]') as HTMLButtonElement).click(); });
    const drawer = container.querySelector('[role="dialog"][aria-label="Navigation"]')!;
    expect(drawer.textContent).toContain('My Learning');
    expect(drawer.parentElement!.className).not.toContain('lg:hidden');
  });

  it('every other page keeps the sidebar and has no workspace menu button', async () => {
    await open('/my-learning');
    expect(container.querySelector('aside')?.className).toContain('lg:flex');
    expect(container.querySelectorAll('header').length).toBe(2);
  });

  it('the drawer is the only navigation on screen: workspace inert behind it, one nav, closes on Escape, overlay and X', async () => {
    await open('/blockly-lab');
    const settled = async () => { await new Promise((r) => setTimeout(r, 30)); }; // the exit animation is not driven in jsdom: the state (workspace no longer inert) is the closed signal
    const workspace = () => container.querySelector('main')!.parentElement!;
    const openDrawer = () => act(async () => { (container.querySelector('[aria-label="Open navigation"]') as HTMLButtonElement).click(); });
    await openDrawer();
    expect(workspace().hasAttribute('inert')).toBe(true);
    const shown = [...container.querySelectorAll('nav')].filter((nav) => !nav.closest('.hidden')); // the desktop sidebar is display:none in focus mode
    expect(shown.length).toBe(1); expect(shown[0].closest('[role="dialog"]')).not.toBeNull();
    expect(container.querySelectorAll('[role="dialog"][aria-label="Navigation"]').length).toBe(1);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await settled(); });
    expect(workspace().hasAttribute('inert')).toBe(false);
    await openDrawer();
    await act(async () => { (container.querySelector('[aria-label="Close navigation"]') as HTMLButtonElement).click(); await settled(); });
    expect(workspace().hasAttribute('inert')).toBe(false);
    await openDrawer();
    expect(workspace().hasAttribute('inert')).toBe(true);
    await act(async () => { (container.querySelector('[role="dialog"][aria-label="Navigation"]')!.previousElementSibling as HTMLElement).click(); await settled(); });
    expect(workspace().hasAttribute('inert')).toBe(false);
  });
});
