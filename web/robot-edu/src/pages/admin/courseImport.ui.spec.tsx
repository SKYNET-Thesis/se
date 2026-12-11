// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminCourses } from './AdminCourses';
import { ApiError } from '../../lib/api';
import { checkPackageFile, importTargets, IMPORT_MAX_BYTES } from '../../lib/courseImport';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const waitFor = <T,>(callback: () => T) => vi.waitFor(callback, { timeout: 8000, interval: 25 });

const api = vi.hoisted(() => ({ courses: vi.fn(), previewCourseImport: vi.fn(), importCourse: vi.fn() }));
const access = vi.hoisted(() => ({ role: 'admin' as string, memberships: [] as Array<{ organizationId: string; status: string; permissionCodes: string[] }> }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual, catalogApi: { ...actual.catalogApi, courses: api.courses, previewCourseImport: api.previewCourseImport, importCourse: api.importCourse } };
});
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'admin-token', user: { email: 'admin@vista.io' } } }) }));
vi.mock('../../contexts/RoleContext', () => ({
  useRole: () => ({ role: access.role, loading: false, error: null, memberships: access.memberships }),
  useOptionalRole: () => ({ role: access.role, loading: false, error: null, memberships: access.memberships }),
}));
vi.mock('../../components/authoring/MediaAssetLibraryModal', () => ({ MediaAssetLibraryModal: () => null }));

const SUMMARY = { title: 'SO-101 Demo', description: 'Two levels.', modules: 4, sections: 20, activities: 20, assignments: 5, quizzes: 1, questions: 6, questionVersions: 6, blocklyPracticals: 2, pythonPracticals: 2, rubricCriteria: 17, resources: 1, unresolvedReferences: 0, warnings: 1 };
const VALID = { valid: true, problems: [], warnings: [{ code: 'MEDIA_NOT_IMPORTED', path: 'resources', message: 'Media files are not included and will not be imported.' }], summary: SUMMARY, duplicates: [], contentSha256: 'a'.repeat(64) };
const pkgFile = (content: unknown, name = 'p.json') => { const text = typeof content === 'string' ? content : JSON.stringify(content); return Object.assign(new File([text], name, { type: 'application/json' }), { text: async () => text }); };

describe('Course import (W8) — library', () => {
  it('checkPackageFile: empty, oversize, invalid JSON, not a package, a package', async () => {
    expect(await checkPackageFile({ size: 0, name: 'x', text: async () => '' })).toMatchObject({ ok: false, message: 'The file is empty.' });
    expect(await checkPackageFile({ size: IMPORT_MAX_BYTES + 1, name: 'x', text: async () => '' })).toMatchObject({ ok: false, message: expect.stringMatching(/larger than 1 MB/) });
    expect(await checkPackageFile(pkgFile('{nope'))).toMatchObject({ ok: false, message: 'The file is not valid JSON.' });
    expect(await checkPackageFile(pkgFile('[1]'))).toMatchObject({ ok: false });
    expect(await checkPackageFile(pkgFile({ format: 'other' }))).toMatchObject({ ok: false, message: expect.stringMatching(/not a VISTA course package/) });
    expect(await checkPackageFile(pkgFile({ format: 'vista-course-package' }))).toMatchObject({ ok: true });
  });
  it('importTargets: admin is global; others need learning.course.author', () => {
    expect(importTargets('admin', [])).toEqual({ global: true, schools: [] });
    expect(importTargets('teacher', [{ organizationId: 's1', roleCode: 'instructor', status: 'active', permissionCodes: ['learning.course.author'] }, { organizationId: 's2', roleCode: 'instructor', status: 'active', permissionCodes: [] }])).toEqual({ global: false, schools: ['s1'] });
  });
});

