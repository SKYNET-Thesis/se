// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogApi, ApiError } from './api';
import { canExportCourses, saveBlob } from './courseExport';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const respond = (status: number, body: string, headers: Record<string, string> = {}) => new Response(body, { status, headers });

describe('catalogApi.exportCourse', () => {
  it('reads the package and the server file name, with a bearer token and no caching', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(200, '{"format":"vista-course-package"}', { 'Content-Disposition': 'attachment; filename="vista-course-x-20261210.json"' }));
    vi.stubGlobal('fetch', fetchMock);
    const { fileName, blob } = await catalogApi.exportCourse('c 1', 'tok');
    expect(fileName).toBe('vista-course-x-20261210.json');
    expect(await blob.text()).toBe('{"format":"vista-course-package"}');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/admin\/courses\/c%201\/export$/);
    expect(init).toMatchObject({ cache: 'no-store', headers: { Authorization: 'Bearer tok' } }); expect(init.method).toBeUndefined(); // a plain GET
  });
  it('falls back to a generic name and ignores an unsafe one', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(respond(200, '{}')).mockResolvedValueOnce(respond(200, '{}', { 'Content-Disposition': 'attachment; filename="../../etc/passwd"' })));
    expect((await catalogApi.exportCourse('c', 't')).fileName).toBe('vista-course.json');
    expect((await catalogApi.exportCourse('c', 't')).fileName).toBe('vista-course.json');
  });
  it('turns a refusal into the ApiError message and never returns a file', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond(404, JSON.stringify({ message: 'Course was not found.' }))));
    await expect(catalogApi.exportCourse('c', 't')).rejects.toMatchObject({ status: 404, message: 'Course was not found.' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond(422, JSON.stringify({ code: 'COURSE_EXPORT_INVALID', message: 'The course cannot be exported as a complete, safe package.' }))));
    await expect(catalogApi.exportCourse('c', 't')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('canExportCourses', () => {
  const m = (permissionCodes: string[], status = 'active', organizationId = 'o1') => [{ organizationId, roleCode: 'instructor', status, permissionCodes }];
  it('allows a System Administrator everywhere and an author only in the school that owns the course', () => {
    expect(canExportCourses('admin', [], null)).toBe(true);
    expect(canExportCourses('teacher', m(['learning.course.author']), 'o1')).toBe(true);
    expect(canExportCourses('school_admin', m(['learning.course.author']), 'o1')).toBe(true);
    expect(canExportCourses('teacher', m(['learning.course.author']), 'o2')).toBe(false);
    expect(canExportCourses('teacher', m(['learning.course.author']), null)).toBe(false);
  });
  it('never carries a permission from one membership into another', () => {
    const two = [...m(['learning.course.author'], 'active', 'o1'), ...m(['learning.classroom.manage'], 'active', 'o2')];
    expect(canExportCourses('teacher', two, 'o1')).toBe(true);
    expect(canExportCourses('teacher', two, 'o2')).toBe(false);
  });
  it('refuses a missing permission, a suspended membership, a student and nobody', () => {
    expect(canExportCourses('teacher', m(['learning.classroom.manage']), 'o1')).toBe(false);
    expect(canExportCourses('teacher', m(['learning.course.author'], 'suspended'), 'o1')).toBe(false);
    expect(canExportCourses('student', [], 'o1')).toBe(false);
    expect(canExportCourses(null, [], 'o1')).toBe(false);
  });
});

describe('saveBlob', () => {
  it('downloads through a temporary link and cleans up after itself', () => {
    vi.useFakeTimers();
    URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    saveBlob(new Blob(['{}']), 'a.json');
    expect(names).toEqual(['a.json']); expect(document.querySelector('a[download]')).toBeNull();
    vi.advanceTimersByTime(1000); expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x'); vi.useRealTimers();
  });
});
