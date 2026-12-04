// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AdminCourses } from './AdminCourses';
import { ApiError } from '../../lib/api';

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

const api = vi.hoisted(() => ({
  courses: vi.fn(),
  createGlobalCourse: vi.fn(),
  updateGlobalCourse: vi.fn(),
  publishGlobalCourse: vi.fn(),
  archiveGlobalCourse: vi.fn(),
  preparePrerequisiteAssessment: vi.fn(),
  createCourseVersion: vi.fn(),
  courseArchiveOptions: vi.fn(),
  lessons: vi.fn(),
  sections: vi.fn(),
}));

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    catalogApi: {
      ...actual.catalogApi,
      courses: api.courses,
      createGlobalCourse: api.createGlobalCourse,
      updateGlobalCourse: api.updateGlobalCourse,
      publishGlobalCourse: api.publishGlobalCourse,
      archiveGlobalCourse: api.archiveGlobalCourse,
      preparePrerequisiteAssessment: api.preparePrerequisiteAssessment,
      createCourseVersion: api.createCourseVersion,
      courseArchiveOptions: api.courseArchiveOptions,
      lessons: api.lessons,
    },
    curriculumApi: {
      ...actual.curriculumApi,
      sections: api.sections,
    },
  };
});

vi.mock('../../contexts/SupabaseSessionContext', () => ({
  useSupabaseSession: () => ({
    session: { access_token: 'test-admin-token', user: { email: 'admin@vista.io' } },
  }),
}));

