// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiNotification } from '../../lib/api';
import { resetNotificationUiForTests } from '../../lib/notificationUi';
import type { NotificationItem } from '../../queries/notificationModel';
import { NotificationBell, NotificationDetailView } from './NotificationBell';
import { NotificationToasts } from './NotificationToasts';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** An in-memory stand-in for the server: the only place read state lives, exactly as in production. */
const server = { rows: [] as ApiNotification[], failWith: null as ApiError | null, calls: [] as string[], page: 2 };
const unreadOf = () => server.rows.filter((row) => !row.readAt).length;
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 'u1' } }, sessionRevision: 0 }) }));
vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  notificationApi: {
    list: async (_token: string, params: { cursor?: string | null } = {}) => {
      server.calls.push('list'); if (server.failWith) throw server.failWith;
      const start = params.cursor ? Number(params.cursor) : 0; const page = server.rows.slice(start, start + server.page);
      return { items: page, nextCursor: start + server.page < server.rows.length ? String(start + server.page) : null, unreadCount: unreadOf() };
    },
    markRead: async (id: string) => { server.calls.push(`read:${id}`); const row = server.rows.find((item) => item.id === id)!; row.readAt ??= new Date().toISOString(); return { notification: row, unreadCount: unreadOf() }; },
    markAllRead: async () => { server.calls.push('read-all'); server.rows.forEach((row) => { row.readAt ??= new Date().toISOString(); }); return { updated: 0, unreadCount: 0 }; },
  },
}));

let counter = 0;
const note = (extra: Partial<ApiNotification> = {}): ApiNotification => ({
  id: `n${++counter}`, organizationId: 'o1', eventType: 'assignment.assigned', severity: 'info', title: `Title ${counter}`, message: `Message ${counter}`, resourceType: 'classroom_assignment', resourceId: null,
  actionUrl: '/my-learning/ca1', metadata: { assignment: 'Pick and place', classroom: 'Class A' }, createdAt: new Date(Date.now() - counter * 60_000).toISOString(), readAt: null, ...extra,
});
const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

