// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolImportUsers } from './SchoolImportUsers';

const api = vi.hoisted(() => ({ existingStudentCodes: vi.fn(), importUsers: vi.fn(), parseImportFile: vi.fn() }));
vi.mock('../../lib/api', () => ({ educationAdminApi: api }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'token' } }) }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [] }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const waitFor = <T,>(callback: () => T) => vi.waitFor(callback, { timeout: 4000, interval: 20 });

const csv = ['first_name,last_name,student_code,grade_level', 'Existing,Student,STU-1,6', 'New,Student,STU-2,6'].join('\n');

describe('student import preview', () => {
  let root: Root;
  let host: HTMLDivElement;
  const upload = async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter><SchoolImportUsers organizationId="school-a" studentsOnly /></MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File([csv], 'students.csv', { type: 'text/csv' });
    Object.defineProperty(file, 'text', { value: async () => csv });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  const rowText = (code: string) => Array.from(document.querySelectorAll('tr')).find((tr) => tr.textContent?.includes(code))?.textContent ?? '';
  beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); api.existingStudentCodes.mockResolvedValue({ existing: ['stu-1'] }); });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.clearAllMocks(); });

  it('marks a student code the school already has as Duplicate, not Ready', async () => {
    await upload();
    await waitFor(() => expect(rowText('STU-1')).toContain('Duplicate'));
    expect(api.existingStudentCodes).toHaveBeenCalledWith('school-a', 'token', ['STU-1', 'STU-2']);
    expect(rowText('STU-1')).toContain('already exists in this school');
    expect(rowText('STU-2')).toContain('Ready');
    expect(document.body.textContent).toContain('Import 1 ready only');
  });

  it('says so when existing codes cannot be checked instead of silently showing everything as new', async () => {
    api.existingStudentCodes.mockRejectedValue(new Error('Request failed.'));
    await upload();
    await waitFor(() => expect(document.body.textContent).toContain('could not be checked against the school'));
    expect(rowText('STU-2')).toContain('Ready');
  });

  it('shows the file chosen last even when an earlier one finishes reading later', async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter><SchoolImportUsers organizationId="school-a" studentsOnly /></MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    const choose = async (code: string, read: Promise<void>) => {
      const content = ['first_name,last_name,student_code,grade_level', `A,B,${code},6`].join('\n');
      const file = new File([content], `${code}.csv`, { type: 'text/csv' });
      Object.defineProperty(file, 'text', { value: async () => { await read; return content; } });
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    };
    let finishFirst!: () => void;
    await choose('SLOW-1', new Promise<void>((resolve) => { finishFirst = resolve; }));
    await choose('FAST-2', Promise.resolve());
    await waitFor(() => expect(rowText('FAST-2')).toContain('Ready'));
    await act(async () => { finishFirst(); await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(rowText('FAST-2')).toContain('Ready');
    expect(rowText('SLOW-1')).toBe('');
  });
});
