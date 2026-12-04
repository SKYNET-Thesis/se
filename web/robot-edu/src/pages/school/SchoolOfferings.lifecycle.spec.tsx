// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolOfferings } from './SchoolOfferings';

const mocks = vi.hoisted(() => ({ offerings: vi.fn(), activate: vi.fn(), deactivate: vi.fn(), publishedCourses: vi.fn(), toastSuccess: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: vi.fn() } }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  educationAdminApi: { offerings: mocks.offerings, activateCourseOffering: mocks.activate, deactivateCourseOffering: mocks.deactivate, publishedCourses: mocks.publishedCourses },
}));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ roleCode: 'school_admin', status: 'active', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = { code: 'C', academicTerm: null, academicYear: null, startAt: null, enrollmentOpenAt: null, enrollmentCloseAt: null, maxStudents: null, enrolledStudents: 0, classrooms: 0 };
const offerings = [
  { ...base, id: 'current', title: 'Current offering', courseTitle: 'Robotics 101', status: 'active', effectiveStatus: 'active', courseReady: true, endAt: '2099-06-30T00:00:00.000Z' },
  { ...base, id: 'ended', title: 'Ended offering', status: 'active', effectiveStatus: 'ended', courseReady: true, endAt: '2020-06-30T00:00:00.000Z' },
  { ...base, id: 'ended-draft', title: 'Ended draft', status: 'draft', effectiveStatus: 'ended', courseReady: true, endAt: '2020-06-30T00:00:00.000Z' },
  { ...base, id: 'empty-draft', title: 'Empty course draft', status: 'draft', effectiveStatus: 'draft', courseReady: false, endAt: null },
  { ...base, id: 'ready-draft', title: 'Ready draft', status: 'draft', effectiveStatus: 'draft', courseReady: true, endAt: null },
  { ...base, id: 'unready-active', title: 'SO-FALL2026', courseTitle: 'aa', status: 'active', effectiveStatus: 'active', courseReady: false, endAt: null },
  { ...base, id: 'older-api', title: 'Older API offering', status: 'active', endAt: null },
];
let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const row = (title: string) => {
  const heading = Array.from(container.querySelectorAll('h3')).find((h) => h.textContent === title);
  const found = heading?.closest<HTMLElement>('.justify-between');
  if (!found) throw new Error(`Row ${title} not found`);
  return found;
};
const activateButton = (title: string) => Array.from(row(title).querySelectorAll('button')).find((b) => b.textContent?.includes('Activate')) ?? null;

const rowButton = (title: string, label: string) => Array.from(row(title).querySelectorAll('button')).find((b) => b.textContent?.trim() === label) ?? null;
const dialog = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).at(-1) ?? null;
const dialogButton = (label: string) => Array.from(dialog()?.querySelectorAll('button') ?? []).find((b) => b.textContent?.trim() === label) ?? null;
const press = async (button: HTMLButtonElement | null) => { await act(async () => { button?.click(); }); await flush(); };

