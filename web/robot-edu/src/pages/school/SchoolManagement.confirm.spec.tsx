// @vitest-environment jsdom
import type React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import { SchoolManagement } from './SchoolManagement';

const mocks = vi.hoisted(() => ({ people: vi.fn(), reissue: vi.fn(), recovery: vi.fn(), setMemberStatus: vi.fn(), capabilities: vi.fn() }));
const staffDirectAccounts = vi.hoisted(() => ({ enabled: false }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  educationAdminApi: {
    people: mocks.people,
    reissueStudentTemporaryPassword: mocks.reissue,
    issueStudentPasswordRecovery: mocks.recovery,
    setMemberStatus: mocks.setMemberStatus,
  },
  studentAuthApi: { capabilities: mocks.capabilities },
}));
// jsdom never finishes framer-motion exit animations; render presence changes immediately so a closed dialog leaves the DOM.
vi.mock('framer-motion', async (importOriginal) => ({ ...(await importOriginal<typeof import('framer-motion')>()), AnimatePresence: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ roleCode: 'school_admin', status: 'active', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
// The real hook asks GET /auth/staff/capabilities (staffDirectAccountsEnabled); the test controls that answer.
vi.mock('../../components/auth/StaffAccountDialog', () => ({ useStaffDirectAccounts: () => staffDirectAccounts.enabled, StaffAccountDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog"><h2>Create instructor account</h2></div> : null), StaffCredentialAction: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pending = { id: 'stu-1', displayName: 'Bao Ngoc', role: 'student', studentCode: 'S-001', email: null, accountState: 'active', membershipStatus: 'active', passwordChangeRequired: true, temporaryPasswordExpiresAt: '2099-01-01T00:00:00.000Z' };
const completed = { ...pending, id: 'stu-2', displayName: 'An Tran', studentCode: 'S-002', passwordChangeRequired: false, temporaryPasswordExpiresAt: null };
const setupPending = { ...pending, id: 'stu-3', displayName: 'Minh Le', studentCode: 'S-003', accountState: 'account_setup_pending', passwordChangeRequired: false, temporaryPasswordExpiresAt: null };
let container: HTMLDivElement; let root: Root;

const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const render = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter><SchoolManagement initialTab="users" /></MemoryRouter></QueryClientProvider>); });
  await flush();
};
const findButton = (name: string | RegExp, scope: ParentNode = document.body) => Array.from(scope.querySelectorAll('button')).find((item) => (typeof name === 'string' ? item.textContent?.trim() === name : name.test(item.textContent ?? ''))) ?? null;
const button = (name: string | RegExp, scope: ParentNode = document.body) => {
  const found = findButton(name, scope);
  if (!found) throw new Error(`Button ${String(name)} not found`);
  return found;
};
const dialog = (title: RegExp) => Array.from(document.body.querySelectorAll<HTMLElement>('[role="dialog"]')).find((item) => title.test(item.querySelector('h2')?.textContent ?? '')) ?? null;
const mustDialog = (title: RegExp) => { const found = dialog(title); if (!found) throw new Error(`Dialog ${String(title)} not found`); return found; };
const row = (studentCode: string) => { const found = Array.from(document.body.querySelectorAll<HTMLElement>('tbody tr')).find((tr) => tr.textContent?.includes(studentCode)); if (!found) throw new Error(`Row ${studentCode} not found`); return found; };
const click = async (target: HTMLElement) => { await act(async () => { target.click(); }); await flush(); };
const pressEscape = async () => { await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }); await flush(); };
const REISSUE = /^Reissue temporary password for /;

