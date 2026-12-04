// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { LessonActivitySections } from './LessonActivitySections';
import { buildLessonActivitySections } from './lessonActivities';
import type { LessonDetailResponse } from '../../lib/api';

vi.mock('./useActivityProgress', () => ({ useActivityProgress: () => ({ data: { courseId: 'c', activities: [] }, canVerify: true, isPending: false, isError: false, refetch: vi.fn() }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = { id: 'm1', ordinal: 1, title: 'LEARN module 1', status: 'available' as const };

describe('activities of an instructor-authored course', () => {
  it.each([1, 2, 3, 4, 5, 6])('invents nothing for module %i when there are no published activities', (ordinal) => {
    expect(buildLessonActivitySections({ ...summary, ordinal })).toEqual([]);                              // summary, not loaded
    expect(buildLessonActivitySections({ ...summary, ordinal, sectionSource: 'database' })).toEqual([]);   // loaded, nothing published
  });

  it('keeps the generated outline only for the built-in course', () => {
    expect(buildLessonActivitySections({ ...summary, sectionSource: 'legacy' })[0].title).toBe('Robot Fundamentals');
    expect(buildLessonActivitySections({ ...summary, builtInContent: true })[0].title).toBe('Robot Fundamentals');
  });

  it.each([
    ['database' as const, 'No activities have been published in this module yet.'],
    [undefined, 'Activities could not be loaded.'],
  ])('shows an honest empty state (source %s)', async (sectionSource, message) => {
    const host = document.createElement('div'); const root = createRoot(host);
    const lesson = { ...summary, course_id: 'c', sectionSource, content: {} } as unknown as LessonDetailResponse;
    await act(async () => { root.render(<MemoryRouter><LessonActivitySections lesson={lesson} /></MemoryRouter>); });
    expect(host.textContent).toContain(message);
    expect(host.textContent).not.toContain('Practice Quiz');
    act(() => root.unmount());
  });
});
