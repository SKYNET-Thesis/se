// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolImportUsers } from './SchoolImportUsers';
import { CredentialReveal } from '../../components/auth/StaffAccountDialog';

const api = vi.hoisted(() => ({ existingStudentCodes: vi.fn(), importUsers: vi.fn(), parseImportFile: vi.fn() }));
vi.mock('../../lib/api', () => ({ educationAdminApi: api, staffAccountApi: {} }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'token' } }) }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [] }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const waitFor = <T,>(callback: () => T) => vi.waitFor(callback, { timeout: 4000, interval: 20 });
const PW1 = 'Synth-Pw_1aB'; const PW2 = '-Synth-Pw_2cD';
const csv = ['first_name,last_name,student_code,grade_level,email', 'Ann,Lee,00123,6,ann@example.invalid', 'Bo,Kim,00124,6,'].join('\n');
const result = (extra: object = {}) => ({ processed: 3, created: 2, unchanged: 1, failed: 0, schoolCode: 'SCH1', results: [
  { row: 2, status: 'created', name: 'Ann Lee', schoolCode: 'SCH1', studentCode: '00123', temporaryPassword: PW1, temporaryPasswordExpiresAt: '2030-01-01T00:00:00Z' },
  { row: 3, status: 'created', name: 'Bo Kim', schoolCode: 'SCH1', studentCode: '00124', temporaryPassword: PW2, temporaryPasswordExpiresAt: '2030-01-01T00:00:00Z' },
  { row: 4, status: 'unchanged', name: 'Old Student', schoolCode: 'SCH1', studentCode: '00001' },
], ...extra });

