// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminCourses } from './AdminCourses';
import { ApiError } from '../../lib/api';
import { checkTemplateFile, importFileKind, IMPORT_MAX_BYTES, TEMPLATE_FILENAME } from '../../lib/courseImport';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const waitFor = <T,>(callback: () => T) => vi.waitFor(callback, { timeout: 8000, interval: 25 });

const api = vi.hoisted(() => ({ courses: vi.fn(), previewCourseImport: vi.fn(), importCourse: vi.fn(), convertCourseTemplate: vi.fn(), downloadCourseTemplate: vi.fn(), saveBlob: vi.fn() }));
const access = vi.hoisted(() => ({ role: 'admin' as string, memberships: [] as Array<{ organizationId: string; status: string; permissionCodes: string[] }> }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual, catalogApi: { ...actual.catalogApi, courses: api.courses, previewCourseImport: api.previewCourseImport, importCourse: api.importCourse, convertCourseTemplate: api.convertCourseTemplate, downloadCourseTemplate: api.downloadCourseTemplate } };
});
vi.mock('../../lib/courseExport', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/courseExport')>()), saveBlob: api.saveBlob }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'admin-token', user: { email: 'admin@vista.io' } } }) }));
vi.mock('../../contexts/RoleContext', () => ({
  useRole: () => ({ role: access.role, loading: false, error: null, memberships: access.memberships }),
  useOptionalRole: () => ({ role: access.role, loading: false, error: null, memberships: access.memberships }),
}));
vi.mock('../../components/authoring/MediaAssetLibraryModal', () => ({ MediaAssetLibraryModal: () => null }));

const SUMMARY = { title: 'Robot Arm Basics', description: 'Example.', modules: 2, sections: 3, activities: 4, assignments: 3, quizzes: 1, questions: 2, questionVersions: 3, blocklyPracticals: 1, pythonPracticals: 1, rubricCriteria: 3, resources: 1, unresolvedReferences: 0, warnings: 1 };
const VALID = { valid: true, problems: [], warnings: [{ code: 'MEDIA_NOT_IMPORTED', path: 'resources', message: 'Media files are not included and will not be imported.' }], summary: SUMMARY, duplicates: [], contentSha256: 'b'.repeat(64) };
const PKG = { format: 'vista-course-package', formatVersion: '1.0', contentSha256: 'b'.repeat(64) };
const OK = { ok: true, issues: [], warnings: [{ at: 'Resources', sheet: 'Resources', cell: null, message: '1 resource(s) are recorded only.' }], truncated: false, package: PKG, analysisWarnings: [] };
const xlsx = (name = 'course.xlsx', size = 5000) => { const f = new File(['x'], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }); Object.defineProperty(f, 'size', { value: size }); return f; };

describe('Course Template — library', () => {
  it('knows the template file name, the kind of file picked and the size limit', () => {
    expect(TEMPLATE_FILENAME).toBe('vista-course-template-v1.xlsx');
    expect(importFileKind('Course.XLSX')).toBe('xlsx'); expect(importFileKind('p.json')).toBe('json'); expect(importFileKind('q.csv')).toBeNull(); expect(importFileKind('xlsx')).toBeNull();
    expect(checkTemplateFile({ size: 0, name: 'a.xlsx' })).toMatchObject({ ok: false, message: 'The file is empty.' });
    expect(checkTemplateFile({ size: IMPORT_MAX_BYTES + 1, name: 'a.xlsx' })).toMatchObject({ ok: false, message: expect.stringMatching(/larger than 1 MB/) });
    expect(checkTemplateFile({ size: 10, name: 'a.xlsx' })).toEqual({ ok: true });
  });
});

