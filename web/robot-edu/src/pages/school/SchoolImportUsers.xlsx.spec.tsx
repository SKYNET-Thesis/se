// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { unzipSync, strFromU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolImportUsers } from './SchoolImportUsers';

const api = vi.hoisted(() => ({ existingStudentCodes: vi.fn(), importUsers: vi.fn(), parseImportFile: vi.fn() }));
vi.mock('../../lib/api', () => ({ educationAdminApi: api }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'token' } }) }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [] }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const waitFor = <T,>(callback: () => T) => vi.waitFor(callback, { timeout: 4000, interval: 20 });
const SYNTHETIC_PASSWORD = '-Synthetic+Pw9';
const WARNING = 'You have not downloaded the onboarding file. The login details will be lost and can only be reissued one by one (5 per hour). Close anyway?';
const csv = ['first_name,last_name,student_code,grade_level', '=Evil,Student,STU-1,6', 'Ok,Student,STU-2,6'].join('\n');

/** True when leaving the page now would make the browser ask first. */
const warnsOnUnload = () => {
  const event = new Event('beforeunload', { cancelable: true });
  Object.defineProperty(event, 'returnValue', { writable: true, value: 'unset' });
  window.dispatchEvent(event);
  return event.defaultPrevented && (event.returnValue as unknown) === '';
};

