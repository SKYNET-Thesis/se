// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ classrooms: vi.fn(), submissions: vi.fn() }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual, instructorApi: { ...actual.instructorApi, teachingClassrooms: mocks.classrooms, submissions: mocks.submissions } };
});
import { TeacherOverview } from './TeacherOverview';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const room = (id: string, name: string, students: number, assignments: number) => ({ id, name, code: id, status: 'active', organization_name: 'VISTA Demo School', student_count: students, assignment_count: assignments });
const sub = (id: string, over: Record<string, unknown> = {}) => ({ id, assignment_id: 'a', learner_user_id: 'u', status: 'submitted', submitted_at: null, ...over });
let container: HTMLDivElement; let root: Root;
const mount = async () => { await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><TeacherOverview /></MemoryRouter></QueryClientProvider>); }); await flush(); };
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllMocks(); });

describe('TeacherOverview', () => {
  it('shows the classrooms, and counts only submissions that are really awaiting assessment', async () => {
    mocks.classrooms.mockResolvedValue([room('c1', 'Robotics A', 12, 4), room('c2', 'Robotics B', 8, 1)]);
    mocks.submissions.mockImplementation(async (id: string) => (id === 'c1'
      ? [sub('s1'), sub('s2'), sub('s3', { review_status: 'assessed' }), sub('s4', { grading_released_at: '2026-12-01T00:00:00Z' })]
      : []));
    await mount();
    const text = container.textContent!;
    expect(text).toContain('Robotics A');
    const rows = [...container.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    expect(rows).toEqual([['Robotics AVISTA Demo School', '12', '4', '2', 'Open'], ['Robotics BVISTA Demo School', '8', '1', '—', 'Open']]);
    const summary = container.querySelector('section[aria-label="Summary"]')!.textContent!;
    expect(summary).toContain('20'); // students 12 + 8
    expect(summary).toContain('Awaiting your review2');
    const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toContain('/teacher/classes/c1'); expect(links).toContain('/teacher/submissions?classroomId=c1&stage=awaiting');
    expect(links.filter((href) => href?.includes('classroomId=c2'))).toEqual([]); // nothing to review there
  });

  it('never invents a count: while a classroom cannot be counted the total is a dash', async () => {
    mocks.classrooms.mockResolvedValue([room('c1', 'Robotics A', 1, 1)]);
    mocks.submissions.mockRejectedValue(new Error('boom'));
    await mount();
    expect(container.querySelector('section[aria-label="Summary"]')!.textContent).toContain('Awaiting your review—');
    expect(container.querySelector('tbody')?.textContent).toContain('Unavailable');
    expect(container.querySelector('a[href*="stage=awaiting"]')).toBeNull();
  });

  it('shows the empty state and the API error', async () => {
    mocks.classrooms.mockResolvedValue([]); await mount();
    expect(container.textContent).toContain('No teaching classrooms');
    await act(async () => root.unmount()); root = createRoot(container);
    mocks.classrooms.mockRejectedValue(new Error('Teaching data is down')); await mount();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('Teaching data is down');
  });
});
