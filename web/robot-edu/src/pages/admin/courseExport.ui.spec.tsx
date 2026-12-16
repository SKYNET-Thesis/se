// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminCourses } from './AdminCourses';
import { CourseBuilder } from './CourseBuilder';
import { ApiError } from '../../lib/api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const waitFor = <T,>(callback: () => T) => vi.waitFor(callback, { timeout: 8000, interval: 25 });
vi.mock('../../components/authoring/QuizAuthoringPanel', () => ({ QuizAuthoringPanel: () => <div /> }));

const api = vi.hoisted(() => ({
  courses: vi.fn(), course: vi.fn(), exportCourse: vi.fn(), lessons: vi.fn(), sections: vi.fn(), mediaList: vi.fn(),
  createGlobalCourse: vi.fn(), updateGlobalCourse: vi.fn(), publishGlobalCourse: vi.fn(), archiveGlobalCourse: vi.fn(), createCourseVersion: vi.fn(), unpublishCourse: vi.fn(),
}));
const access = vi.hoisted(() => ({ role: 'admin' as string, memberships: [] as Array<{ organizationId: string; status: string; permissionCodes: string[] }> }));

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    catalogApi: { ...actual.catalogApi, courses: api.courses, course: api.course, exportCourse: api.exportCourse, lessons: api.lessons, createGlobalCourse: api.createGlobalCourse, updateGlobalCourse: api.updateGlobalCourse,
      publishGlobalCourse: api.publishGlobalCourse, archiveGlobalCourse: api.archiveGlobalCourse, createCourseVersion: api.createCourseVersion, unpublishCourse: api.unpublishCourse },
    curriculumApi: { ...actual.curriculumApi, sections: api.sections },
    learningMediaApi: { ...actual.learningMediaApi, list: api.mediaList },
  };
});
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'admin-token', user: { email: 'admin@vista.io' } } }) }));
vi.mock('../../contexts/RoleContext', () => ({
  useRole: () => ({ role: access.role, loading: false, error: null, memberships: access.memberships }),
  useOptionalRole: () => ({ role: access.role, loading: false, error: null, memberships: access.memberships }),
}));

const courses = [
  { id: 'course-1', title: 'Robotics Fundamentals', description: 'Intro', status: 'draft', organizationId: 's1' },
  { id: 'course-2', title: 'Advanced Kinematics', description: 'More', status: 'published', organizationId: 's1' },
];
const FILE = 'vista-course-robotics-fundamentals-20261210.json';
const mutations = () => [api.createGlobalCourse, api.updateGlobalCourse, api.publishGlobalCourse, api.archiveGlobalCourse, api.createCourseVersion, api.unpublishCourse];