const mockCourses = [
  { id: 'course-1', title: 'Robotics Fundamentals', description: 'Intro to robotics', status: 'draft' },
  { id: 'course-2', title: 'Advanced Kinematics', description: 'Kinematics course', status: 'published' },
  { id: 'course-3', title: 'Legacy Controls', description: 'Old control systems', status: 'archived' },
];

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe('AdminCourses', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    Object.values(api).forEach((mock) => (mock as ReturnType<typeof vi.fn>).mockReset());
    api.courses.mockResolvedValue({ items: mockCourses, total: 3, page: 1, pageSize: 100 });
    api.courseArchiveOptions.mockResolvedValue({ hasReferences: false });
    api.lessons.mockResolvedValue([]);
    api.sections.mockResolvedValue([]);

    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={['/admin/courses']}>
            <AdminCourses />
            <LocationProbe />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await tick();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  it('renders Course Management header and Create Course action', () => {
    expect(container.textContent).toContain('Course Management');
    expect(container.textContent).toContain('Manage courses and curriculum across the VISTA platform.');
    const createBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.toLowerCase().includes('create course'),
    );
    expect(createBtn).toBeDefined();
  });

  it('renders summary statistics cards derived from API data', () => {
    const text = container.textContent || '';
    expect(text).toContain('Total Courses');
    expect(text).toContain('3');
    expect(text).toContain('Published');
    expect(text).toContain('1');
    expect(text).toContain('Draft');
    expect(text).toContain('Archived');
  });

  it('renders a management table with Course, Description, Status, and Actions', () => {
    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(container.textContent).toContain('Robotics Fundamentals');
    expect(container.textContent).toContain('draft');
    expect(container.textContent).toContain('Advanced Kinematics');
    expect(container.textContent).toContain('published');
    expect(container.textContent).toContain('Legacy Controls');
    expect(container.textContent).toContain('archived');
  });

  it('filters courses by title via the search input', async () => {
    const searchInput = container.querySelector('input[aria-label="Search courses"]') as HTMLInputElement;
    expect(searchInput).not.toBeNull();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(searchInput, 'Kinematics');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await tick();

    expect(container.textContent).toContain('Advanced Kinematics');
    expect(container.textContent).not.toContain('Robotics Fundamentals');
    expect(container.textContent).not.toContain('Legacy Controls');
  });

  it('filters courses by status', async () => {
    const statusSelect = container.querySelector('select[aria-label="Filter by status"]') as HTMLSelectElement;
    expect(statusSelect).not.toBeNull();

    await act(async () => {
      statusSelect.value = 'draft';
      statusSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await tick();

    expect(container.textContent).toContain('Robotics Fundamentals');
    expect(container.textContent).not.toContain('Advanced Kinematics');
    expect(container.textContent).not.toContain('Legacy Controls');
  });

  const location = () => container.querySelector('[data-testid="location"]')?.textContent;
  const buttonByText = (text: string, index = 0) =>
    Array.from(container.querySelectorAll('button')).filter((b) => b.textContent === text)[index] as HTMLButtonElement;
  const archiveDialog = () => document.querySelector('[role="dialog"]');
  const dialogButton = (text: string) => [...(archiveDialog()?.querySelectorAll('button') ?? [])]
    .find((button) => button.textContent?.trim() === text);

  it('requires confirmation before archiving and lets the admin cancel', async () => {
    await act(async () => { buttonByText('Archive', 1).click(); });
    expect(archiveDialog()?.textContent).toContain('Advanced Kinematics');
    expect(api.archiveGlobalCourse).not.toHaveBeenCalled();
    await act(async () => { dialogButton('Cancel')?.click(); });
    expect(api.archiveGlobalCourse).not.toHaveBeenCalled();

    api.archiveGlobalCourse.mockResolvedValue({ ...mockCourses[1], status: 'archived' });
    await act(async () => { buttonByText('Archive', 1).click(); });
    await tick();
    await act(async () => { dialogButton('Archive course')?.click(); });
    await tick();
    expect(api.archiveGlobalCourse.mock.calls).toEqual([['course-2', 'test-admin-token']]);
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Course archived successfully.');
  });

  it.each([
    'This course is a prerequisite of "Robot Vision". Remove it from their prerequisites first.',
    'This course still has active delivery. Archive classrooms and deactivate offerings before archiving it.',
  ])('shows the archive rejection in the confirmation dialog: %s', async (reason) => {
    api.archiveGlobalCourse.mockRejectedValue(new Error(reason));
    await act(async () => { buttonByText('Archive', 1).click(); });
    await tick();
    expect(api.archiveGlobalCourse).not.toHaveBeenCalled();
    await act(async () => { dialogButton('Archive course')?.click(); });
    await tick();
    expect(archiveDialog()?.querySelector('[role="alert"]')?.textContent).toBe(reason);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(dialogButton('Create replacement assessment')).toBeUndefined();
  });

  it('opens the replacement quiz authoring flow when a prerequisite blocks archival', async () => {
    api.archiveGlobalCourse.mockRejectedValue(new ApiError(409, 'Another course requires this prerequisite.', 'COURSE_ARCHIVE_PREREQUISITE'));
    api.preparePrerequisiteAssessment.mockResolvedValue({ id: 'replacement-1' });
    await act(async () => { buttonByText('Archive', 1).click(); });
    await tick();
    await act(async () => { dialogButton('Archive course')?.click(); });
    await tick();
    expect(dialogButton('Create replacement assessment')).toBeDefined();
    await act(async () => { dialogButton('Create replacement assessment')?.click(); });
    await tick();
    expect(api.preparePrerequisiteAssessment.mock.calls).toEqual([['course-2', 'test-admin-token']]);
    expect(location()).toBe('/admin/courses/replacement-1?tab=curriculum');
  });

  it.each([
    ['Remove from prerequisites', 'Remove and archive', 'remove'],
    ['Use latest published replacement', 'Replace and archive', 'replace'],
  ])('confirms the prerequisite change before archiving via %s', async (choice, confirmation, mode) => {
    api.courseArchiveOptions.mockResolvedValue({ hasReferences: true });
    api.archiveGlobalCourse.mockResolvedValueOnce({ ...mockCourses[1], status: 'archived' });
    await act(async () => { buttonByText('Archive', 1).click(); });
    await tick();
    await act(async () => { dialogButton(choice)?.click(); });
    expect(api.archiveGlobalCourse).not.toHaveBeenCalled();
    await act(async () => { dialogButton(confirmation)?.click(); });
    await tick();
    expect(api.archiveGlobalCourse).toHaveBeenLastCalledWith('course-2', 'test-admin-token', mode);
  });

  it('opens a replacement course draft in the Course Builder', async () => {
    api.courseArchiveOptions.mockResolvedValue({ hasReferences: true });
    api.createCourseVersion.mockResolvedValue({ id: 'course-v2' });
    await act(async () => { buttonByText('Archive', 1).click(); });
    await tick();
    await act(async () => { dialogButton('Create replacement course')?.click(); });
    await tick();
    expect(api.createCourseVersion).toHaveBeenCalledWith('course-2', 'test-admin-token');
    expect(location()).toBe('/admin/courses/course-v2?tab=curriculum');
  });

  it('Create Course navigates to the full-page Course Builder and never opens a modal', async () => {
    await act(async () => { buttonByText('Create Course').click(); });
    expect(location()).toBe('/admin/courses/new');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(api.createGlobalCourse).not.toHaveBeenCalled(); // nothing is created until the builder submits a valid draft
  });

  it('Manage curriculum opens the Course Builder on the Curriculum tab', async () => {
    expect(Array.from(container.querySelectorAll('button')).filter((b) => b.textContent === 'Manage curriculum').length).toBe(3);
    await act(async () => { buttonByText('Manage curriculum', 0).click(); });
    expect(location()).toBe('/admin/courses/course-1?tab=curriculum');
  });

  it('Edit details opens the same Course Builder on the Course Details tab', async () => {
    await act(async () => { buttonByText('Edit details', 1).click(); });
    expect(location()).toBe('/admin/courses/course-2?tab=details');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('no longer embeds a curriculum editor or create/edit dialogs in the list page', () => {
    expect(container.querySelector('[aria-label="Canonical curriculum editor"]')).toBeNull();
    expect(container.textContent).not.toContain('Canonical Curriculum');
  });

  it('does NOT contain student-specific elements', () => {
    const text = container.textContent || '';
    expect(text).not.toContain('Teacher assigned');
    expect(text).not.toContain('How course access works');
    expect(text).not.toContain('Keep going');
    expect(text).not.toContain('courses available to you');
    expect(text).not.toContain('Learning updates');
  });
});
