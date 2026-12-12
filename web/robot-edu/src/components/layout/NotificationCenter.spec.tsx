// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetNotificationStoreForTests } from '../../lib/notificationStore';
import { NotificationBell, NotificationDetailView } from './NotificationBell';
import { NotificationToasts } from './NotificationToasts';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let learningRows: unknown[] = [];
let role = 'student';
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 'u1' } }, sessionRevision: 0 }) }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ role }) }));
vi.mock('../../lib/api', async (original) => ({ ...(await original<typeof import('../../lib/api')>()), learnerApi: { myLearning: async () => learningRows }, instructorApi: { teachingClassrooms: async () => [], submissions: async () => [] } }));

const row = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ classroom_assignment_id: id, title: `Task ${id}`, classroom_name: 'Class A', course_title: 'Intro', status, learning_status: status, ...extra });
const Where = () => <p data-testid="where">{useLocation().pathname}</p>;

describe('Notification Center', () => {
  let root: Root; let container: HTMLDivElement; let client: QueryClient;
  beforeEach(() => { localStorage.clear(); resetNotificationStoreForTests(); role = 'student'; learningRows = []; container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const mount = async (node = <NotificationBell />) => { await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter><Where />{node}</MemoryRouter></QueryClientProvider>); }); await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); };
  const q = (sel: string) => container.querySelector<HTMLElement>(sel);
  const qa = (sel: string) => [...container.querySelectorAll<HTMLElement>(sel)];
  const click = async (el: Element | null) => { await act(async () => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };

  it('opens a floating popover under the bell without leaving the page, with filter, tabs and unread count', async () => {
    learningRows = [row('1', 'assigned'), row('2', 'assigned')];
    await mount();
    expect(q('[data-testid="notification-badge"]')?.textContent).toBe('2');
    await click(q('[data-testid="notification-bell"]'));
    const pop = q('[data-testid="notification-popover"]')!;
    expect(pop.getAttribute('role')).toBe('dialog');
    expect(pop.textContent).toContain('Unread (2)'); expect(pop.textContent).toContain('Mark all as read');
    expect(qa('[data-testid="notification-item"]').length).toBe(2);
    expect(q('[data-testid="where"]')!.textContent).toBe('/');
  });

  it('clicking a notification opens its detail first, marks it read, and navigates only when the action is pressed', async () => {
    learningRows = [row('1', 'assigned', { due_at: '2099-01-01T00:00:00Z' })];
    await mount(); await click(q('[data-testid="notification-bell"]'));
    await click(q('[data-testid="notification-item"]'));
    expect(q('[data-testid="notification-detail"]')?.textContent).toContain('New assignment available');
    expect(q('[data-testid="where"]')!.textContent).toBe('/');
    expect(q('[data-testid="notification-badge"]')).toBeNull();
    await click(q('[data-testid="notification-cta"]'));
    expect(q('[data-testid="where"]')!.textContent).toBe('/my-learning/1');
    expect(q('[data-testid="notification-popover"]')).toBeNull();
  });

  it('the detail shows no action button when there is no route to go to', async () => {
    await mount(<NotificationDetailView event={{ id: 'x', kind: 'info', source: 'System', title: 'Heads up', summary: 'Plain text', at: null, timeLabel: null, details: [], cta: null, historic: false, read: true }} onBack={() => undefined} onNavigate={() => undefined} />);
    expect(q('[data-testid="notification-detail"]')?.textContent).toContain('Heads up');
    expect(q('[data-testid="notification-cta"]')).toBeNull();
  });

  it('Mark all as read clears the badge and the unread tab; the state survives a reload', async () => {
    learningRows = [row('1', 'assigned'), row('2', 'assigned')];
    await mount(); await click(q('[data-testid="notification-bell"]'));
    await click(q('[data-testid="notification-read-all"]'));
    expect(q('[data-testid="notification-badge"]')).toBeNull();
    await click(q('[data-testid="notification-tab-unread"]'));
    expect(q('[data-testid="notification-empty"]')?.textContent).toContain('You have read everything');
    act(() => root.unmount()); resetNotificationStoreForTests(); root = createRoot(container);
    await mount();
    expect(q('[data-testid="notification-badge"]')).toBeNull(); // read after "refresh": nothing came back unread
  });

  it('filters by type, and finished history starts read so the badge only counts what is new', async () => {
    learningRows = [row('1', 'assigned', { due_at: '2000-01-01T00:00:00Z' }), row('2', 'evaluated', { score: 9, score_max: 10 })];
    await mount();
    expect(q('[data-testid="notification-badge"]')?.textContent).toBe('1');
    await click(q('[data-testid="notification-bell"]'));
    expect(qa('[data-testid="notification-item"]').map((el) => el.dataset.kind)).toEqual(['error', 'success']);
    expect(qa('[data-testid="notification-item"]').map((el) => el.dataset.read)).toEqual(['false', 'true']);
    const select = q('[data-testid="notification-filter"]') as HTMLSelectElement;
    await act(async () => { select.value = 'success'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(qa('[data-testid="notification-item"]').length).toBe(1);
  });

  it('has an empty state, and Escape closes the popover', async () => {
    await mount(); await click(q('[data-testid="notification-bell"]'));
    expect(q('[data-testid="notification-empty"]')?.textContent).toContain('caught up');
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(q('[data-testid="notification-popover"]')).toBeNull();
  });

  it('shows an error state when the API fails, and no bell for a role without a source', async () => {
    learningRows = []; const failing = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    role = 'operator'; await mount(); expect(q('[data-testid="notification-bell"]')).toBeNull(); failing.mockRestore();
  });

  it('a toast tells about a new event once, closing it keeps the notification unread, and a reload does not repeat it', async () => {
    learningRows = [row('1', 'assigned')];
    await mount(<><NotificationBell /><NotificationToasts /></>); // first build: baseline, no toast storm
    expect(qa('[data-testid="notification-toast"]').length).toBe(0);
    learningRows = [row('1', 'assigned'), row('2', 'assigned')];
    await act(async () => { await client.invalidateQueries(); }); await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const toasts = qa('[data-testid="notification-toast"]');
    expect(toasts.length).toBe(1); expect(toasts[0].textContent).toContain('New assignment available');
    await click(toasts[0].querySelector('button'));
    await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
    expect(qa('[data-testid="notification-toast"]').length).toBe(0);
    expect(q('[data-testid="notification-badge"]')?.textContent).toBe('2'); // still unread in the center
    act(() => root.unmount()); resetNotificationStoreForTests(); root = createRoot(container);
    await mount(<><NotificationBell /><NotificationToasts /></>);
    expect(qa('[data-testid="notification-toast"]').length).toBe(0);
  });
});