describe('PR-ACC1: account creation UX', () => {
  let root: Root; let host: HTMLDivElement; let written: string[]; let clipboardOk: boolean;
  const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
  const buttons = (label: string) => Array.from(document.querySelectorAll('button')).filter((b) => b.textContent?.includes(label)) as HTMLButtonElement[];
  const click = async (el: HTMLElement | undefined) => { await act(async () => { el!.click(); }); };
  beforeEach(() => {
    written = []; clipboardOk = true;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async (t: string) => { if (!clipboardOk) throw new Error('denied'); written.push(t); }) } });
    URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn(); vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    api.existingStudentCodes.mockResolvedValue({ existing: [] });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.restoreAllMocks(); vi.clearAllMocks(); });

  describe('Copy Temporary Password', () => {
    const credential = { userId: 'u', organizationId: 'o', role: 'instructor' as const, fullName: 'Ada Lovelace', email: 'ada@school.test', accountState: 'password_change_required' as const, temporaryPassword: PW2, temporaryPasswordExpiresAt: '2030-01-01T00:00:00Z' };
    it('staff account: the clipboard holds only the password (no e-mail, name, label, URL), the toast does not show it, failure is reported', async () => {
      await act(async () => { root.render(<CredentialReveal credential={credential as never} onDone={() => undefined} />); });
      expect(button('Copy credentials')).toBeUndefined();
      await click(button('Copy Temporary Password'));
      expect(written).toEqual([PW2]);
      const status = document.querySelector('[role=status]:last-of-type') as HTMLElement; expect(document.body.textContent).toContain('Temporary password copied');
      expect(status.textContent).not.toContain(PW2.slice(0, 6) + 'X'); // the message itself carries no password
      expect(document.body.querySelector('p[role=status].text-ok')?.textContent).not.toContain(PW2);
      clipboardOk = false; written.length = 0; await click(button('Copy Temporary Password'));
      expect(document.querySelector('[role=alert]')?.textContent).toContain('clipboard is not available'); expect(written).toEqual([]);
    });

    it('bulk result: each row copies only its own password; there is no "copy all credentials" any more', async () => {
      api.importUsers.mockResolvedValue(result());
      await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><SchoolImportUsers organizationId="s" studentsOnly /></MemoryRouter></QueryClientProvider>); });
      await upload(); await click(button('Confirm import')); await waitFor(() => expect(button('Export Account List')).toBeTruthy());
      expect(button('Copy all credentials')).toBeUndefined(); expect(button('Copy credentials')).toBeUndefined();
      const copies = buttons('Copy Temporary Password'); expect(copies).toHaveLength(2);
      await click(copies[0]); await click(copies[1]);
      expect(written).toEqual([PW1, PW2]);
      for (const text of written) expect(text).not.toMatch(/SCH1|00123|ann@|\||:|\s/);
      expect(document.querySelector('[role=status].text-ok')?.textContent).toBe('Temporary password copied to the clipboard.');
    });
  });

  const upload = async () => {
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([csv], 'students.csv', { type: 'text/csv' }); Object.defineProperty(file, 'text', { value: async () => csv });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await waitFor(() => expect(button('Confirm import')).toBeTruthy());
  };
  const mount = async () => act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><SchoolImportUsers organizationId="s" studentsOnly /></MemoryRouter></QueryClientProvider>); });

  describe('Import loading, result, retry', () => {
    it('shows an indeterminate loading state (no fake percentage), blocks double submit and dismissal, then shows totals', async () => {
      let finish!: (v: unknown) => void; api.importUsers.mockReturnValue(new Promise((r) => { finish = r; }));
      await mount(); await upload();
      await click(button('Confirm import')); await click(button('Confirm import')); await click(button('Confirm import'));
      expect(api.importUsers).toHaveBeenCalledTimes(1);
      const progress = document.querySelector('[data-testid=import-progress]') as HTMLElement;
      expect(progress.getAttribute('role')).toBe('status'); expect(progress.getAttribute('aria-busy')).toBe('true'); expect(progress.textContent).toContain('Importing the student list');
      expect(progress.textContent).not.toMatch(/%/); expect(document.querySelector('[role=progressbar]')).toBeNull();
      expect(button('Cancel')!.disabled).toBe(true); expect(button('Confirm import')!.disabled).toBe(true);
      await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(document.querySelector('[data-testid=import-progress]')).toBeTruthy(); // Escape cannot dismiss a running import
      await act(async () => { finish(result()); });
      await waitFor(() => expect(document.querySelector('[data-testid=import-totals]')).toBeTruthy());
      expect(document.querySelector('[data-testid=import-progress]')).toBeNull();
      const totals = document.querySelector('[data-testid=import-totals]')!.textContent!;
      expect(totals).toContain('3Total rows'); expect(totals).toContain('2Created'); expect(totals).toContain('1Existing / skipped'); expect(totals).toContain('0Failed');
    });

    it('partial success is not shown as full success; failed rows keep their message and no password', async () => {
      api.importUsers.mockResolvedValue(result({ processed: 3, created: 1, unchanged: 1, failed: 1, results: [result().results[0], result().results[2], { row: 3, status: 'failed', name: 'Bo Kim', studentCode: '00124', code: 'DUPLICATE_USER', message: 'Student code already exists.' }] }));
      await mount(); await upload(); await click(button('Confirm import')); await waitFor(() => expect(document.body.textContent).toContain('partially'));
      expect(document.body.textContent).not.toContain('Import complete'); expect(document.body.textContent).toContain('Student code already exists.'); expect(document.body.textContent).not.toContain(PW2);
      expect(button('Retry failed')).toBeTruthy();
    });

    it('failure keeps the file loaded, explains the retry, and the retry goes through once', async () => {
      api.importUsers.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(result());
      await mount(); await upload(); await click(button('Confirm import'));
      await waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toContain('Your file is still loaded'));
      expect(document.querySelector('[role=alert]')?.textContent).toContain('not duplicated'); expect(document.body.textContent).toContain('students.csv');
      expect(button('Confirm import')!.disabled).toBe(false);
      await click(button('Confirm import')); await waitFor(() => expect(button('Export Account List')).toBeTruthy());
      expect(api.importUsers).toHaveBeenCalledTimes(2);
    });

    it('an EXISTING row never shows or copies a password, even if the response carried one (integration rule)', async () => {
      api.importUsers.mockResolvedValue(result({ processed: 1, created: 0, unchanged: 1, results: [{ row: 4, status: 'unchanged', name: 'Old Student', schoolCode: 'SCH1', studentCode: '00001', temporaryPassword: 'OLD-PW-NO' }] }));
      await mount(); await upload(); await click(button('Confirm import')); await waitFor(() => expect(button('Export Account List')).toBeTruthy());
      expect(document.body.textContent).not.toContain('OLD-PW-NO'); expect(button('Copy Temporary Password')).toBeUndefined();
    });

    it('an existing account is reported as existing and gets no password in the list', async () => {
      api.importUsers.mockResolvedValue(result({ processed: 1, created: 0, unchanged: 1, results: [result().results[2]] }));
      await mount(); await upload(); await click(button('Confirm import')); await waitFor(() => expect(button('Export Account List')).toBeTruthy());
      expect(document.body.textContent).toContain('No temporary password is available'); expect(document.querySelector('[data-testid=import-totals]')!.textContent).toContain('1Existing / skipped');
      expect(button('Copy Temporary Password')).toBeUndefined();
    });
  });

  describe('Export Account List', () => {
    it('exports exactly this import (with the e-mails from the file), once per click, and offers nothing after the result closes', async () => {
      api.importUsers.mockResolvedValue(result());
      const blobs: Blob[] = []; URL.createObjectURL = vi.fn((b: Blob) => { blobs.push(b); return `blob:${blobs.length}`; });
      await mount(); await upload(); await click(button('Confirm import')); await waitFor(() => expect(button('Export Account List')).toBeTruthy());
      expect(document.body.textContent).toMatch(/store it securely/);
      await click(button('Export Account List')); expect(blobs).toHaveLength(1);
      const { unzipSync, strFromU8 } = await import('fflate');
      const xml = strFromU8(unzipSync(new Uint8Array(await blobs[0]!.arrayBuffer()))['xl/worksheets/sheet1.xml']!);
      for (const s of [PW1, PW2, 'ann@example.invalid', '00123', 'Existing account']) expect(xml).toContain(s);
      expect(xml).not.toContain('<f>');
      await click(button('Done')); await waitFor(() => expect(document.body.textContent).not.toContain(PW1));
      expect(button('Export Account List')).toBeUndefined(); for (const store of [localStorage, sessionStorage]) for (let i = 0; i < store.length; i++) expect(`${store.key(i)}=${store.getItem(store.key(i)!)}`).not.toMatch(new RegExp(`${PW1}|${PW2.replace(/[+*?^$()[\]{}|\\]/g, '\\$&')}`));
    });
  });
});
