// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityReader } from './ActivityReader';

const mocks = vi.hoisted(() => ({ lesson: null as unknown, path: null as unknown, fetch: vi.fn() }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({ isLoading: false, data: queryKey[0] === 'course-learning-shell' ? mocks.path : mocks.lesson }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn(), fetchQuery: mocks.fetch }),
}));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'token', user: { id: 'student' } }, sessionRevision: 1 }) }));
vi.mock('../components/learning/CourseLearningShell', () => ({ CourseLearningShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('../components/learning/useActivityProgress', () => ({ useActivityProgress: () => ({ data: { courseId: 'course-1', activities: [] } }) }));

const delivery = (n: 1 | 2, over: Record<string, unknown> = {}) => ({
  id: `copy-${n}`, templateId: `template-${n}`, classroomAssignmentId: `ca-${n}`, title: `Blockly ${n}`, instructions: 'go', allowedBlocks: [], language: 'blockly', constraints: { language: 'blockly' },
  maxAttempts: 3, submittedCount: 0, attemptsLeft: 3, activeAttempt: null, latestAttempt: null, pendingReview: false, completed: false, completedAt: null, result: null, ...over,
});
const handedIn = (released: boolean) => ({ id: 'at-1', status: 'submitted', submittedAt: '2026-12-10T03:00:00Z', released, score: null });
const activity = (n: number) => ({ id: `act-${n}`, title: `Practice ${n}`, type: 'guided_practice', ordinal: n, required: true, content_ref: { kind: 'assignment', id: `template-${n}` } });
const lesson = (assignments: unknown[], headline = assignments[assignments.length - 1], activities = [activity(1), activity(2)]) => ({
  id: 'm1', course_id: 'course-1', course_title: 'Course', title: 'Module 1', ordinal: 1, sectionSource: 'database', status: 'current', progressPercent: 0, lockReason: null, prerequisites: [],
  content: { version: 1, summary: 's', learningObjectives: [], conceptSections: [], robotConcept: '', taskPreview: '', estimatedMinutes: 10, safetyNotes: [], completionCriteria: '' },
  databaseSections: [{ id: 's', title: 'Section', ordinal: 1, activities }],
  assignment: headline ?? null, activeAttempt: null, priorAttempt: null, assignments, created_at: '',
});

let where = '';
function Probe() { const l = useLocation(); where = l.pathname + l.search; return null; }

describe('ActivityReader practice per activity', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); mocks.path = { lessons: [] }; });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const open = async (activityId = 'act-1') => {
    await act(async () => {
      root.render(<MemoryRouter initialEntries={[`/courses/course-1/lessons/m1/activities/${activityId}`]}><Routes>
        <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} /><Route path="*" element={null} />
      </Routes><Probe /></MemoryRouter>);
    });
  };
  const button = (label: string) => Array.from(container.querySelectorAll('button, a')).find((b) => b.textContent?.startsWith(label)) as HTMLButtonElement | undefined;
  const buttons = () => Array.from(container.querySelectorAll('[data-testid="practice-status"] button, [data-testid="practice-status"] a')).map((b) => b.textContent);
  const status = () => container.querySelector('[data-testid="practice-status"]')?.textContent ?? '';

  it.each([1, 2] as const)('Blockly %i opens its own delivery, not the module headline', async (n) => {
    mocks.lesson = lesson([delivery(1), delivery(2)], delivery(n === 1 ? 2 : 1));
    await open(`act-${n}`);
    await act(async () => { button('Open Coding Studio')!.click(); });
    expect(where).toBe(`/blockly-lab?assignment=ca-${n}`);
  });

  it('an unmatched activity in a module with two practices is "not assigned" and never borrows the other one', async () => {
    mocks.lesson = lesson([delivery(2), delivery(1, { id: 'other', templateId: 'other-template' })]);
    await open('act-1');
    await act(async () => { button('Open practice workspace')!.click(); });
    expect(container.textContent).toContain('Your instructor has not assigned this practice to your class yet.');
    expect(where).toBe('/courses/course-1/lessons/m1/activities/act-1');
  });

  it('a module with a single practice still uses it when the reference does not match (older courses)', async () => {
    mocks.lesson = lesson([delivery(1, { id: 'legacy', templateId: null })]);
    await open('act-1');
    await act(async () => { button('Open Coding Studio')!.click(); });
    expect(where).toBe('/blockly-lab?assignment=ca-1');
  });

  it('nothing handed in: only the start button', async () => {
    mocks.lesson = lesson([delivery(1), delivery(2)]);
    await open();
    expect(status()).toBe('');
    expect(button('Open Coding Studio')).toBeDefined();
  });

  it('waiting for the instructor: view the submission or practice again', async () => {
    mocks.lesson = lesson([delivery(1, { pendingReview: true, latestAttempt: handedIn(false), submittedCount: 1, attemptsLeft: 2 })]);
    await open();
    expect(status()).toContain('Awaiting evaluation');
    expect(status()).toContain('Submitted');
    expect(buttons()).toEqual(['View submission', 'Practice again']);
    await act(async () => { button('View submission')!.click(); });
    expect(where).toBe('/my-learning/ca-1');
  });

  const done = { completed: true, completedAt: '2026-12-11T03:00:00Z', latestAttempt: handedIn(true), submittedCount: 1 };

  it('completed with attempts left: auto-graded score and "Re-attempt (x of n left)", which opens the Lab', async () => {
    mocks.lesson = lesson([delivery(1, { ...done, attemptsLeft: 2, result: { attemptId: 'at-1', percent: 100, points: null, maxPoints: null, autoGraded: true } })]);
    await open();
    expect(status()).toContain('Completed');
    expect(status()).toContain('Auto-graded 100%');
    expect(buttons()).toEqual(['View submission', 'Re-attempt (2 of 3 left)']);
    await act(async () => { button('Re-attempt')!.click(); });
    expect(where).toBe('/blockly-lab?assignment=ca-1');
  });

  it('completed with no attempt left: released points and a practice-only note', async () => {
    mocks.lesson = lesson([delivery(1, { ...done, attemptsLeft: 0, submittedCount: 3, result: { attemptId: 'at-1', percent: 80, points: 8, maxPoints: 10, autoGraded: false } })]);
    await open();
    expect(status()).toContain('Score 8/10');
    expect(buttons()).toEqual(['View submission', 'Practice again']);
    expect(status()).toContain('No submissions left – practice runs are not submitted.');
  });

  it('released under the pass score with attempts left: re-attempt comes first', async () => {
    mocks.lesson = lesson([delivery(1, { latestAttempt: handedIn(true), submittedCount: 1, attemptsLeft: 2, result: { attemptId: 'at-1', percent: 40, points: 4, maxPoints: 10, autoGraded: false } })]);
    await open();
    expect(status()).toContain('Not passed');
    expect(status()).toContain('Score 4/10');
    expect(buttons()).toEqual(['Re-attempt (2 of 3 left)', 'View submission']);
  });

  it('says why "Next item" is disabled while the next module is locked', async () => {
    mocks.lesson = lesson([delivery(1), delivery(2)]);
    mocks.path = { lessons: [{ id: 'm1', status: 'current' }, { id: 'm2', status: 'locked' }] };
    await open('act-2');
    expect(button('Next item')!.disabled).toBe(true);
    expect(container.textContent).toContain('Complete this module to unlock the next one.');
    await act(async () => { button('← Previous')!.click(); });
    expect(container.textContent).not.toContain('Complete this module to unlock the next one.');
  });

  const path = (...statuses: string[]) => ({ lessons: statuses.map((status, i) => ({ id: `m${i + 1}`, status })) });

  it('at the end of a module, "Next module" opens the first activity of the next one', async () => {
    mocks.lesson = lesson([delivery(1), delivery(2)]);
    mocks.path = path('completed', 'current');
    mocks.fetch.mockResolvedValue({ ...lesson([], null as never, [activity(7), activity(8)]), id: 'm2' });
    await open('act-2');
    expect(button('Next item')).toBeUndefined();
    await act(async () => { button('Next module')!.click(); });
    expect(where).toBe('/courses/course-1/lessons/m2/activities/act-7');
  });

  it('falls back to the module page when its activities cannot be read', async () => {
    mocks.lesson = lesson([delivery(1), delivery(2)]);
    mocks.path = path('completed', 'current');
    mocks.fetch.mockRejectedValue(new Error('offline'));
    await open('act-2');
    await act(async () => { button('Next module')!.click(); });
    expect(where).toBe('/courses/course-1/lessons/m2');
  });

  it('inside a module it is still "Next item"', async () => {
    mocks.lesson = lesson([delivery(1), delivery(2)]);
    mocks.path = path('current', 'current');
    await open('act-1');
    expect(button('Next module')).toBeUndefined();
    await act(async () => { button('Next item')!.click(); });
    expect(where).toBe('/courses/course-1/lessons/m1/activities/act-2');
  });

  it('after the last module of the course it offers the way back to the course', async () => {
    mocks.lesson = lesson([delivery(1), delivery(2)]);
    mocks.path = path('current');
    await open('act-2');
    expect(button('Back to course')!.getAttribute('href')).toBe('/courses/course-1');
  });
});