describe('SchoolOfferings lifecycle display (F01/F04)', () => {
  beforeEach(async () => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.offerings.mockResolvedValue(offerings);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter><SchoolOfferings /></MemoryRouter></QueryClientProvider>); });
    await flush();
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); document.body.innerHTML = ''; });

  it('shows the course title of an offering next to its code', () => {
    expect(row('Current offering').textContent).toContain('Course Robotics 101');
    expect(row('Ended offering').textContent).not.toContain('Course ');   // older rows without a course title render as before
  });

  it('keeps ended offerings listed with an Ended status and says existing records are kept', () => {
    expect(container.textContent).toContain('7 offerings');
    expect(row('Ended offering').querySelector('[data-testid="offering-status"]')?.textContent).toBe('Ended');
    expect(row('Ended offering').textContent).toContain('no new classrooms');
    expect(row('Current offering').querySelector('[data-testid="offering-status"]')?.textContent).toBe('Active');
    expect(row('Current offering').textContent).toContain('Ready for classroom assignment');
  });

  it('disables Activate with the reason for an ended draft and a draft whose course content is not ready', () => {
    for (const [title, reason] of [['Ended draft', /end date has passed/], ['Empty course draft', /content isn't ready/]] as const) {
      const button = activateButton(title);
      expect(button?.disabled).toBe(true);
      const describedBy = button?.getAttribute('aria-describedby');
      expect(describedBy && container.querySelector(`#${describedBy}`)?.textContent).toMatch(reason);
      expect(Array.from(row(title).querySelectorAll('button')).some((b) => b.textContent?.includes('Edit'))).toBe(true);   // the date can still be fixed
    }
  });

  it('agrees with the classroom selector: an active offering whose course is not ready stays Active but is not called ready (UAT)', () => {
    const unready = row('SO-FALL2026');
    expect(unready.querySelector('[data-testid="offering-status"]')?.textContent).toBe('Active');
    const note = unready.querySelector('[data-testid="offering-assignment-note"]')?.textContent ?? '';
    expect(note).toMatch(/Course not ready: new classrooms can't use this offering/);
    expect(note).toMatch(/Existing classrooms and learning records are kept/);
    expect(unready.textContent).not.toContain('Ready for classroom assignment');
  });

  it('makes no readiness claim when an older API does not report courseReady', () => {
    const older = row('Older API offering');
    expect(older.querySelector('[data-testid="offering-status"]')?.textContent).toBe('Active');
    expect(older.textContent).not.toContain('Ready for classroom assignment');
    expect(older.querySelector('[data-testid="offering-assignment-note"]')).toBeNull();
  });

  it('keeps activation available for a ready draft', async () => {
    mocks.activate.mockResolvedValue({ id: 'ready-draft', status: 'active' });
    const button = activateButton('Ready draft');
    expect(button?.disabled).toBe(false);
    await press(button);
    expect(mocks.activate).not.toHaveBeenCalled();   // F05: confirmed first
    expect(dialog()?.textContent).toContain('Ready draft');
    await press(dialogButton('Activate'));
    expect(mocks.activate).toHaveBeenCalledWith('org-1', 'ready-draft', 'tok');
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Offering activated.');   // F06
  });

  it('shows the server refusal when activation is rejected', async () => {
    mocks.activate.mockRejectedValue(new Error('This offering ended on 2020-06-30. Change its end date before activating it.'));
    await press(activateButton('Ready draft'));
    await press(dialogButton('Activate'));
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain('Change its end date before activating it.');   // F05: stays in the dialog
    expect(mocks.toastSuccess).not.toHaveBeenCalled();   // F06: no false success
  });

  it('cancelling the activation confirmation sends nothing', async () => {
    await press(activateButton('Ready draft'));
    await press(dialogButton('Cancel'));
    expect(mocks.activate).not.toHaveBeenCalled();
  });

  it('confirms deactivation, reports success and warns when the offering could not be activated again', async () => {
    mocks.deactivate.mockResolvedValue({ id: 'ended', status: 'draft' });
    await press(rowButton('Ended offering', 'Deactivate'));
    expect(mocks.deactivate).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain('could not be activated again. The end date has passed.');
    await press(dialogButton('Deactivate'));
    expect(mocks.deactivate).toHaveBeenCalledWith('org-1', 'ended', 'tok');
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Offering deactivated.');
  });

  it('keeps a failed deactivation inside the dialog with the server message', async () => {
    const { ApiError } = await import('../../lib/api');
    mocks.deactivate.mockRejectedValue(new ApiError(409, 'Only active course offerings can be deactivated. Refresh the page and try again.'));
    await press(rowButton('Current offering', 'Deactivate'));
    expect(dialog()?.textContent).not.toContain('could not be activated again');
    await press(dialogButton('Deactivate'));
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain('Only active course offerings can be deactivated.');
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
  });
});