describe('Notification Center (server-backed)', () => {
  let root: Root; let container: HTMLDivElement; let client: QueryClient;
  const fresh = () => { client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); };
  beforeEach(() => { counter = 0; server.rows = []; server.failWith = null; server.calls = []; server.page = 2; resetNotificationUiForTests(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); fresh(); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); };
  const mount = async (node = <NotificationBell />) => { await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter><Where />{node}</MemoryRouter></QueryClientProvider>); }); await settle(); };
  const q = (sel: string) => container.querySelector<HTMLElement>(sel);
  const qa = (sel: string) => [...container.querySelectorAll<HTMLElement>(sel)];
  const click = async (el: Element | null) => { await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); await settle(); };
  const remount = async (node?: React.ReactElement) => { act(() => root.unmount()); root = createRoot(container); fresh(); await mount(node); };

  it('opens a floating popover under the bell without leaving the page, with filter, tabs, unread count and no settings button', async () => {
    server.rows = [note(), note()];
    await mount();
    expect(q('[data-testid="notification-badge"]')?.textContent).toBe('2');
    await click(q('[data-testid="notification-bell"]'));
    const pop = q('[data-testid="notification-popover"]')!;
    expect(pop.getAttribute('role')).toBe('dialog');
    expect(pop.textContent).toContain('Unread (2)'); expect(pop.textContent).toContain('Mark all as read'); expect(pop.textContent).toContain('All Notifications');
    expect(qa('[data-testid="notification-item"]').length).toBe(2);
    expect(pop.querySelector('a[href="/settings"]')).toBeNull();                       // no preferences page exists: no fake gear
    expect(q('[data-testid="where"]')!.textContent).toBe('/');
  });

  it('shows all four kinds with an icon and a word, not colour alone', async () => {
    server.rows = [note({ severity: 'success' }), note({ severity: 'error' })]; await mount(); await click(q('[data-testid="notification-bell"]'));
    expect(qa('[data-testid="notification-item"]').map((el) => el.dataset.kind)).toEqual(['success', 'error']);
    expect(qa('[data-testid="notification-item"] svg').length).toBe(2);
    await click(qa('[data-testid="notification-item"]')[1]);
    expect(q('[data-testid="notification-detail"]')?.textContent).toContain('Error');
  });

  it('clicking a notification opens its detail first, stores the read state on the server, and navigates only when the action is pressed', async () => {
    server.rows = [note({ title: 'New assignment available' })];
    await mount(); await click(q('[data-testid="notification-bell"]'));
    await click(q('[data-testid="notification-item"]'));
    expect(q('[data-testid="notification-detail"]')?.textContent).toContain('New assignment available');
    expect(q('[data-testid="notification-detail-fields"]')?.textContent).toContain('Pick and place');
    expect(q('[data-testid="where"]')!.textContent).toBe('/');
    expect(server.calls).toContain('read:n1'); expect(server.rows[0]!.readAt).not.toBeNull();
    expect(q('[data-testid="notification-badge"]')).toBeNull();
    await click(q('[data-testid="notification-cta"]'));
    expect(q('[data-testid="where"]')!.textContent).toBe('/my-learning/ca1');
    expect(q('[data-testid="notification-popover"]')).toBeNull();
  });

  it('shows no action button without a destination, and never links outside the app', async () => {
    const item = { id: 'x', kind: 'info', category: 'admin', source: 'Administration', title: 'Heads up', message: 'Plain text', createdAt: new Date().toISOString(), read: true, details: [], cta: null } as NotificationItem;
    await mount(<NotificationDetailView event={item} onBack={() => undefined} onNavigate={() => undefined} />);
    expect(q('[data-testid="notification-detail"]')?.textContent).toContain('Heads up'); expect(q('[data-testid="notification-cta"]')).toBeNull();
    server.rows = [note({ actionUrl: 'https://evil.example/x' }), note({ actionUrl: '//evil.example' })];
    await remount(); await click(q('[data-testid="notification-bell"]')); await click(qa('[data-testid="notification-item"]')[0]!);
    expect(q('[data-testid="notification-cta"]')).toBeNull();
  });

  it('Mark all as read clears the badge and the unread tab on the server, so it survives a reload', async () => {
    server.rows = [note(), note()];
    await mount(); await click(q('[data-testid="notification-bell"]'));
    await click(q('[data-testid="notification-read-all"]'));
    expect(server.calls).toContain('read-all'); expect(q('[data-testid="notification-badge"]')).toBeNull();
    await click(q('[data-testid="notification-tab-unread"]'));
    expect(q('[data-testid="notification-empty"]')?.textContent).toContain('You have read everything');
    await remount();
    expect(q('[data-testid="notification-badge"]')).toBeNull();
  });

  it('filters by category and pages older notifications on request', async () => {
    server.rows = [note({ eventType: 'grade.published' }), note({ eventType: 'simulation.failed', severity: 'error' }), note({ eventType: 'device.registered' })];
    await mount(); await click(q('[data-testid="notification-bell"]'));
    expect(qa('[data-testid="notification-item"]').length).toBe(2);                      // first page of two
    await click(q('[data-testid="notification-load-more"]'));
    expect(qa('[data-testid="notification-item"]').length).toBe(3); expect(q('[data-testid="notification-load-more"]')).toBeNull();
    const select = q('[data-testid="notification-filter"]') as HTMLSelectElement;
    await act(async () => { select.value = 'simulations'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(qa('[data-testid="notification-item"]').map((el) => el.dataset.kind)).toEqual(['error']);
  });

  it('has an empty state, an error state, no bell when the server has no store, and Escape closes the popover', async () => {
    await mount(); await click(q('[data-testid="notification-bell"]'));
    expect(q('[data-testid="notification-empty"]')?.textContent).toContain('will appear here');
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(q('[data-testid="notification-popover"]')).toBeNull();
    server.failWith = new ApiError(403, 'no'); await remount(); await click(q('[data-testid="notification-bell"]'));
    expect(q('[role="alert"]')?.textContent).toContain('could not be loaded');
    server.failWith = new ApiError(503, 'off', 'NOTIFICATIONS_NOT_AVAILABLE'); await remount();
    expect(q('[data-testid="notification-bell"]')).toBeNull();
  });

  it('a toast tells about a new notification once by its server id; closing it keeps it unread; a reload does not replay it; clicking opens its detail', async () => {
    server.rows = [note()];
    await mount(<><NotificationBell /><NotificationToasts /></>);                      // first load: existing history, no toast storm
    expect(qa('[data-testid="notification-toast"]').length).toBe(0);
    server.rows = [note({ title: 'Grade published', severity: 'success' }), ...server.rows];
    await act(async () => { await client.invalidateQueries(); }); await settle();
    await act(async () => { await client.invalidateQueries(); }); await settle();       // polling again must not repeat it
    let toasts = qa('[data-testid="notification-toast"]');
    expect(toasts.length).toBe(1); expect(toasts[0]!.textContent).toContain('Grade published'); expect(toasts[0]!.dataset.kind).toBe('success');
    await click(toasts[0]!.querySelector('[aria-label="Dismiss notification"]'));
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(qa('[data-testid="notification-toast"]').length).toBe(0);
    expect(q('[data-testid="notification-badge"]')?.textContent).toBe('2');             // dismissing does not delete or read it
    server.rows = [note({ title: 'Another one' }), ...server.rows];
    await act(async () => { await client.invalidateQueries(); }); await settle();
    toasts = qa('[data-testid="notification-toast"]'); expect(toasts.length).toBe(1);
    await click(toasts[0]!.querySelector('[data-testid="notification-toast-open"]'));    // opens the centre on that notification
    expect(q('[data-testid="notification-detail"]')?.textContent).toContain('Another one');
    expect(server.rows[0]!.readAt).not.toBeNull();
    await remount(<><NotificationBell /><NotificationToasts /></>);
    expect(qa('[data-testid="notification-toast"]').length).toBe(0);
  });

  it('never shows more than three toasts at once', async () => {
    server.page = 30; server.rows = [note()];
    await mount(<><NotificationBell /><NotificationToasts /></>);
    server.rows = [note(), note(), note(), note(), ...server.rows];
    await act(async () => { await client.invalidateQueries(); }); await settle();
    expect(qa('[data-testid="notification-toast"]').length).toBe(3);
  });
});
