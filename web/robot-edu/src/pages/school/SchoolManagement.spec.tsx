// @vitest-environment jsdom
import assert from 'node:assert/strict';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SchoolManagement } from './SchoolManagement';

const api = vi.hoisted(() => ({
  classrooms: vi.fn(),
  classroomMembers: vi.fn(),
  offerings: vi.fn(),
  memberCandidates: vi.fn(),
  updateClassroom: vi.fn(),
}));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  educationAdminApi: api,
}));
vi.mock('../../contexts/RoleContext', () => ({
  useRole: () => ({ memberships: [{ organizationId: 'school', roleCode: 'school_admin', status: 'active' }] }),
}));
vi.mock('../../contexts/SupabaseSessionContext', () => ({
  useSupabaseSession: () => ({ session: { access_token: 'token' } }),
}));
vi.mock('../../components/auth/StaffAccountDialog', () => ({
  useStaffDirectAccounts: () => false,
  StaffAccountDialog: () => null,
  StaffCredentialAction: () => null,
}));
vi.mock('../../components/robot/LabSessionPanel', () => ({ LabSessionPanel: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let client: QueryClient;
const button = (scope: ParentNode, text: string) => {
  const match = [...scope.querySelectorAll('button')].find(item => item.textContent?.trim() === text);
  assert(match, `Missing button: ${text}`);
  return match;
};
const dialog = () => {
  const match = document.querySelector('[role="dialog"]');
  assert(match, 'The classroom dialog is closed');
  return match;
};
const waitFor = (check: () => void) => vi.waitFor(async () => {
  await act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));
  check();
});

beforeEach(() => {
  vi.resetAllMocks();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = { id: 'r1', name: 'Robot A', modelName: 'SO-101', serialNo: '1' };
  api.classrooms.mockResolvedValue([{
    id: 'room', name: 'Robotics', code: 'R1', status: 'active', capacity: 25, description: 'Old description',
    allocated_robot: first, allocated_robots: [first, { ...first, id: 'r2', name: 'Robot B' }],
  }]);
  api.classroomMembers.mockResolvedValue([]);
  api.offerings.mockResolvedValue([]);
});

afterEach(() => {
  act(() => root.unmount());
  client.clear();
  host.remove();
});

async function renderClassroom() {
  await act(async () => {
    root.render(<QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/school/classrooms/room']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes><Route path="/school/classrooms/:classroomId" element={<SchoolManagement initialTab="classrooms" />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>);
  });
  await waitFor(() => expect(button(host, 'Edit')).toBeDefined());
}

it('shows the number of allocated robots in the classroom summary', async () => {
  await renderClassroom();
  expect(host.textContent).toContain('2 allocated');
});

it('submits empty optional fields and shows the save failure inside the editor', async () => {
  api.updateClassroom.mockRejectedValue(new Error('A classroom with this code already exists.'));
  await renderClassroom();
  await act(async () => { button(host, 'Edit').click(); });
  await act(async () => {
    const form = dialog().querySelector('form');
    assert(form);
    const description = form.querySelector<HTMLTextAreaElement>('[name="description"]');
    const capacity = form.querySelector<HTMLInputElement>('[name="capacity"]');
    assert(description && capacity);
    description.value = '';
    capacity.value = '';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  expect(api.updateClassroom).toHaveBeenCalledWith('school', 'room', 'token', expect.objectContaining({ description: '', capacity: null }));
  await waitFor(() => expect(dialog().querySelector('[role="alert"]')?.textContent ?? '').toContain('code already exists'));
});

it('shows roster candidate failures in the member dialog and retries the lookup', async () => {
  api.memberCandidates.mockRejectedValueOnce(new Error('Member search failed')).mockResolvedValue({ items: [], total: 0 });
  await renderClassroom();
  await act(async () => { button(host, 'Add member').click(); });
  await waitFor(() => expect(dialog().querySelector('[role="alert"]')?.textContent ?? '').toContain('Member search failed'));
  expect(dialog().textContent).not.toContain('No eligible members found');
  await act(async () => { button(dialog(), 'Retry').click(); });
  await waitFor(() => expect(dialog().textContent).toContain('No eligible members found'));
});
