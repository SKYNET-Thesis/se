// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { SchoolCourses } from './SchoolCourses';

const api = vi.hoisted(() => ({ courses: vi.fn(), courseArchiveOptions: vi.fn(), archiveGlobalCourse: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../lib/api')>(),
  educationAdminApi: { courses: api.courses },
  catalogApi: api,
}));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [
  { organizationId: 'other-school', roleCode: 'school_admin', status: 'suspended' },
  { organizationId: 'school-1', roleCode: 'school_admin', status: 'active' },
] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'token' } }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('opens the shared school-scoped authoring routes and archives through the confirmation dialog', async () => {
  const course = { id: 'robotics', title: 'Robotics', description: 'School curriculum', status: 'published', version_number: 2 };
  const draft = { id: 'automation', title: 'Automation', description: 'Conveyor controls', status: 'draft' };
  api.courses.mockResolvedValueOnce([course, draft]).mockResolvedValue([{ ...course, status: 'archived' }, draft]);
  api.courseArchiveOptions.mockResolvedValue({ hasReferences: false });
  api.archiveGlobalCourse.mockResolvedValue({ ...course, status: 'archived' });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const client = new QueryClient();
  const links = () => [...host.querySelectorAll('a')].map((link) => link.getAttribute('href'));
  const button = (scope: ParentNode, label: string) => [...scope.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter><SchoolCourses /></MemoryRouter></QueryClientProvider>); });
    await vi.waitFor(() => expect(links()).toEqual(expect.arrayContaining([
      '/admin/courses/new?organizationId=school-1&tab=details',
      '/admin/courses/robotics?organizationId=school-1&tab=curriculum',
      '/admin/courses/robotics?organizationId=school-1&tab=details',
    ])));
    expect(api.courses).toHaveBeenCalledWith('school-1', 'token');
    expect(host.textContent).toContain('Version 2');
    const table = host.querySelector('table[aria-label="Course management list"]');
    expect([...table?.querySelectorAll('th') ?? []].map(header => header.textContent)).toEqual(['Course', 'Description', 'Status', 'Actions']);
    expect(table?.textContent).toContain('Automation');
    expect(button(host, 'Publish')).toBeUndefined();

    const filter = host.querySelector<HTMLSelectElement>('select[aria-label="Filter by status"]');
    if (!filter) throw new Error('Status filter did not render');
    expect([...filter.options].map(option => option.textContent)).toEqual(['All statuses (2)', 'Draft (1)', 'Published (1)', 'Archived (0)']);
    await act(async () => {
      filter.value = 'published';
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(table?.textContent).toContain('Robotics');
    expect(table?.textContent).not.toContain('Automation');

    await act(async () => { button(host, 'Archive')?.click(); });
    expect(api.archiveGlobalCourse).not.toHaveBeenCalled();
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) throw new Error('Archive dialog did not open');
    await vi.waitFor(() => expect(button(dialog, 'Archive course')?.disabled).toBe(false));
    await act(async () => { button(dialog, 'Archive course')?.click(); });
    expect(api.archiveGlobalCourse).toHaveBeenCalledWith('robotics', 'token');
    await vi.waitFor(() => expect(host.textContent).toContain('Course archived.'));
    expect(host.textContent).toContain('No matching courses');
    await act(async () => {
      filter.value = 'archived';
      filter.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.textContent).toContain('View curriculum');
    expect(button(host, 'Archive')).toBeUndefined();
  } finally {
    act(() => root.unmount());
    client.clear();
    host.remove();
  }
});