describe('SchoolManagement student credential actions', () => {
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.people.mockResolvedValue({ items: [pending, completed, setupPending], total: 3 });
    mocks.capabilities.mockResolvedValue({ temporaryPasswordEnabled: true });
    staffDirectAccounts.enabled = false;
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('shows each credential state with only the action the server supports for it', async () => {
    await render();
    const first = row('S-001');
    expect(first.textContent).toContain('First login pending');
    expect(findButton('Reissue temporary password', first)).not.toBeNull();
    expect(findButton('Issue reset code', first)).toBeNull();
    const done = row('S-002');
    expect(done.textContent).not.toContain('First login pending');
    expect(findButton('Issue reset code', done)).not.toBeNull();
    expect(findButton('Reissue temporary password', done)).toBeNull();
    const setup = row('S-003');
    expect(setup.textContent).toContain('Account setup pending');
    expect(findButton('Reissue temporary password', setup)).toBeNull();
    expect(findButton('Issue reset code', setup)).toBeNull();
    expect(document.body.querySelector('[data-testid="first-login-status-unavailable"]')).toBeNull();
  });

  it('shows all four School Users actions when the server allows direct instructor accounts, each opening its own flow', async () => {
    staffDirectAccounts.enabled = true;
    await render();
    for (const name of ['Add instructor', 'Create instructor account', 'Add student', 'Import users']) expect(findButton(name)).not.toBeNull();
    await click(button('Create instructor account'));
    expect(dialog(/^Create instructor account$/)).not.toBeNull();
    expect(dialog(/^Add instructor$/)).toBeNull();   // Add instructor (invitation) stays a separate workflow
  });

  it('hides only Create instructor account when the server does not offer direct instructor accounts', async () => {
    await render();
    expect(findButton('Create instructor account')).toBeNull();
    for (const name of ['Add instructor', 'Add student', 'Import users']) expect(findButton(name)).not.toBeNull();
  });

  it('renders nothing extra when the server reports first-login status (production configuration)', async () => {
    await render();
    expect(document.body.querySelector('[data-testid="first-login-status-unavailable"]')).toBeNull();
  });

  it('uses the real expiry timestamp: an expired temporary password is labelled as expired', async () => {
    mocks.people.mockResolvedValue({ items: [{ ...pending, temporaryPasswordExpiresAt: '2000-01-01T00:00:00.000Z' }], total: 1 });
    await render();
    expect(row('S-001').textContent).toContain('Temporary password expired');
    expect(findButton('Reissue temporary password', row('S-001'))).not.toBeNull();
  });

  it.each([
    ['turned off', () => mocks.capabilities.mockResolvedValue({ temporaryPasswordEnabled: false }), 'First-login status is not reported by this server, so Reissue temporary password is unavailable.'],
    ['unreadable', () => mocks.capabilities.mockRejectedValue(new ApiError(503, 'Service unavailable')), 'First-login status is not reported by this server, so Reissue temporary password is unavailable.'],
  ])('does not present a %s first-login setting as a completed first login', async (_label, arrange, text) => {
    arrange();
    mocks.people.mockResolvedValue({ items: [completed], total: 1 });
    await render();
    const notes = document.body.querySelectorAll('[data-testid="first-login-status-unavailable"]');
    expect(notes).toHaveLength(1);   // one short note, never repeated per row
    expect(notes[0].textContent).toBe(text);
    expect(row('S-002').textContent).not.toMatch(/First login pending|First-login status/);
    expect(findButton('Reissue temporary password')).toBeNull();
    expect(findButton('Issue reset code', row('S-002'))).not.toBeNull();   // the server still supports recovery codes
  });

  it('opens the reissue popup for the selected student, and Cancel sends nothing', async () => {
    await render();
    await click(button('Reissue temporary password', row('S-001')));
    const popup = mustDialog(/^Reissue temporary password for Bao Ngoc\?$/);
    expect(popup.textContent).toContain('S-001');
    expect(popup.textContent).toContain('stops working immediately');
    expect(popup.textContent).toContain('expires in 72 hours');
    await click(button('Cancel', popup));
    expect(dialog(REISSUE)).toBeNull();
    expect(mocks.reissue).not.toHaveBeenCalled();
  });

  it('focuses Cancel first in a destructive confirmation', async () => {
    await render();
    await click(button('Reissue temporary password', row('S-001')));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)); });
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
  });

  it('sends one request on a double click, cannot be dismissed while running, then shows the one-time password of the same student', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.reissue.mockReturnValue(new Promise((done) => { resolve = done; }));
    await render();
    await click(button('Reissue temporary password', row('S-001')));
    const confirm = button('Reissue password', mustDialog(REISSUE));
    await act(async () => { confirm.click(); confirm.click(); });
    expect(mocks.reissue).toHaveBeenCalledTimes(1);
    expect(mocks.reissue).toHaveBeenCalledWith('org-1', 'stu-1', 'tok');
    expect(confirm.disabled).toBe(true);
    await pressEscape();
    await click(button('Cancel', mustDialog(REISSUE)));
    expect(dialog(REISSUE)).not.toBeNull();   // a request in flight keeps the dialog open
    await act(async () => { resolve({ studentId: 'stu-1', temporaryPassword: 'NewTempPassw0rd-abcdefghijklmnopqrstu', temporaryPasswordExpiresAt: '2099-01-01T00:00:00.000Z', schoolCode: 'SCH1' }); });
    await flush();
    expect(dialog(REISSUE)).toBeNull();
    const credential = mustDialog(/^One-time temporary password$/);
    expect(credential.textContent).toContain('Bao Ngoc');
    expect(credential.textContent).toContain('S-001');
    expect(credential.textContent).toContain('NewTempPassw0rd-abcdefghijklmnopqrstu');
    expect(credential.textContent).toMatch(/visible once/);
    expect(credential.textContent).toMatch(/Expires/);
    expect(findButton('Copy Temporary Password', credential)).not.toBeNull();
  });

  it('never shows a password returned for a different student', async () => {
    mocks.reissue.mockResolvedValue({ studentId: 'someone-else', temporaryPassword: 'OtherStudentPassw0rd-abcdefghijklmn', temporaryPasswordExpiresAt: '2099-01-01T00:00:00.000Z' });
    await render();
    await click(button('Reissue temporary password', row('S-001')));
    await click(button('Reissue password', mustDialog(REISSUE)));
    expect(mustDialog(REISSUE).querySelector('[role="alert"]')?.textContent).toMatch(/different student/);
    expect(document.body.textContent).not.toContain('OtherStudentPassw0rd-abcdefghijklmn');
    expect(dialog(/^One-time temporary password$/)).toBeNull();
  });

  it('keeps the popup open and explains the hourly limit on 429; a new confirmation starts without the old error', async () => {
    mocks.reissue.mockRejectedValue(new ApiError(429, 'Too Many Requests'));
    await render();
    await click(button('Reissue temporary password', row('S-001')));
    await click(button('Reissue password', mustDialog(REISSUE)));
    const popup = mustDialog(REISSUE);
    expect(popup.querySelector('[role="alert"]')?.textContent).toBe('You have reissued 5 temporary passwords in the last hour. Please try again later.');
    expect(popup.textContent).not.toContain('Too Many Requests');
    expect(button('Reissue password', popup).disabled).toBe(false);
    await click(button('Cancel', popup));
    await click(button('Reissue temporary password', row('S-001')));
    expect(mustDialog(REISSUE).querySelector('[role="alert"]')).toBeNull();
  });

  it('confirms Issue reset code (30-minute recovery code) before sending it', async () => {
    mocks.recovery.mockResolvedValue({ recoveryCode: 'RC-123456789012345678901234', expiresAt: '2099-01-01T00:00:00.000Z' });
    await render();
    await click(button('Issue reset code', row('S-002')));
    expect(mocks.recovery).not.toHaveBeenCalled();
    const popup = mustDialog(/^Issue a password reset code for An Tran\?$/);
    expect(popup.textContent).toContain('expires in 30 minutes');
    expect(popup.textContent).toContain('current password is not changed');
    await click(button('Issue reset code', popup));
    expect(mocks.recovery).toHaveBeenCalledTimes(1);
    expect(mocks.recovery).toHaveBeenCalledWith('org-1', 'stu-2', 'tok');
    expect(mustDialog(/^Student password recovery$/).textContent).toContain('RC-123456789012345678901234');
  });

  it('confirms Deactivate in the app, shows a failure inside the popup and allows a retry', async () => {
    mocks.people.mockResolvedValue({ items: [completed], total: 1 });
    mocks.setMemberStatus.mockRejectedValueOnce(new ApiError(409, 'This member cannot be deactivated right now.')).mockResolvedValueOnce({});
    await render();
    await click(button('Deactivate', row('S-002')));
    expect(mocks.setMemberStatus).not.toHaveBeenCalled();
    await click(button('Deactivate access', mustDialog(/^Deactivate An Tran\?$/)));
    expect(mocks.setMemberStatus).toHaveBeenCalledWith('org-1', 'stu-2', 'tok', 'suspended');
    expect(mustDialog(/^Deactivate An Tran\?$/).querySelector('[role="alert"]')?.textContent).toBe('This member cannot be deactivated right now.');
    expect(document.body.querySelector('main [role="alert"], .mx-auto > [role="alert"]')).toBeNull();   // not repeated as a page error
    await click(button('Deactivate access', mustDialog(/^Deactivate An Tran\?$/)));
    expect(mocks.setMemberStatus).toHaveBeenCalledTimes(2);
    expect(dialog(/^Deactivate An Tran\?$/)).toBeNull();
  });
});
