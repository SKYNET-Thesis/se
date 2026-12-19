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

let pendingReviews = 0;
vi.mock('../../hooks/useCodingReviewBadge', () => ({ useCodingReviewBadge: () => pendingReviews }));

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
    // the Coding Studio parent is a button in the open sidebar and its icon-rail link has the same name
    const names = [...container.querySelectorAll('a, button[aria-expanded]')].map((row) => row.textContent);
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

  describe('Coding Studio tree (student)', () => {
    const group = () => container.querySelector('button[aria-controls]') as HTMLButtonElement;
    const childLinks = () => Array.from(container.querySelectorAll('ul[id^="nav-group-"] a')).map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')]);

    it('is closed on other pages and opens and closes on click, with no page of its own', async () => {
      await renderNav('student', '/my-learning');
      expect(group().textContent).toContain('Coding Studio');
      expect(group().getAttribute('aria-expanded')).toBe('false');
      expect(container.querySelector('a[href="/coding-studio"]')).toBeNull();
      expect(childLinks()).toEqual([]);
      await act(async () => { group().click(); });
      expect(group().getAttribute('aria-expanded')).toBe('true');
      expect(childLinks()).toEqual([['Blockly', '/blockly-lab', null], ['Python Lab', '/python-lab', null], ['My Requests', '/coding-requests', null]]);
      await act(async () => { group().click(); });
      expect(childLinks()).toEqual([]);
    });

    it('opens by itself on a lab route and marks only that child as current', async () => {
      await renderNav('student', '/python-lab?lessonRef=A');
      expect(group().getAttribute('aria-expanded')).toBe('true');
      expect(childLinks()).toEqual([['Blockly', '/blockly-lab', null], ['Python Lab', '/python-lab', 'page'], ['My Requests', '/coding-requests', null]]);
    });

    it('treats /studio (saved block programs) as part of Blockly', async () => {
      await renderNav('student', '/studio');
      expect(childLinks().find((row) => row[2])?.[0]).toBe('Blockly');
    });

    it('is a real button, so Enter and Space work, and in the icon rail it links to Blockly', async () => {
      await renderNav('student', '/my-learning');
      expect(group().tagName).toBe('BUTTON');
      await renderNav('student', '/my-learning', true);
      const rail = container.querySelector('a[aria-label="Coding Studio"]');
      expect(rail?.getAttribute('href')).toBe('/blockly-lab');
    });
  });

  it('shows the waiting-review count on the Coding Studio requests row only, and nothing at zero', async () => {
    pendingReviews = 3;
    await renderNav('teacher', '/teacher');
    const row = Array.from(container.querySelectorAll('a')).find((a) => a.textContent?.includes('Coding Studio requests'))!;
    expect(row.querySelector('[data-testid="coding-review-badge"]')?.textContent).toBe('3');
    expect(row.querySelector('[data-testid="coding-review-badge"]')?.getAttribute('aria-label')).toBe('3 waiting for review');
    const submissions = Array.from(container.querySelectorAll('a')).find((a) => a.textContent?.includes('Assignment submissions'))!;
    expect(submissions.querySelector('[data-testid="coding-review-badge"]')).toBeNull();   // a separate count: Assignment Submissions has none
    expect(container.querySelectorAll('[data-testid="coding-review-badge"]')).toHaveLength(1);
    pendingReviews = 0;
    act(() => root.unmount()); root = createRoot(container);
    await renderNav('teacher', '/teacher');
    expect(container.querySelector('[data-testid="coding-review-badge"]')).toBeNull();
  });

  it('caps a large count at 99+, and a student never gets the badge', async () => {
    pendingReviews = 240;
    await renderNav('teacher', '/teacher');
    expect(container.querySelector('[data-testid="coding-review-badge"]')?.textContent).toBe('99+');
    act(() => root.unmount()); root = createRoot(container);
    await renderNav('student', '/my-learning');
    expect(container.querySelector('[data-testid="coding-review-badge"]')).toBeNull();
    pendingReviews = 0;
  });
});
