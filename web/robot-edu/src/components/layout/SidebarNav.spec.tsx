// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarNav } from './SidebarNav';
import type { Role } from '../../types/user';

let currentRole: Role | null = 'admin';

vi.mock('../../contexts/RoleContext', () => ({
  useRole: () => ({
    role: currentRole,
    loading: false,
    error: null,
    memberships: [],
  }),
}));

describe('SidebarNav role-based navigation', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const renderNav = async (role: Role, path = '/', collapsed = false) => {
    currentRole = role;
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={[path]}>
          <SidebarNav collapsed={collapsed} />
        </MemoryRouter>,
      );
      await Promise.resolve();
    });
  };

  it('routes System Admin Course catalogue to /admin/courses', async () => {
    await renderNav('admin');
    const links = Array.from(container.querySelectorAll('a'));
    const courseLink = links.find((l) => l.textContent?.includes('Course catalogue'));
    expect(courseLink).toBeDefined();
    expect(courseLink?.getAttribute('href')).toBe('/admin/courses');
  });

  it('routes Student Courses to /courses and My Learning to /my-learning', async () => {
    await renderNav('student');
    const links = Array.from(container.querySelectorAll('a'));
    const coursesLink = links.find((l) => l.textContent?.includes('Courses'));
    const myLearningLink = links.find((l) => l.textContent?.includes('My Learning'));
    expect(coursesLink?.getAttribute('href')).toBe('/courses');
    expect(myLearningLink?.getAttribute('href')).toBe('/my-learning');
  });

  it('gives School Admins one Courses tab for the organization course manager', async () => {
    await renderNav('school_admin', '/school/courses');
    const links = Array.from(container.querySelectorAll('a'));
    const courseLinks = links.filter(link => /^(?:\/school)?\/courses$/.test(link.getAttribute('href') ?? ''));
    expect(courseLinks).toHaveLength(1);
    expect(courseLinks[0].textContent?.trim()).toBe('Courses');
    expect(courseLinks[0].getAttribute('href')).toBe('/school/courses');
    expect(courseLinks[0].getAttribute('aria-current')).toBe('page');
  });

  it('preserves Teacher navigation with Student catalogue pointing to /courses', async () => {
    await renderNav('teacher');
    const links = Array.from(container.querySelectorAll('a'));
    const courseLink = links.find((l) => l.textContent?.includes('Student catalogue'));
    expect(courseLink?.getAttribute('href')).toBe('/courses');
  });

  const current = () => Array.from(container.querySelectorAll('a[aria-current="page"]')).map((a) => a.textContent?.trim());

  it('keeps My Learning selected while a student studies a course, a lesson or a practice attempt, and Courses only on the list', async () => {
    await renderNav('student', '/courses/course-1/lessons/lesson-2');
    expect(current()).toEqual(['My Learning']);
    await act(async () => root.unmount()); root = createRoot(container);
    await renderNav('student', '/practice/attempt-1');
    expect(current()).toEqual(['My Learning']);
    await act(async () => root.unmount()); root = createRoot(container);
    await renderNav('student', '/courses');
    expect(current()).toEqual(['Courses']);
    await act(async () => root.unmount()); root = createRoot(container);
    await renderNav('student', '/my-learning/assignment-1');
    expect(current()).toEqual(['My Learning']);
  });
  it('A07: a student has no redirect-only Dashboard item, and course/lesson pages keep My Learning selected', async () => {
    await renderNav('student', '/courses/c1/lessons/l2');
    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).not.toContain('/');
    expect(hrefs).toContain('/my-learning');
    expect(Array.from(container.querySelectorAll('a[aria-current="page"]')).map((a) => a.textContent)).toEqual(['My Learning']);
  });

  it('marks exactly one current page, for assistive technology and for the eye', async () => {
    await renderNav('teacher', '/teacher/classes/c1');
    const current = container.querySelectorAll('a[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toBe('My Classes');
    expect(current[0].className).toContain('before:bg-ocean');
    const other = [...container.querySelectorAll('a')].find((link) => link.textContent === 'Overview');
    expect(other?.hasAttribute('aria-current')).toBe(false);
    expect(other?.className).not.toContain('before:bg-ocean');
  });

  it('labels both student groups and gives the catalogue its own icon', async () => {
    await renderNav('student');
    expect([...container.querySelectorAll('nav p')].map((p) => p.textContent)).toEqual(['Learning', 'Build']);
    const icon = (href: string) => container.querySelector(`a[href="${href}"] svg`)?.innerHTML;
    expect(icon('/catalog')).toBeTruthy();
    expect(icon('/catalog')).not.toBe(icon('/courses'));
  });

  it('names every icon-only row, and shows that name on keyboard focus until Escape', async () => {
    await renderNav('student', '/', false);
    const names = [...container.querySelectorAll('a')].map((link) => link.textContent);
    await renderNav('student', '/', true);
    const links = [...container.querySelectorAll('a')];
    expect(links.map((link) => link.getAttribute('aria-label'))).toEqual(names);
    expect(links.some((link) => link.hasAttribute('title'))).toBe(false);
    for (const link of links) {
      await act(async () => { link.focus(); });
      const tips = container.querySelectorAll('[data-testid="nav-tooltip"]');
      expect(tips).toHaveLength(1);
      expect(tips[0].textContent).toBe(link.getAttribute('aria-label'));
      expect(tips[0].getAttribute('aria-hidden')).toBe('true');
    }
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(container.querySelector('[data-testid="nav-tooltip"]')).toBeNull();
  });
});
