// @vitest-environment jsdom
import type React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import { SchoolManagement } from './SchoolManagement';

const mocks = vi.hoisted(() => ({ classrooms: vi.fn(), offerings: vi.fn(), createClassroom: vi.fn(), toastSuccess: vi.fn(), toastError: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  educationAdminApi: { classrooms: mocks.classrooms, offerings: mocks.offerings, createClassroom: mocks.createClassroom },
}));
vi.mock('framer-motion', async (importOriginal) => ({ ...(await importOriginal<typeof import('framer-motion')>()), AnimatePresence: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ roleCode: 'school_admin', status: 'active', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('../../components/auth/StaffAccountDialog', () => ({ useStaffDirectAccounts: () => false, StaffAccountDialog: () => null, StaffCredentialAction: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const dialog = () => Array.from(document.body.querySelectorAll<HTMLElement>('[role="dialog"]')).find((d) => d.querySelector('h2')?.textContent === 'Create classroom') ?? null;
const setValue = (element: HTMLInputElement | HTMLSelectElement, value: string) => {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(element, value);
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
};
const fill = async (offeringId: string) => {
  const form = dialog()?.querySelector('form');
  if (!form) throw new Error('form missing');
  await act(async () => {
    setValue(form.querySelector<HTMLInputElement>('input[name="name"]') as HTMLInputElement, 'Robotics A');
    setValue(form.querySelector<HTMLInputElement>('input[name="code"]') as HTMLInputElement, 'ROB-A');
    setValue(form.querySelector<HTMLSelectElement>('select[name="offeringId"]') as HTMLSelectElement, offeringId);
  });
};
const submit = async () => { await act(async () => { dialog()?.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }); await flush(); };
const pageAlert = () => container.querySelector(':scope > div > [role="alert"], :scope > [role="alert"]');

describe('SchoolManagement action feedback (F06)', () => {
  beforeEach(async () => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    Object.values(mocks).forEach((mock) => mock.mockReset());
    mocks.classrooms.mockResolvedValue([]);
    mocks.offerings.mockResolvedValue([{ id: 'off-1', code: 'F26', title: 'Fall', courseTitle: 'Robotics', status: 'active', effectiveStatus: 'active', courseReady: true }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter><SchoolManagement initialTab="classrooms" /></MemoryRouter></QueryClientProvider>); });
    await flush();
    await act(async () => { Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Create classroom')?.click(); });
    await flush();
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('confirms a created classroom once, only after the server answered', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.createClassroom.mockReturnValue(new Promise((done) => { resolve = done; }));
    await fill('off-1');
    await submit();
    expect(mocks.createClassroom).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).not.toHaveBeenCalled();   // no success before the server confirms
    await act(async () => { resolve({ id: 'class-1' }); });
    await flush();
    expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Classroom created.');
  });

  it('shows a failure inside the dialog (not behind it), with no success or duplicate toast, and lets the user retry', async () => {
    mocks.createClassroom.mockRejectedValueOnce(new ApiError(409, 'A classroom with this code already exists in the organization.')).mockResolvedValueOnce({ id: 'class-1' });
    await fill('off-1');
    await submit();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe('A classroom with this code already exists in the organization.');
    expect(pageAlert()).toBeNull();
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
    await submit();
    expect(mocks.createClassroom).toHaveBeenCalledTimes(2);
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Classroom created.');
  });

  it('keeps inline validation in the dialog and sends nothing when no offering is chosen', async () => {
    await fill('');
    await submit();
    expect(mocks.createClassroom).not.toHaveBeenCalled();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe('Choose an active course offering.');
  });
});
