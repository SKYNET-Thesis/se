// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { unzipSync, strFromU8 } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClassroomStudentImport } from './ClassroomStudentImport.tsx';

const api = vi.hoisted(() => ({ classrooms: vi.fn(), previewClassroomStudentImport: vi.fn(), confirmClassroomStudentImport: vi.fn() }));
vi.mock('../../lib/api', () => ({ educationAdminApi: api }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const waitFor = <T,>(callback: () => T) => vi.waitFor(callback, { timeout: 4000, interval: 20 });
const PASSWORD = 'Class-Pw+1';
const WARNING = 'You have not downloaded the onboarding file. The login details will be lost and can only be reissued one by one (5 per hour). Close anyway?';
const csv = ['first_name,last_name,student_code,grade_level', 'An,Tran,STU-1,6'].join('\n');
const saved = { schoolCode: 'SCH1', processed: 2, createdAndAdded: 1, existingAdded: 1, unchanged: 0, failed: 0, results: [
  { row: 2, status: 'created_and_added', name: 'An Tran', studentCode: 'STU-1', temporaryPassword: PASSWORD, temporaryPasswordExpiresAt: '2030-01-01T00:00:00Z' },
  { row: 3, status: 'existing_added', name: 'Binh Le', studentCode: 'STU-2' },
] };

/** True when leaving the page now would make the browser ask first. */
const warnsOnUnload = () => {
  const event = new Event('beforeunload', { cancelable: true });
  Object.defineProperty(event, 'returnValue', { writable: true, value: 'unset' });
  window.dispatchEvent(event);
  return event.defaultPrevented && (event.returnValue as unknown) === '';
};

describe('classroom student import onboarding file', () => {
  let root: Root; let host: HTMLDivElement; let blobs: Blob[]; let names: string[]; let client: QueryClient;
  const onClose = vi.fn();
  const button = (label: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
  const click = async (label: string) => { await act(async () => { button(label)!.click(); }); };
  const sheet = async (blob: Blob) => strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))['xl/worksheets/sheet1.xml']);
  const render = async (open = true) => { await act(async () => { root.render(<QueryClientProvider client={client}><ClassroomStudentImport open={open} onClose={onClose} organizationId="school-a" classroomId="class-1" token="token" onPersisted={async () => undefined} /></QueryClientProvider>); }); };
  const upload = async () => {
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([csv], 'students.csv', { type: 'text/csv' }); Object.defineProperty(file, 'text', { value: async () => csv });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await waitFor(() => expect(button('Confirm import')?.disabled).toBe(false));
  };

  beforeEach(() => {
    blobs = []; names = []; client = new QueryClient();
    URL.createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:test'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    api.classrooms.mockResolvedValue([{ id: 'class-1', name: 'Robotics 6A' }]);
    api.previewClassroomStudentImport.mockResolvedValue({ processed: 1, newStudents: 1, existingStudents: 0, alreadyInClass: 0, needsReview: 0, rows: [] });
    api.confirmClassroomStudentImport.mockResolvedValue(saved);
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.restoreAllMocks(); vi.clearAllMocks(); });

  it('offers the file only with a result, built from that result and naming the class', async () => {
    await render(); await upload();
    expect(button('Download onboarding file')).toBeUndefined();
    await click('Confirm import');
    await waitFor(() => expect(button('Download onboarding file (.xlsx)')).toBeTruthy());
    expect(document.body.textContent).toContain('1 created · 1 existing · 0 failed · 1 with login details');
    expect(document.body.textContent).toContain('It cannot be downloaded again; use Reissue in Users if a credential is lost.');
    await click('Download onboarding file (.xlsx)');
    const xml = await sheet(blobs[0]);
    expect(xml).toContain(PASSWORD); expect(xml).toContain('Robotics 6A'); expect(xml).toContain('Existing student (no new credential)');
    expect(names[0]).toMatch(/^vista-student-onboarding-SCH1-\d{8}-\d{4}\.xlsx$/);
    expect(api.confirmClassroomStudentImport).toHaveBeenCalledTimes(1);
  });

  it('wipes the result when the dialog is closed by its button', async () => {
    await render(); await upload(); await click('Confirm import');
    await waitFor(() => expect(button('Done')).toBeTruthy());
    await click('Download onboarding file (.xlsx)');
    await click('Done');
    expect(document.body.textContent).not.toContain(WARNING);
    expect(onClose).toHaveBeenCalled();
    expect(document.body.textContent).not.toContain(PASSWORD);
    expect(button('Download onboarding file')).toBeUndefined();
  });

  it('wipes the result when the parent closes the dialog', async () => {
    await render(); await upload(); await click('Confirm import');
    await waitFor(() => expect(button('Done')).toBeTruthy());
    await render(false); await render(true);
    expect(document.body.textContent).not.toContain(PASSWORD);
    expect(button('Download onboarding file')).toBeUndefined();
  });

  const closers: [string, () => void][] = [
    ['the Done button', () => button('Done')!.click()],
    ['the close icon', () => document.querySelector<HTMLButtonElement>('button[aria-label="Close dialog"]')!.click()],
    ['Escape', () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))],
    ['the overlay', () => document.querySelector<HTMLElement>('[role="dialog"]')!.previousElementSibling!.dispatchEvent(new MouseEvent('click', { bubbles: true }))],
  ];
  it.each(closers)('asks before %s discards credentials that were never downloaded', async (_name, trigger) => {
    await render(); await upload(); await click('Confirm import');
    await waitFor(() => expect(document.body.textContent).toContain(PASSWORD));
    await act(async () => { trigger(); });
    expect(document.body.textContent).toContain(WARNING);
    expect(document.body.textContent).toContain(PASSWORD);
    expect(onClose).not.toHaveBeenCalled();
    await click('Close anyway');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it('downloads from the confirmation, keeps the result, then closes without asking again', async () => {
    await render(); await upload(); await click('Confirm import');
    await waitFor(() => expect(button('Done')).toBeTruthy());
    await click('Done');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Download file'));   // Enter must never discard
    await click('Download file');
    expect(await sheet(blobs[0])).toContain(PASSWORD);
    await waitFor(() => expect(document.body.textContent).not.toContain(WARNING));
    expect(onClose).not.toHaveBeenCalled();
    await click('Done');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes without asking when the result holds no credential', async () => {
    api.confirmClassroomStudentImport.mockResolvedValueOnce({ ...saved, createdAndAdded: 0, results: [saved.results[1]] });
    await render(); await upload(); await click('Confirm import');
    await waitFor(() => expect(button('Done')).toBeTruthy());
    await click('Done');
    expect(document.body.textContent).not.toContain(WARNING);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('warns before the page unloads only while credentials are not downloaded', async () => {
    await render(); await upload();
    expect(warnsOnUnload()).toBe(false);
    await click('Confirm import');
    await waitFor(() => expect(document.body.textContent).toContain(PASSWORD));
    expect(warnsOnUnload()).toBe(true);
    await click('Download onboarding file (.xlsx)');
    expect(warnsOnUnload()).toBe(false);
  });

  it.each([
    ['closing anyway', async () => { await click('Done'); await click('Close anyway'); }],
    ['the parent closing the dialog', async () => { await render(false); }],
    ['unmounting', async () => { await act(async () => { root.render(<></>); }); }],
  ])('removes the unload warning after %s', async (_name, leave) => {
    await render(); await upload(); await click('Confirm import');
    await waitFor(() => expect(warnsOnUnload()).toBe(true));
    await leave();
    expect(warnsOnUnload()).toBe(false);
  });

  it('cannot be closed while accounts are being created', async () => {
    let finish: (value: unknown) => void = () => undefined;
    api.confirmClassroomStudentImport.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await render(); await upload(); await click('Confirm import');
    expect(button('Cancel')!.disabled).toBe(true);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { finish(saved); });
    await waitFor(() => expect(document.body.textContent).toContain(PASSWORD));
  });
});
