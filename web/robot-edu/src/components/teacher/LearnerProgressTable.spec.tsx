// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LearnerProgressTable } from './LearnerProgressTable';

const api = vi.hoisted(() => ({ learnerProgress: vi.fn(), learnerLessons: vi.fn() }));
vi.mock('../../lib/api', () => ({ instructorApi: api }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('LearnerProgressTable', () => {
  let root: Root | undefined;
  afterEach(() => { root?.unmount(); root = undefined; vi.clearAllMocks(); document.body.innerHTML = ''; });
  const mount = async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    await act(async () => { root?.render(createElement(QueryClientProvider, { client }, createElement(LearnerProgressTable, { classroomId: 'room', token: 't' }))); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  };
  const ada = { learnerUserId: 'u1', fullName: 'Ada', email: null, lessonCount: 2, lessonsCompleted: 1, progressPercent: 50, attemptsSubmitted: 3, quizzesPassed: 1, quizzesApplicable: 2, rubricsGraded: 1, rubricsApplicable: 2, latestOfficialGrade: { assignmentId: 'a1', title: 'Gripper', attemptId: 't1', attemptNumber: 1, releasedAt: '2026-12-01T00:00:00Z', percentage: 79.5, awarded: 15.9, max: 20 }, lastActivityAt: null };
  const bo = { ...ada, learnerUserId: 'u2', fullName: 'Bo', lessonsCompleted: 0, progressPercent: 0, attemptsSubmitted: 0, quizzesPassed: 0, quizzesApplicable: 0, rubricsGraded: 0, rubricsApplicable: 1, latestOfficialGrade: null };
  const cells = (row: number) => [...document.querySelectorAll('tbody tr')[row].querySelectorAll('td')].map((td) => td.textContent);
  it('shows passed quizzes, graded rubric work and the latest official grade, with no class-wide best score', async () => {
    api.learnerProgress.mockResolvedValue([ada, bo]);
    await mount();
    expect(api.learnerProgress).toHaveBeenCalledWith('room', 't');
    expect(document.querySelector('[aria-label="Ada course progress"]')?.getAttribute('aria-valuenow')).toBe('50');
    expect(document.body.textContent).toContain('Lesson completion is shared across classes using the same course version.');
    expect(document.body.textContent).not.toContain('Best score');
    expect(cells(0).join('|')).toContain('1 / 2 passed');
    expect(cells(0).join('|')).toContain('1 / 2 graded');
    expect(cells(0).join('|')).toContain('79.5%');
    expect(cells(0).join('|')).toContain('Gripper');
    expect(cells(1).join('|')).toContain('No quizzes');
    expect(cells(1).join('|')).toContain('0 / 1 graded');
    expect(cells(1).join('|')).toContain('Ungraded');
    expect(cells(1)[4]).toBe('Ungraded');
    expect(document.querySelectorAll('tbody tr')).toHaveLength(2);
  });
  it('drills down into one learner\'s lessons and per-assignment results', async () => {
    api.learnerProgress.mockResolvedValue([ada]);
    api.learnerLessons.mockResolvedValue({ learnerUserId: 'u1', fullName: 'Ada', lessons: [
      { lessonId: 'l1', ordinal: 1, title: 'Safety', status: 'completed', completedAt: null, attempts: 3, assignments: [
        { assignmentId: 'q1', title: 'Safety check', type: 'quiz', quiz: { bestScore: 90, latestScore: 50, passed: true, evaluatedAttempts: 2 }, rubric: null },
        { assignmentId: 'r1', title: 'Wiring', type: 'rubric', quiz: null, rubric: { official: null, latestSubmission: 'awaiting_grade' } },
      ] },
      { lessonId: 'l2', ordinal: 2, title: 'Motion', status: 'not_started', completedAt: null, attempts: 0, assignments: [] },
    ] });
    await mount();
    const toggle = document.querySelector('[aria-label="Show lessons for Ada"]') as HTMLButtonElement;
    await act(async () => { toggle.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(api.learnerLessons).toHaveBeenCalledWith('room', 'u1', 't');
    expect(document.querySelector('[aria-label="Lessons of Ada"]')?.textContent).toContain('1. Safety');
    const work = document.querySelector('[aria-label="Graded work in Safety"]')?.textContent;
    expect(work).toContain('Safety check'); expect(work).toContain('90%'); expect(work).toContain('50%'); expect(work).toContain('Passed');
    expect(work).toContain('Wiring'); expect(work).toContain('Ungraded'); expect(work?.toLowerCase()).toContain('awaiting grading');
    expect(document.body.textContent).toContain('Not started');
    expect(document.querySelector('[aria-label="Hide lessons for Ada"]')?.getAttribute('aria-expanded')).toBe('true');
  });
  it('explains an empty classroom and a load failure', async () => {
    api.learnerProgress.mockResolvedValue([]); await mount(); expect(document.body.textContent).toContain('No enrolled students yet.');
    root?.unmount(); document.body.innerHTML = '';
    api.learnerProgress.mockRejectedValue(new Error('x')); await mount(); expect(document.querySelector('[role="alert"]')?.textContent).toContain('could not be loaded');
  });
});