describe('Course import (W8) — dialog', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    Object.values(api).forEach((m) => m.mockReset());
    access.role = 'admin'; access.memberships = [];
    api.courses.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 100 });
    api.previewCourseImport.mockResolvedValue(VALID);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); document.body.innerHTML = ''; vi.restoreAllMocks(); });

  const render = async () => act(async () => {
    root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/admin/courses']}>
      <Routes><Route path="/admin/courses" element={<AdminCourses />} /><Route path="/admin/courses/:courseId" element={<p>Course Builder {location.search}</p>} /></Routes></MemoryRouter></QueryClientProvider>);
  });
  const q = (sel: string) => document.body.querySelector(sel) as HTMLElement | null;
  const button = (name: RegExp) => [...document.body.querySelectorAll('button')].find((b) => name.test(b.textContent ?? '')) as HTMLButtonElement | undefined;
  const open = async () => { await render(); await waitFor(() => expect(button(/Import Course/)).toBeTruthy()); await act(async () => { button(/Import Course/)!.click(); }); };
  const pick = async (file: File) => act(async () => { const input = q('input[type=file]') as HTMLInputElement; Object.defineProperty(input, 'files', { value: [file], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); await Promise.resolve(); });
  const tick = (el: HTMLElement) => act(async () => { el.click(); });

  it('shows Import Course as a secondary action beside the one primary Create Course; hidden without author permission', async () => {
    await render(); await waitFor(() => expect(button(/Import Course/)).toBeTruthy());
    expect(button(/Import Course/)!.classList.contains('bg-accent')).toBe(false); expect(button(/Create Course/)).toBeTruthy();
    act(() => root.unmount()); root = createRoot(container); access.role = 'teacher'; access.memberships = [{ organizationId: 's1', status: 'active', permissionCodes: [] }];
    await render(); await waitFor(() => expect(button(/Create Course/)).toBeTruthy()); expect(button(/Import Course/)).toBeUndefined();
  });

  it('rejects invalid JSON and non-package files on the client without calling the server', async () => {
    await open(); await pick(pkgFile('{oops'));
    expect(q('[role=alert]')?.textContent).toContain('not valid JSON'); expect(api.previewCourseImport).not.toHaveBeenCalled();
    await pick(pkgFile({ format: 'something' }));
    expect(q('[role=alert]')?.textContent).toContain('not a VISTA course package'); expect(button(/Import as draft/)!.disabled).toBe(true);
  });

  it('previews: counts, practical counts, warning list; Import stays disabled until the review is confirmed', async () => {
    await open(); await pick(pkgFile({ format: 'vista-course-package' }));
    await waitFor(() => expect(q('dl[aria-label="Package contents"]')).toBeTruthy());
    const text = q('dl[aria-label="Package contents"]')!.textContent!;
    for (const part of ['Modules4', 'Sections20', 'Questions6', 'Blockly practicals2', 'Python practicals2', 'Rubric criteria17', 'Resources1']) expect(text).toContain(part);
    expect(q('[aria-label=Warnings]')?.textContent).toContain('Media files are not included');
    expect(api.previewCourseImport).toHaveBeenCalledWith('admin-token', { package: { format: 'vista-course-package' } });
    expect(button(/Import as draft/)!.disabled).toBe(true);
    await tick(document.body.querySelector('input[type=checkbox]') as HTMLElement); expect(button(/Import as draft/)!.disabled).toBe(false);
    expect(api.importCourse).not.toHaveBeenCalled();
  });

  it('an invalid package lists its problems and offers no Import', async () => {
    api.previewCourseImport.mockResolvedValue({ valid: false, problems: ['Checksum does not match.'], warnings: [], summary: null, duplicates: [], contentSha256: null });
    await open(); await pick(pkgFile({ format: 'vista-course-package' }));
    await waitFor(() => expect(q('[role=alert]')?.textContent).toContain('Checksum does not match.'));
    expect(button(/Import as draft/)!.disabled).toBe(true); expect(document.body.querySelector('input[type=checkbox]')).toBeNull();
  });

  it('imports once (double click ignored), sends the previewed checksum, never publishes, then opens the Course Builder', async () => {
    let finish!: (v: unknown) => void;
    api.importCourse.mockReturnValue(new Promise((r) => { finish = r; }));
    await open(); await pick(pkgFile({ format: 'vista-course-package' }));
    await waitFor(() => expect(q('dl[aria-label="Package contents"]')).toBeTruthy());
    await tick(document.body.querySelector('input[type=checkbox]') as HTMLElement);
    await tick(button(/Import as draft/)!); await tick(button(/Import as draft/)!); await tick(button(/Import as draft/)!);
    expect(api.importCourse).toHaveBeenCalledTimes(1);
    expect(api.importCourse).toHaveBeenCalledWith('admin-token', { package: { format: 'vista-course-package' }, expectedSha256: 'a'.repeat(64) });
    await waitFor(() => expect(([...document.body.querySelectorAll('[role=dialog] button')] as HTMLButtonElement[]).find((b) => /Cancel/.test(b.textContent ?? ''))?.disabled).toBe(true));
    await act(async () => { finish({ courseId: 'new-course', title: 'SO-101 Demo', status: 'draft', summary: SUMMARY, warnings: [] }); });
    await waitFor(() => expect(container.textContent).toContain('Course Builder'));
  });

  it('shows a readable error, creates nothing, and lets the user retry', async () => {
    api.importCourse.mockRejectedValueOnce(new ApiError(409, 'The package is not the one that was previewed. Preview it again.', 'PACKAGE_CHANGED'));
    await open(); await pick(pkgFile({ format: 'vista-course-package' }));
    await waitFor(() => expect(q('dl[aria-label="Package contents"]')).toBeTruthy());
    await tick(document.body.querySelector('input[type=checkbox]') as HTMLElement); await tick(button(/Import as draft/)!);
    await waitFor(() => expect(q('[role=alert]')?.textContent).toContain('Preview it again.'));
    expect(q('[role=alert]')?.textContent).not.toMatch(/stack|TypeError|at \w+\(/);
    expect(button(/Import as draft/)!.disabled).toBe(false);
  });

  it('identical content already present needs an explicit extra confirmation; the copy is then sent as allowDuplicate and with an edited title', async () => {
    api.previewCourseImport.mockResolvedValue({ ...VALID, duplicates: [{ courseId: 'c9', title: 'SO-101 Demo', status: 'draft', sameContent: true }] });
    api.importCourse.mockResolvedValue({ courseId: 'c10', title: 'Copy', status: 'draft', summary: SUMMARY, warnings: [] });
    await open(); await pick(pkgFile({ format: 'vista-course-package' }));
    await waitFor(() => expect(q('dl[aria-label="Package contents"]')).toBeTruthy());
    const boxes = () => [...document.body.querySelectorAll('input[type=checkbox]')] as HTMLElement[];
    await tick(boxes()[1]!); expect(button(/Import as draft/)!.disabled).toBe(true);
    await tick(boxes()[0]!); expect(button(/Import as draft/)!.disabled).toBe(false);
    const title = [...document.body.querySelectorAll('input')].find((i) => i.value === 'SO-101 Demo') as HTMLInputElement;
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(title, 'Copy'); title.dispatchEvent(new Event('input', { bubbles: true })); });
    await tick(button(/Import as draft/)!);
    await waitFor(() => expect(api.importCourse).toHaveBeenCalledWith('admin-token', { package: { format: 'vista-course-package' }, expectedSha256: 'a'.repeat(64), title: 'Copy', allowDuplicate: true }));
  });

  it('a school author with several schools must choose one; the choice (not the file) is what is sent', async () => {
    access.role = 'teacher'; access.memberships = [{ organizationId: 's1', status: 'active', permissionCodes: ['learning.course.author'] }, { organizationId: 's2', status: 'active', permissionCodes: ['learning.course.author'] }];
    await open(); await pick(pkgFile({ format: 'vista-course-package' }));
    expect(api.previewCourseImport).not.toHaveBeenCalled();
    const select = q('select[aria-label="Target school"]') as HTMLSelectElement;
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!; set.call(select, 's2'); select.dispatchEvent(new Event('change', { bubbles: true })); });
    await waitFor(() => expect(api.previewCourseImport).toHaveBeenCalledWith('admin-token', { package: { format: 'vista-course-package' }, organizationId: 's2' }));
  });
});
