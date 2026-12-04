// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { SchoolOfferings } from './SchoolOfferings';

const api = vi.hoisted(() => ({
  offerings: vi.fn(),
  updateCourseOffering: vi.fn(),
  deactivateCourseOffering: vi.fn(),
}));
vi.mock('../../lib/api', () => ({ educationAdminApi: api }));
vi.mock('../../contexts/RoleContext', () => ({
  useRole: () => ({ memberships: [{ organizationId: 'school-1', roleCode: 'school_admin', status: 'active' }] }),
}));
vi.mock('../../contexts/SupabaseSessionContext', () => ({
  useSupabaseSession: () => ({ session: { access_token: 'token' } }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const button = (scope: ParentNode, label: string) =>
  [...scope.querySelectorAll('button')].find(item => item.textContent?.trim() === label);

it('updates an active offering, then deactivates it only after confirmation', async () => {
  const offering = { id: 'offering-1', title: 'Robotics', code: 'R101', status: 'active', maxStudents: 30 };
  api.offerings.mockImplementation(async () => [{ ...offering }]);
  api.updateCourseOffering.mockImplementation(async () => {
    offering.title = 'Robotics lab';
    return offering;
  });
  api.deactivateCourseOffering.mockImplementation(async () => {
    offering.status = 'draft';
    return offering;
  });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const client = new QueryClient();
  const waitFor = (check: () => void) => vi.waitFor(async () => {
    await act(() => Promise.resolve());
    check();
  });
  try {
    await act(async () => {
      root.render(<QueryClientProvider client={client}><SchoolOfferings /></QueryClientProvider>);
    });
    await waitFor(() => expect(button(host, 'Edit')).toBeDefined());
    await act(async () => { button(host, 'Edit')!.click(); });
    const form = document.querySelector('#edit-offering')!;
    form.querySelector<HTMLInputElement>('input[name="title"]')!.value = 'Robotics lab';
    form.querySelector<HTMLInputElement>('input[name="maxStudents"]')!.value = '';
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(api.updateCourseOffering).toHaveBeenCalledWith('school-1', 'offering-1', 'token',
      expect.objectContaining({ title: 'Robotics lab', maxStudents: null }));
    await waitFor(() => expect(host.textContent).toContain('Robotics lab'));

    await act(async () => { button(host, 'Deactivate')!.click(); });
    expect(api.deactivateCourseOffering).not.toHaveBeenCalled();
    const dialog = [...document.querySelectorAll('[role="dialog"]')].find(item => button(item, 'Deactivate'))!;
    expect(dialog.textContent).toContain('Robotics lab');
    await act(async () => { button(dialog, 'Deactivate')!.click(); });
    expect(api.deactivateCourseOffering).toHaveBeenCalledWith('school-1', 'offering-1', 'token');
    await waitFor(() => expect(button(host, 'Activate')).toBeDefined());
  } finally {
    act(() => root.unmount());
    client.clear();
    host.remove();
  }
});