describe('student import .xlsx template and results (UI)', () => {
  let root: Root; let host: HTMLDivElement; let blobs: Blob[]; let revoked: string[];
  const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
  const click = async (label: string) => { await act(async () => { button(label)!.click(); }); };
  const sheet = async (blob: Blob) => strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))['xl/worksheets/sheet1.xml']);
  beforeEach(() => {
    blobs = []; revoked = [];
    URL.createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return `blob:test-${blobs.length}`; });
    URL.revokeObjectURL = vi.fn((url: string) => { revoked.push(url); });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    api.existingStudentCodes.mockResolvedValue({ existing: [] });
    api.importUsers.mockResolvedValue({ processed: 2, created: 1, unchanged: 0, failed: 1, schoolCode: 'SCH1', results: [
      { row: 2, status: 'created', name: '=Evil Student', schoolCode: 'SCH1', studentCode: 'STU-1', temporaryPassword: SYNTHETIC_PASSWORD, temporaryPasswordExpiresAt: '2030-01-01T00:00:00Z' },
      { row: 3, status: 'failed', name: 'Ok Student', studentCode: 'STU-2', code: 'DUPLICATE_USER', message: 'Student code already exists.' },
    ] });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.restoreAllMocks(); vi.clearAllMocks(); });

  const render = async () => { await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Routes><Route path="/" element={<SchoolImportUsers organizationId="school-a" studentsOnly />} /><Route path="/school/users" element={<p>USERS PAGE</p>} /></Routes></MemoryRouter></QueryClientProvider>); }); };
  const upload = async () => {
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([csv], 'students.csv', { type: 'text/csv' }); Object.defineProperty(file, 'text', { value: async () => csv });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await waitFor(() => expect(button('Confirm import')).toBeTruthy());
  };

  it.each([['teachers', false, 'email'], ['students', true, 'student_code']] as const)('offers one %s template button (.xlsx) and a CSV text link', async (kind, studentsOnly, column) => {
    const names: string[] = [];
    vi.mocked(HTMLAnchorElement.prototype.click).mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><SchoolImportUsers organizationId="school-a" studentsOnly={studentsOnly} /></MemoryRouter></QueryClientProvider>); });
    const templateButtons = () => Array.from(document.querySelectorAll('button')).filter((b) => b.textContent?.includes('template')).map((b) => b.textContent);
    expect(templateButtons()).toEqual(['Download template (.xlsx)', 'or CSV template']);
    expect(button('Upload CSV or XLSX')).toBeTruthy();
    await click('Download template (.xlsx)');
    await click('or CSV template');
    expect(names).toEqual([`vista-${kind}-template.xlsx`, `vista-${kind}-template.csv`]);
    expect(blobs[0].type).toContain('spreadsheetml.sheet'); expect(blobs[1].type).toBe('text/csv');
    expect(revoked).toEqual(['blob:test-1', 'blob:test-2']);        // object URLs are released at once
    expect(await sheet(blobs[0])).toContain(column);
  });

  it('exports the current result only while it is open, then holds no password after the dialog closes', async () => {
    await render(); await upload();
    expect(button('Download onboarding file')).toBeUndefined();     // nothing to export before an import ran
    await click('Confirm import');
    await waitFor(() => expect(button('Download onboarding file (.xlsx)')).toBeTruthy());
    expect(document.body.textContent).toContain('This file contains one-time login details. Store it securely, share each line only with its student, and delete it after distribution. It cannot be downloaded again; use Reissue in Users if a credential is lost.');
    expect(document.body.textContent).toContain('1 created · 0 existing · 1 failed · 1 with login details');
    await click('Download onboarding file (.xlsx)');
    const xml = await sheet(blobs[0]);
    for (const h of ['Full Name', 'Login Method', 'Temporary Password', 'Setup Code', 'Expires At', 'First Login Instructions']) expect(xml).toContain(h);
    expect(xml).toContain(SYNTHETIC_PASSWORD); expect(xml).toContain('Student code already exists.');
    expect(xml).not.toContain('<f>'); expect(revoked).toEqual(['blob:test-1']);
    await click('Done');                                            // dialog closes -> wipe
    await waitFor(() => expect(document.body.textContent).not.toContain(SYNTHETIC_PASSWORD));
    await click('Review data');                                     // reopening cannot produce the file again
    expect(button('Download onboarding file')).toBeUndefined();
    expect(document.body.textContent).not.toContain(SYNTHETIC_PASSWORD);
    expect(blobs).toHaveLength(1);
  });

  it('keeps the credentials already issued when failed rows are retried', async () => {
    await render(); await upload(); await click('Confirm import');
    await waitFor(() => expect(button('Retry failed')).toBeTruthy());
    api.importUsers.mockResolvedValueOnce({ processed: 1, created: 1, unchanged: 0, failed: 0, schoolCode: 'SCH1', results: [{ row: 2, status: 'created', name: 'Ok Student', studentCode: 'STU-2', temporaryPassword: 'Second-Pw2' }] });
    await click('Retry failed');
    await waitFor(() => expect(document.body.textContent).toContain('2 created · 0 existing · 0 failed · 2 with login details'));
    expect(api.importUsers.mock.calls[1][2].rows.map((row: { studentCode: string }) => row.studentCode)).toEqual(['STU-2']);
    await click('Download onboarding file (.xlsx)');
    const xml = await sheet(blobs[0]);
    expect(xml).toContain(SYNTHETIC_PASSWORD); expect(xml).toContain('Second-Pw2');
  });

  const imported = async () => { await render(); await upload(); await click('Confirm import'); await waitFor(() => expect(document.body.textContent).toContain(SYNTHETIC_PASSWORD)); };
  const gone = () => waitFor(() => expect(document.body.textContent).not.toContain(WARNING));
  const closers: [string, () => void][] = [
    ['the Done button', () => button('Done')!.click()],
    ['the close icon', () => document.querySelector<HTMLButtonElement>('button[aria-label="Close dialog"]')!.click()],
    ['Escape', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ['the overlay', () => document.querySelector<HTMLElement>('[role="dialog"]')!.previousElementSibling!.dispatchEvent(new MouseEvent('click', { bubbles: true }))],
  ];
  it.each(closers)('asks before %s discards credentials that were never downloaded', async (_name, trigger) => {
    await imported();
    await act(async () => { trigger(); });
    expect(document.body.textContent).toContain(WARNING);
    expect(document.body.textContent).toContain(SYNTHETIC_PASSWORD);
    await click('Close anyway');
    await waitFor(() => expect(document.body.textContent).not.toContain(SYNTHETIC_PASSWORD));
    expect(blobs).toHaveLength(0);
  });

  it('downloads from the confirmation, keeps the result, then closes without asking again', async () => {
    await imported();
    await click('Done');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Download file'));   // Enter must never discard
    await click('Download file');
    expect(await sheet(blobs[0])).toContain(SYNTHETIC_PASSWORD);
    await gone();
    expect(document.body.textContent).toContain(SYNTHETIC_PASSWORD);
    await click('Done');
    expect(document.body.textContent).not.toContain(WARNING);
    await waitFor(() => expect(document.body.textContent).not.toContain(SYNTHETIC_PASSWORD));
  });

  it('asks before View users leaves the page with credentials never downloaded', async () => {
    await imported();
    await click('View users');
    expect(document.body.textContent).toContain(WARNING);
    expect(document.body.textContent).not.toContain('USERS PAGE');
    await click('Close anyway');
    await waitFor(() => expect(document.body.textContent).toContain('USERS PAGE'));
  });

  it('asks again when a retry issues a credential after the file was downloaded', async () => {
    await imported();
    await click('Download onboarding file (.xlsx)');
    api.importUsers.mockResolvedValueOnce({ processed: 1, created: 1, unchanged: 0, failed: 0, schoolCode: 'SCH1', results: [{ row: 2, status: 'created', name: 'Ok Student', studentCode: 'STU-2', temporaryPassword: 'Second-Pw2' }] });
    await click('Retry failed');
    await waitFor(() => expect(document.body.textContent).toContain('Second-Pw2'));
    await click('Done');
    expect(document.body.textContent).toContain(WARNING);
  });

  it('does not ask again when a retry issues no new credential', async () => {
    await imported();
    await click('Download onboarding file (.xlsx)');
    api.importUsers.mockResolvedValueOnce({ processed: 1, created: 0, unchanged: 0, failed: 1, schoolCode: 'SCH1', results: [{ row: 2, status: 'failed', name: 'Ok Student', studentCode: 'STU-2', message: 'Still a duplicate.' }] });
    await click('Retry failed');
    await waitFor(() => expect(document.body.textContent).toContain('Still a duplicate.'));
    await click('Done');
    expect(document.body.textContent).not.toContain(WARNING);
  });

  it('warns before the page unloads only while credentials are not downloaded', async () => {
    await render(); await upload();
    expect(warnsOnUnload()).toBe(false);
    await click('Confirm import');
    await waitFor(() => expect(document.body.textContent).toContain(SYNTHETIC_PASSWORD));
    expect(warnsOnUnload()).toBe(true);
    await click('Download onboarding file (.xlsx)');
    expect(warnsOnUnload()).toBe(false);
    api.importUsers.mockResolvedValueOnce({ processed: 1, created: 1, unchanged: 0, failed: 0, schoolCode: 'SCH1', results: [{ row: 2, status: 'created', name: 'Ok Student', studentCode: 'STU-2', temporaryPassword: 'Second-Pw2' }] });
    await click('Retry failed');                                    // a new credential is not in the downloaded file
    await waitFor(() => expect(warnsOnUnload()).toBe(true));
  });

  it.each([
    ['closing anyway', async () => { await click('Done'); await click('Close anyway'); }],
    ['View users', async () => { await click('View users'); await click('Close anyway'); }],
    ['unmounting', async () => { await act(async () => { root.render(<></>); }); }],
  ])('removes the unload warning after %s', async (_name, leave) => {
    await imported();
    expect(warnsOnUnload()).toBe(true);
    await leave();
    await waitFor(() => expect(warnsOnUnload()).toBe(false));
  });

  it('cannot be closed while accounts are being created, so issued credentials are not lost', async () => {
    let finish: (value: unknown) => void = () => undefined;
    api.importUsers.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await render(); await upload(); await click('Confirm import');
    expect(button('Cancel')!.disabled).toBe(true);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    await act(async () => { finish({ processed: 1, created: 1, unchanged: 0, failed: 0, schoolCode: 'SCH1', results: [{ row: 2, status: 'created', name: 'A', studentCode: 'STU-1', temporaryPassword: SYNTHETIC_PASSWORD }] }); });
    await waitFor(() => expect(button('Download onboarding file (.xlsx)')).toBeTruthy());
    expect(document.body.textContent).toContain(SYNTHETIC_PASSWORD);
  });

  it('offers a teacher file with delivery status and no secret', async () => {
    api.importUsers.mockResolvedValue({ processed: 1, created: 1, unchanged: 0, failed: 0, results: [{ row: 2, status: 'created', name: 'An Tran', email: 'an@school.test', employeeCode: 'T01', invitationSent: true, emailStatus: 'sent' }] });
    const teachers = ['first_name,last_name,email,employee_code', 'An,Tran,an@school.test,T01'].join('\n');
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><SchoolImportUsers organizationId="school-a" /></MemoryRouter></QueryClientProvider>); });
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([teachers], 'teachers.csv', { type: 'text/csv' }); Object.defineProperty(file, 'text', { value: async () => teachers });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await waitFor(() => expect(button('Confirm import')?.disabled).toBe(false));
    await click('Confirm import');
    await waitFor(() => expect(button('Download onboarding file (.xlsx)')).toBeTruthy());
    expect(document.body.textContent).toContain('1 created · 0 existing · 0 failed · 1 invitation requested');
    expect(warnsOnUnload()).toBe(false);                            // a teacher result holds no credential
    await click('Download onboarding file (.xlsx)');
    const xml = await sheet(blobs[0]);
    expect(xml).toContain('Ask the teacher to open the invitation e-mail.'); expect(xml).toContain('an@school.test'); expect(xml).not.toContain('Temporary Password');
    await click('Done');
    expect(document.body.textContent).not.toContain(WARNING);      // a teacher result holds no credential
    await click('Review data');
    expect(button('Download onboarding file')).toBeUndefined();
  });
});