describe('Course export UI', () => {
  let root: Root; let container: HTMLDivElement; let downloads: Array<{ name: string; href: string }>;
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    Object.values(api).forEach((m) => m.mockReset());
    access.role = 'admin'; access.memberships = [];
    api.courses.mockResolvedValue({ items: courses, total: 2, page: 1, pageSize: 100 });
    api.course.mockResolvedValue(courses[0]); api.lessons.mockResolvedValue([]); api.sections.mockResolvedValue([]); api.mediaList.mockResolvedValue([]);
    api.exportCourse.mockResolvedValue({ fileName: FILE, blob: new Blob(['{}'], { type: 'application/json' }) });
    downloads = [];
    URL.createObjectURL = vi.fn(() => 'blob:vista-test'); URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push({ name: this.download, href: this.href }); });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); });

  const render = async (entry: string) => act(async () => {
    root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[entry]}>
      <Routes><Route path="/admin/courses" element={<AdminCourses />} /><Route path="/admin/courses/:courseId" element={<CourseBuilder />} /></Routes></MemoryRouter></QueryClientProvider>);
  });
  const exportButton = (label: string) => container.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  const click = async (el: HTMLElement) => act(async () => { el.click(); });

  describe('Course management list', () => {
    it('shows an Export button on every course row, secondary and enabled for someone who can author', async () => {
      await render('/admin/courses'); await waitFor(() => expect(exportButton('Export Robotics Fundamentals')).not.toBeNull());
      expect(exportButton('Export Advanced Kinematics')!.disabled).toBe(false);
      expect(exportButton('Export Robotics Fundamentals')!.classList.contains('bg-accent')).toBe(false); // not the primary style
    });
    it('hides nothing but disables Export, with the reason, for someone without author permission', async () => {
      access.role = 'teacher'; access.memberships = [{ organizationId: 's1', status: 'active', permissionCodes: ['learning.classroom.manage'] }];
      await render('/admin/courses'); await waitFor(() => expect(exportButton('Export Robotics Fundamentals')).not.toBeNull());
      const b = exportButton('Export Robotics Fundamentals')!; expect(b.disabled).toBe(true); expect(b.title).toMatch(/Only someone who can edit/);
      await click(b); expect(api.exportCourse).not.toHaveBeenCalled();
    });
    it('is enabled for an instructor or school administrator who holds learning.course.author', async () => {
      access.role = 'school_admin'; access.memberships = [{ organizationId: 's1', status: 'active', permissionCodes: ['learning.course.author'] }];
      await render('/admin/courses'); await waitFor(() => expect(exportButton('Export Robotics Fundamentals')).not.toBeNull());
      expect(exportButton('Export Robotics Fundamentals')!.disabled).toBe(false);
    });
    it('stays disabled for an author of another school only', async () => {
      access.role = 'school_admin'; access.memberships = [{ organizationId: 's2', status: 'active', permissionCodes: ['learning.course.author'] }];
      await render('/admin/courses'); await waitFor(() => expect(exportButton('Export Robotics Fundamentals')).not.toBeNull());
      expect(exportButton('Export Robotics Fundamentals')!.disabled).toBe(true);
    });
    it('downloads the package under the server file name, says so, and changes nothing about the course', async () => {
      await render('/admin/courses'); await waitFor(() => expect(exportButton('Export Robotics Fundamentals')).not.toBeNull());
      await click(exportButton('Export Robotics Fundamentals')!);
      await waitFor(() => expect(container.querySelector('[role="status"]')?.textContent).toContain(`Exported ${FILE}. The course was not changed.`));
      expect(api.exportCourse).toHaveBeenCalledWith('course-1', 'admin-token');
      expect(downloads).toEqual([{ name: FILE, href: 'blob:vista-test' }]);
      mutations().forEach((m) => expect(m).not.toHaveBeenCalled());
    });
    it('shows a loading state, blocks a second click while exporting, and exports once', async () => {
      let finish!: (v: unknown) => void;
      api.exportCourse.mockReturnValue(new Promise((r) => { finish = r; }));
      await render('/admin/courses'); await waitFor(() => expect(exportButton('Export Robotics Fundamentals')).not.toBeNull());
      await click(exportButton('Export Robotics Fundamentals')!);
      const b = exportButton('Export Robotics Fundamentals')!;
      expect(b.disabled).toBe(true); expect(b.getAttribute('aria-busy') === 'true' || /loading|spin/i.test(b.innerHTML)).toBe(true);
      expect(exportButton('Export Advanced Kinematics')!.disabled).toBe(true);
      await click(b); expect(api.exportCourse).toHaveBeenCalledTimes(1);
      await act(async () => finish({ fileName: FILE, blob: new Blob(['{}']) }));
      await waitFor(() => expect(exportButton('Export Robotics Fundamentals')!.disabled).toBe(false));
    });
    it('reports a refusal as an alert, downloads nothing, and lets the user try again', async () => {
      api.exportCourse.mockRejectedValueOnce(new ApiError(422, 'The course cannot be exported as a complete, safe package.', 'COURSE_EXPORT_INVALID'));
      await render('/admin/courses'); await waitFor(() => expect(exportButton('Export Robotics Fundamentals')).not.toBeNull());
      await click(exportButton('Export Robotics Fundamentals')!);
      await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain('cannot be exported as a complete, safe package'));
      expect(downloads).toEqual([]); expect(container.textContent).not.toContain('Exported vista-course');
      expect(exportButton('Export Robotics Fundamentals')!.disabled).toBe(false);
      await click(exportButton('Export Robotics Fundamentals')!);
      await waitFor(() => expect(downloads).toHaveLength(1));
      expect(container.querySelector('[role="alert"]')).toBeNull();
    });
    it('an unreachable API is a readable error, not a raw one', async () => {
      api.exportCourse.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await render('/admin/courses'); await waitFor(() => expect(exportButton('Export Robotics Fundamentals')).not.toBeNull());
      await click(exportButton('Export Robotics Fundamentals')!);
      await waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe('Could not export the course.'));
    });
  });

  describe('Course Builder', () => {
    it('adds a secondary Export next to Preview without disturbing the single primary Publish action', async () => {
      await render('/admin/courses/course-1?tab=curriculum'); await waitFor(() => expect(exportButton('Export course')).not.toBeNull());
      expect(exportButton('Export course')!.disabled).toBe(false);
      const header = container.querySelector('header')!;
      const primaries = [...header.querySelectorAll('button')].filter((b) => b.classList.contains('bg-accent'));
      expect(primaries.map((b) => b.getAttribute('aria-label'))).toEqual([expect.stringMatching(/publish/i)]);
    });
    it('exports the saved course, confirms it and leaves the course untouched', async () => {
      await render('/admin/courses/course-1?tab=curriculum'); await waitFor(() => expect(exportButton('Export course')).not.toBeNull());
      await click(exportButton('Export course')!);
      await waitFor(() => expect(container.textContent).toContain(`Exported ${FILE}. The course was not changed.`));
      expect(api.exportCourse).toHaveBeenCalledWith('course-1', 'admin-token'); expect(downloads).toHaveLength(1);
      mutations().forEach((m) => expect(m).not.toHaveBeenCalled());
      expect(container.querySelector('[data-testid="course-builder"]')).not.toBeNull(); // still on the builder, same tab
    });
    it('shows an error banner and stays on the builder when the export fails', async () => {
      api.exportCourse.mockRejectedValueOnce(new ApiError(404, 'Course was not found.'));
      await render('/admin/courses/course-1?tab=curriculum'); await waitFor(() => expect(exportButton('Export course')).not.toBeNull());
      await click(exportButton('Export course')!);
      await waitFor(() => expect(container.textContent).toContain('Course was not found.'));
      expect(downloads).toEqual([]);
    });
    it('is disabled until the draft exists, and for someone who cannot author', async () => {
      await render('/admin/courses/new'); await waitFor(() => expect(exportButton('Export course')).not.toBeNull());
      expect(exportButton('Export course')!.disabled).toBe(true);
      act(() => root.unmount()); root = createRoot(container);
      access.role = 'teacher'; access.memberships = [];
      await render('/admin/courses/course-1?tab=curriculum'); await waitFor(() => expect(exportButton('Export course')).not.toBeNull());
      expect(exportButton('Export course')!.disabled).toBe(true); expect(exportButton('Export course')!.title).toMatch(/Only someone who can edit/);
    });
  });
});
