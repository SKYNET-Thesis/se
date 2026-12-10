// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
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
const csv = ['first_name,last_name,student_code,grade_level', '=Evil,Student,STU-1,6', 'Ok,Student,STU-2,6'].join('\n');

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

  const render = async () => { await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><SchoolImportUsers organizationId="school-a" studentsOnly /></MemoryRouter></QueryClientProvider>); }); };
  const upload = async () => {
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([csv], 'students.csv', { type: 'text/csv' }); Object.defineProperty(file, 'text', { value: async () => csv });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await waitFor(() => expect(button('Confirm import')).toBeTruthy());
  };

  it('downloads a valid .xlsx template and releases the object URL at once', async () => {
    await render();
    await click('template (.xlsx)');
    expect(blobs).toHaveLength(1); expect(blobs[0].type).toContain('spreadsheetml.sheet'); expect(revoked).toEqual(['blob:test-1']);
    const xml = await sheet(blobs[0]);
    for (const header of ['first_name', 'last_name', 'student_code', 'grade_level']) expect(xml).toContain(header);
  });

  it('exports the current result only while it is open, then holds no password after the dialog closes', async () => {
    await render(); await upload();
    expect(button('Export Account List')).toBeUndefined();            // nothing to export before an import ran
    await click('Confirm import');
    await waitFor(() => expect(button('Export Account List')).toBeTruthy());
    await click('Export Account List');
    const xml = await sheet(blobs[0]);
    for (const h of ['No.', 'Full Name', 'School Code', 'Student Code (Username)', 'Email', 'Temporary Password', 'Import Status', 'Note']) expect(xml).toContain(h);
    expect(xml).toContain(SYNTHETIC_PASSWORD); expect(xml).toContain('Student code already exists.'); expect(xml).toContain('Failed'); expect(xml).toContain('Created');
    expect(xml).not.toContain('<f>'); expect(revoked).toEqual(['blob:test-1']);
    expect(document.body.textContent).toContain(SYNTHETIC_PASSWORD);
    await click('Done');                                            // dialog closes -> wipe
    await waitFor(() => expect(document.body.textContent).not.toContain(SYNTHETIC_PASSWORD));
    expect(button('Export Account List')).toBeUndefined();     // cannot be exported again
    expect(blobs).toHaveLength(1);
  });
});
