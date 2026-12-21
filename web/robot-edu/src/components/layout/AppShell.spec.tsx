// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from './AppShell';

vi.mock('./SidebarNav', () => ({
  SidebarNav: () => <nav aria-label="Global navigation">Dashboard Courses My Learning</nav>,
}));
vi.mock('./VistaMark', () => ({
  VistaMark: () => <span>VISTA</span>,
}));
vi.mock('../../contexts/SupabaseSessionContext', () => ({
  useSupabaseSession: () => ({
    client: { auth: { signOut: vi.fn() } },
    session: { access_token: 't', user: { id: 'u1', email: 'student@example.com', user_metadata: { full_name: 'Student' } } },
  }),
}));
vi.mock('../../lib/api', async (original) => ({ ...(await original<typeof import('../../lib/api')>()), notificationApi: { list: async () => ({ items: [], nextCursor: null, unreadCount: 0 }) } }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ role: 'student' }) }));

describe('AppShell focused learning navigation', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function renderAt(path: string) {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<AppShell />}>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<p>Activity content</p>} />
              <Route path="courses/:courseId" element={<p>Course path</p>} />
            </Route>
          </Routes>
        </MemoryRouter>
        </QueryClientProvider>,
      );
      await Promise.resolve();
    });
  }

  it('hides the persistent global sidebar on focused activity routes and opens it as a temporary drawer', async () => {
    await renderAt('/courses/course-1/lessons/lesson-2/activities/reading-1');

    const persistentSidebar = container.querySelector('aside');
    expect(persistentSidebar?.className).not.toContain('w-[264px]');
    expect(persistentSidebar?.className).not.toContain('lg:flex');
    expect(container.querySelector('button[aria-label="Open navigation"]')?.getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).toContain('Activity content');

    await act(async () => { (container.querySelector('button[aria-label="Open navigation"]') as HTMLButtonElement).click(); });
    expect(container.querySelector('[role="dialog"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Open navigation"]')?.getAttribute('aria-expanded')).toBe('true');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    });
    expect(container.querySelector('button[aria-label="Open navigation"]')?.getAttribute('aria-expanded')).toBe('false');

    await act(async () => { (container.querySelector('button[aria-label="Open navigation"]') as HTMLButtonElement).click(); });
    await act(async () => { (container.querySelector('div.fixed > div[aria-hidden="true"]') as HTMLDivElement).click(); });
    expect(container.querySelector('button[aria-label="Open navigation"]')?.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps Tab inside the open navigation drawer (focus wraps from last to first and back)', async () => {
    await renderAt('/courses/course-1/lessons/lesson-2/activities/reading-1');
    await act(async () => { (container.querySelector('button[aria-label="Open navigation"]') as HTMLButtonElement).click(); });
    // jsdom does no layout, so every element reports offsetParent null; the trap only considers rendered controls.
    const visible = vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body);
    const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
    const items = [...dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')];
    expect(items.length).toBeGreaterThan(2);
    const first = items[0]; const last = items[items.length - 1];
    last.focus();
    const forward = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    await act(async () => { window.dispatchEvent(forward); });
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const backward = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true });
    await act(async () => { window.dispatchEvent(backward); });
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    const middle = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    items[1].focus();
    await act(async () => { window.dispatchEvent(middle); });
    expect(middle.defaultPrevented).toBe(false);                       // inside the drawer the browser moves focus as usual
    visible.mockRestore();
  });

  it('places the notification bell before Settings and the account avatar in the global header', async () => {
    await renderAt('/courses/course-1');
    const header = container.querySelector('header') as HTMLElement;
    const controls = [...header.querySelectorAll('[data-testid="notification-bell"], a[aria-label="Web settings"], button[aria-label="Account menu"]')].map((el) => el.getAttribute('data-testid') ?? el.getAttribute('aria-label'));
    expect(controls).toEqual(['notification-bell', 'Web settings', 'Account menu']);
    expect(header.querySelector('[data-testid="notification-bell"]')?.getAttribute('aria-label')).toMatch(/^Notifications/);
    expect(container.querySelectorAll('[data-testid="notification-bell"]').length).toBe(2); // desktop header + compact top bar, one visible per breakpoint
  });

  it('keeps the persistent global sidebar on a normal course route', async () => {
    await renderAt('/courses/course-1');

    expect(container.querySelector('aside')?.className).toContain('w-[264px]');
    expect(container.textContent).toContain('Course path');
  });

  it('draws the line under both top bars only while the page is scrolled', async () => {
    await renderAt('/courses/course-1');
    const bars = () => [...container.querySelectorAll('header')];
    const main = container.querySelector('main') as HTMLElement;
    const scrollTo = async (node: HTMLElement, top: number) => { node.scrollTop = top; await act(async () => { node.dispatchEvent(new Event('scroll')); }); };
    const lined = () => bars().map((bar) => bar.className.split(' ').includes('border-line'));

    expect(bars()).toHaveLength(2);
    expect(bars().every((bar) => bar.className.includes('bg-canvas'))).toBe(true);
    expect(lined()).toEqual([false, false]);
    await scrollTo(main, 40);
    expect(lined()).toEqual([true, true]);
    await scrollTo(main, 0);
    expect(lined()).toEqual([false, false]);

    const panel = document.createElement('div'); const inner = document.createElement('div'); panel.appendChild(inner); main.appendChild(panel);
    await scrollTo(inner, 40);
    expect(lined()).toEqual([false, false]);                         // a panel deeper inside the page is not the page
    await scrollTo(panel, 40);
    expect(lined()).toEqual([true, true]);                           // a page that brings its own scroller is
    panel.remove();
  });

  it('A07: the account menu closes with Escape (focus back on the avatar), with an outside click and when focus leaves it', async () => {
    await renderAt('/courses/course-1');
    const avatar = () => container.querySelector('button[aria-label="Account menu"]') as HTMLButtonElement;
    const menuOpen = () => container.textContent?.includes('Settings');
    expect(avatar().getAttribute('aria-haspopup')).toBe('true');
    expect(menuOpen()).toBe(false);

    await act(async () => { avatar().click(); });
    expect(avatar().getAttribute('aria-expanded')).toBe('true'); expect(menuOpen()).toBe(true);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(menuOpen()).toBe(false); expect(document.activeElement).toBe(avatar());

    await act(async () => { avatar().click(); });
    expect(menuOpen()).toBe(true);
    await act(async () => { document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(menuOpen()).toBe(false);

    await act(async () => { avatar().click(); });
    await act(async () => { (container.querySelector('div.absolute a[href="/settings"]') as HTMLAnchorElement).focus(); });
    expect(menuOpen()).toBe(true);                                   // moving inside the menu keeps it open
    const outside = document.createElement('button'); document.body.appendChild(outside);
    await act(async () => { outside.focus(); });
    expect(menuOpen()).toBe(false); outside.remove();
  });
});