describe('Course Template — Course Management and import dialog', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    Object.values(api).forEach((m) => m.mockReset());
    access.role = 'admin'; access.memberships = [];
    api.courses.mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 100 });
    api.previewCourseImport.mockResolvedValue(VALID); api.convertCourseTemplate.mockResolvedValue(OK);
    api.downloadCourseTemplate.mockResolvedValue({ fileName: 'vista-course-template-v1.xlsx', blob: new Blob(['PK']) });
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

  it('keeps ONE primary action: Download Course Template lives in a secondary menu and downloads the file', async () => {
    await render(); await waitFor(() => expect(button(/Create Course/)).toBeTruthy());
    const primaries = [...button(/Create Course/)!.parentElement!.querySelectorAll('button')].filter((b) => b.classList.contains('bg-accent'));
    expect(primaries.map((b) => b.textContent?.trim())).toEqual(['Create Course']);
    expect(button(/Download Course Template/)).toBeUndefined(); // hidden inside the menu until opened
    await tick(q('button[aria-label="More course actions"]')!);
    const item = [...document.body.querySelectorAll('[role=menuitem]')].find((i) => /Download Course Template/.test(i.textContent ?? '')) as HTMLElement;
    expect(item).toBeTruthy(); await tick(item);
    await waitFor(() => expect(api.downloadCourseTemplate).toHaveBeenCalledWith('admin-token'));
    await waitFor(() => expect(api.saveBlob).toHaveBeenCalledTimes(1));
    expect(api.saveBlob.mock.calls[0]![1]).toBe('vista-course-template-v1.xlsx');
    await waitFor(() => expect(container.textContent).toContain('vista-course-template-v1.xlsx downloaded'));
  });

  it('hides the template menu from someone who may not import', async () => {
    access.role = 'teacher'; access.memberships = [{ organizationId: 's1', status: 'active', permissionCodes: [] }];
    await render(); await waitFor(() => expect(button(/Create Course/)).toBeTruthy());
    expect(q('button[aria-label="More course actions"]')).toBeNull(); expect(button(/Import Course/)).toBeUndefined();
  });

  it('shows a download error without a stack trace', async () => {
    api.downloadCourseTemplate.mockRejectedValue(new ApiError(403, 'You do not have permission to import courses here.', 'FORBIDDEN'));
    await render(); await waitFor(() => expect(button(/Create Course/)).toBeTruthy());
    await tick(q('button[aria-label="More course actions"]')!);
    await tick([...document.body.querySelectorAll('[role=menuitem]')][0] as HTMLElement);
    await waitFor(() => expect(container.textContent).toContain('permission to import courses'));
    expect(container.textContent).not.toMatch(/TypeError|at \w+\(/);
  });

  it('the dialog offers the template download too', async () => {
    await open(); await tick(button(/Download Course Template/)!);
    await waitFor(() => expect(api.saveBlob).toHaveBeenCalledTimes(1)); expect(q('[role=dialog]')!.textContent).toContain('vista-course-template-v1.xlsx downloaded.');
  });

  it('XLSX: the file is sent to the server, the returned package goes through the SAME preview and import, and the Course Builder opens', async () => {
    api.importCourse.mockResolvedValue({ courseId: 'new-1', title: 'Robot Arm Basics', status: 'draft', summary: SUMMARY, warnings: [] });
    await open(); const file = xlsx(); await pick(file);
    expect(api.convertCourseTemplate).toHaveBeenCalledWith('admin-token', file, undefined);
    await waitFor(() => expect(q('dl[aria-label="Package contents"]')).toBeTruthy());
    expect(api.previewCourseImport).toHaveBeenCalledWith('admin-token', { package: PKG });
    const text = q('dl[aria-label="Package contents"]')!.textContent!;
    for (const part of ['Modules2', 'Sections3', 'Activities4', 'Assignments3', 'Quizzes1', 'Questions2', 'Blockly practicals1', 'Python practicals1', 'Rubric criteria3', 'Resources1']) expect(text).toContain(part);
    const warnings = q('[aria-label=Warnings]')!.textContent!; expect(warnings).toContain('Resources — 1 resource(s) are recorded only.'); expect(warnings).toContain('Media files are not included');
    expect(button(/Import as draft/)!.disabled).toBe(true);
    await tick(document.body.querySelector('input[type=checkbox]') as HTMLElement); const importButton = button(/Import as draft/)!; await tick(importButton); await tick(importButton); await tick(importButton);
    expect(api.importCourse).toHaveBeenCalledTimes(1);
    expect(api.importCourse).toHaveBeenCalledWith('admin-token', { package: PKG, expectedSha256: 'b'.repeat(64) });
    await waitFor(() => expect(container.textContent).toContain('Course Builder'));
  });

  it('XLSX: shows a loading state while the workbook is read', async () => {
    let finish!: (v: unknown) => void; api.convertCourseTemplate.mockReturnValue(new Promise((r) => { finish = r; }));
    await open(); await pick(xlsx('c.xlsx'));
    await waitFor(() => expect(q('[role=dialog] [role=status]')?.textContent).toContain('Reading c.xlsx'));
    expect(api.previewCourseImport).not.toHaveBeenCalled();
    await act(async () => { finish(OK); }); await waitFor(() => expect(q('dl[aria-label="Package contents"]')).toBeTruthy());
  });

  it('XLSX: an invalid workbook lists every problem as Sheet!Cell, calls no preview and offers no Import', async () => {
    api.convertCourseTemplate.mockResolvedValue({ ok: false, issues: [
      { at: 'Modules!C7', sheet: 'Modules', cell: 'C7', message: 'Title is required.' }, { at: 'Activities!E12', sheet: 'Activities', cell: 'E12', message: 'Type "x" is not supported.' },
      { at: 'Quiz Questions!C8', sheet: 'Quiz Questions', cell: 'C8', message: 'Question version "QV02" was not found.' }, { at: 'Practical!E5', sheet: 'Practical', cell: 'E5', message: 'Invalid Blockly workspace: x' }], warnings: [], truncated: false, package: null, analysisWarnings: [] });
    await open(); await pick(xlsx());
    await waitFor(() => expect(q('[aria-label="Template problems"]')).toBeTruthy());
    const text = q('[aria-label="Template problems"]')!.textContent!;
    for (const part of ['Modules!C7 — Title is required.', 'Activities!E12', 'Quiz Questions!C8 — Question version "QV02" was not found.', 'Practical!E5 — Invalid Blockly workspace']) expect(text).toContain(part);
    expect(api.previewCourseImport).not.toHaveBeenCalled(); expect(document.body.querySelector('input[type=checkbox]')).toBeNull(); expect(button(/Import as draft/)!.disabled).toBe(true);
    // fixing the file and choosing it again recovers
    api.convertCourseTemplate.mockResolvedValue(OK); await pick(xlsx('fixed.xlsx'));
    await waitFor(() => expect(q('dl[aria-label="Package contents"]')).toBeTruthy()); expect(q('[aria-label="Template problems"]')).toBeNull();
  });

  it('XLSX: a server error (for example 403 or 413) is readable and creates nothing', async () => {
    api.convertCourseTemplate.mockRejectedValue(new ApiError(413, 'The file is too large.', 'PAYLOAD_TOO_LARGE'));
    await open(); await pick(xlsx());
    await waitFor(() => expect(q('[role=alert]')?.textContent).toContain('too large')); expect(api.importCourse).not.toHaveBeenCalled(); expect(button(/Import as draft/)!.disabled).toBe(true);
  });

  it('refuses an empty or oversized workbook and an unknown extension before any request', async () => {
    await open(); await pick(xlsx('big.xlsx', IMPORT_MAX_BYTES + 1));
    expect(q('[role=alert]')?.textContent).toContain('larger than 1 MB'); await pick(xlsx('empty.xlsx', 0)); expect(q('[role=alert]')?.textContent).toContain('empty');
    await pick(xlsx('questions.csv')); expect(q('[role=alert]')?.textContent).toContain('.json course package or a filled .xlsx');
    expect(api.convertCourseTemplate).not.toHaveBeenCalled(); expect(api.previewCourseImport).not.toHaveBeenCalled();
  });

  it('XLSX duplicates need the explicit extra confirmation, exactly like JSON', async () => {
    api.previewCourseImport.mockResolvedValue({ ...VALID, duplicates: [{ courseId: 'c9', title: 'Robot Arm Basics', status: 'draft', sameContent: true }] });
    api.importCourse.mockResolvedValue({ courseId: 'c10', title: 'Robot Arm Basics', status: 'draft', summary: SUMMARY, warnings: [] });
    await open(); await pick(xlsx()); await waitFor(() => expect(q('dl[aria-label="Package contents"]')).toBeTruthy());
    const boxes = () => [...document.body.querySelectorAll('input[type=checkbox]')] as HTMLElement[];
    await tick(boxes()[1]!); expect(button(/Import as draft/)!.disabled).toBe(true);
    await tick(boxes()[0]!); await tick(button(/Import as draft/)!);
    await waitFor(() => expect(api.importCourse).toHaveBeenCalledWith('admin-token', { package: PKG, expectedSha256: 'b'.repeat(64), allowDuplicate: true }));
  });

  it('a school author with several schools chooses first; the workbook is read for that school', async () => {
    access.role = 'teacher'; access.memberships = [{ organizationId: 's1', status: 'active', permissionCodes: ['learning.course.author'] }, { organizationId: 's2', status: 'active', permissionCodes: ['learning.course.author'] }];
    await open(); const file = xlsx(); await pick(file);
    expect(api.convertCourseTemplate).not.toHaveBeenCalled();
    const select = q('select[aria-label="Target school"]') as HTMLSelectElement;
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!; set.call(select, 's2'); select.dispatchEvent(new Event('change', { bubbles: true })); });
    await waitFor(() => expect(api.convertCourseTemplate).toHaveBeenCalledWith('admin-token', file, 's2'));
    await waitFor(() => expect(api.previewCourseImport).toHaveBeenCalledWith('admin-token', { package: PKG, organizationId: 's2' }));
  });

  it('JSON import is unchanged: it goes straight to the preview, never through the workbook endpoint', async () => {
    await open(); const text = JSON.stringify({ format: 'vista-course-package' });
    await pick(Object.assign(new File([text], 'p.json', { type: 'application/json' }), { text: async () => text }));
    await waitFor(() => expect(q('dl[aria-label="Package contents"]')).toBeTruthy());
    expect(api.convertCourseTemplate).not.toHaveBeenCalled(); expect(api.previewCourseImport).toHaveBeenCalledWith('admin-token', { package: { format: 'vista-course-package' } });
  });
});
