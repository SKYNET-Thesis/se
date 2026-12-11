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
});
