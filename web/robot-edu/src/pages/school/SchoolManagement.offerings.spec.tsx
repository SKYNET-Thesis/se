// @vitest-environment jsdom
import type React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolManagement } from './SchoolManagement';

const mocks = vi.hoisted(() => ({ classrooms: vi.fn(), offerings: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  educationAdminApi: { classrooms: mocks.classrooms, offerings: mocks.offerings },
}));
vi.mock('framer-motion', async (importOriginal) => ({ ...(await importOriginal<typeof import('framer-motion')>()), AnimatePresence: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ roleCode: 'school_admin', status: 'active', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('../../components/auth/StaffAccountDialog', () => ({ useStaffDirectAccounts: () => false, StaffAccountDialog: () => null, StaffCredentialAction: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };

describe('SchoolManagement classroom offering selector (F01/F04)', () => {
  beforeEach(async () => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    mocks.classrooms.mockReset().mockResolvedValue([]);
    mocks.offerings.mockReset().mockResolvedValue([
      { id: 'current', code: 'CUR', title: 'Fall section', courseTitle: 'Robotics 101', status: 'active', effectiveStatus: 'active', courseReady: true },
      { id: 'same', code: 'SAM', title: 'Robotics 101', courseTitle: 'Robotics 101', status: 'active', effectiveStatus: 'active', courseReady: true },
      { id: 'ended', code: 'END', title: 'Spring section', courseTitle: 'Robotics 101', status: 'active', effectiveStatus: 'ended', courseReady: true },
      { id: 'unready', code: 'UNR', title: 'Pilot', courseTitle: 'Drones', status: 'active', effectiveStatus: 'active', courseReady: false },
      { id: 'legacy', code: 'OLD', title: 'Older API row', status: 'active' },
      { id: 'draft', code: 'DRF', title: 'Draft', courseTitle: 'Robotics 101', status: 'draft', effectiveStatus: 'draft', courseReady: true },
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter><SchoolManagement initialTab="classrooms" /></MemoryRouter></QueryClientProvider>); });
    await flush();
    const create = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Create classroom');
    await act(async () => { create?.click(); });
    await flush();
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('names the course and the offering separately and shows ended or unready offerings as unavailable', () => {
    const select = document.body.querySelector<HTMLSelectElement>('select[name="offeringId"]');
    const options = Array.from(select?.options ?? []).filter((option) => option.value);
    expect(options.map((option) => [option.value, option.disabled, option.textContent])).toEqual([
      ['current', false, 'Robotics 101 — Fall section (CUR)'],
      ['same', false, 'Robotics 101 (SAM)'],
      ['ended', true, 'Robotics 101 — Spring section (END), ended'],
      ['unready', true, 'Drones — Pilot (UNR), course not ready'],
      ['legacy', false, 'Older API row (OLD)'],
    ]);
  });
});
