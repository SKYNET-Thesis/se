// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Role } from '../types/user';

const mocks = vi.hoisted(() => ({
  role: 'student' as Role,
  courses: vi.fn(),
  lessons: vi.fn(),
  enrollments: vi.fn(),
  attempts: vi.fn(),
  coursePaths: vi.fn(),
}));

vi.mock('../contexts/RoleContext', () => ({
  useRole: () => ({ role: mocks.role, loading: false }),
}));

const mockSession = { access_token: 'fake-token', user: { email: 'student@vista.io' } };

vi.mock('../contexts/SupabaseSessionContext', () => ({
  useSupabaseSession: () => ({
    session: mockSession,
  }),
}));

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    catalogApi: {
      ...actual.catalogApi,
      courses: mocks.courses,
      lessons: mocks.lessons,
    },
    learnerApi: {
      ...actual.learnerApi,
      enrollments: mocks.enrollments,
      attempts: mocks.attempts,
    },
    progressionApi: {
      ...actual.progressionApi,
      coursePaths: mocks.coursePaths,
    },
  };
});

import { Courses } from './Courses';

describe('Courses role routing defense', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.courses.mockResolvedValue({ items: [] });
    mocks.lessons.mockResolvedValue([]);
    mocks.enrollments.mockResolvedValue([]);
    mocks.attempts.mockResolvedValue([]);
    mocks.coursePaths.mockResolvedValue([]);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  it('redirects System Admin away from /courses to /admin/courses', async () => {
    mocks.role = 'admin';
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/courses']}>
          <Routes>
            <Route path="/courses" element={<Courses />} />
            <Route path="/admin/courses" element={<div data-testid="admin-page">Admin Courses Page</div>} />
          </Routes>
        </MemoryRouter>,
      );
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Admin Courses Page');
    expect(container.textContent).not.toContain('Welcome back');
    expect(container.textContent).not.toContain('Not enrolled');
  });

  it('renders student course page for student role', async () => {
    mocks.role = 'student';
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/courses']}>
          <Routes>
            <Route path="/courses" element={<Courses />} />
          </Routes>
        </MemoryRouter>,
      );
      await Promise.resolve();
    });

    expect(container.querySelector('h1')?.textContent).toBe('Welcome back, student.');
    expect(container.textContent).not.toContain('My learning');
    expect(container.querySelector('a[href="/catalog"]')?.textContent).toContain('Find a course to join');
  });

  it('course cards state their progress honestly: ready, in progress, completed', async () => {
    mocks.role = 'student';
    const c = (id: string, title: string) => ({ id, title, description: null, status: 'published', level: null, tags: [] });
    mocks.courses.mockResolvedValue({ items: [c('a', 'Course A'), c('b', 'Course B'), c('d', 'Course D')] });
    mocks.lessons.mockResolvedValue([{}, {}]);
    mocks.enrollments.mockResolvedValue(['a', 'b', 'd'].map((id) => ({ id: `e-${id}`, course_id: id, status: 'active' })));
    const path = (id: string, progressPercent: number) => ({ course: { id }, progressPercent, currentLessonId: null, lessons: [] });
    mocks.coursePaths.mockResolvedValue([path('a', 0), path('b', 40), path('d', 100)]);
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/courses']}><Routes><Route path="/courses" element={<Courses />} /></Routes></MemoryRouter>);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const cards = Array.from(container.querySelectorAll('article')).map((a) => a.textContent ?? '');
    expect(cards[0]).toContain('Ready to start'); expect(cards[0]).toContain('Open course');
    expect(cards[1]).toContain('In progress'); expect(cards[1]).toContain('Continue course');
    expect(cards[2]).toContain('Completed'); expect(cards[2]).toContain('Review course'); expect(cards[2]).not.toContain('Continue course');
  });

  it('names only what differs from a normal enrolled, published course; level and tags are plain words', async () => {
    mocks.role = 'student';
    const c = (id: string, status: string) => ({ id, title: id, description: null, status, level: 'BEGINNER', tags: ['SO-101', 'Blockly'] });
    mocks.courses.mockResolvedValue({ items: [c('a', 'published'), c('b', 'draft')] });
    mocks.lessons.mockResolvedValue([]);
    mocks.enrollments.mockResolvedValue([{ id: 'e-a', course_id: 'a', status: 'active' }]);
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/courses']}><Routes><Route path="/courses" element={<Courses />} /></Routes></MemoryRouter>);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const [enrolled, draft] = Array.from(container.querySelectorAll('article'));
    for (const gone of ['Enrolled', 'published', 'Not enrolled']) expect(enrolled.textContent).not.toContain(gone);
    expect(draft.textContent).toContain('draft'); expect(draft.textContent).toContain('Not enrolled');
    expect(enrolled.querySelector('[data-testid="level-badge"]')?.textContent).toBe('Beginner');
    expect(enrolled.querySelector('[aria-label="Course tags"]')?.textContent).toBe('SO-101,Blockly');
  });
});
