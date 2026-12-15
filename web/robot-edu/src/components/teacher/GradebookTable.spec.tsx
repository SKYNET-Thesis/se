// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GradebookTable } from './GradebookTable';

const mocks = vi.hoisted(() => ({ gradebook: vi.fn() }));
vi.mock('../../lib/api', () => ({ instructorApi: { gradebook: mocks.gradebook } }));
let root: Root; let host: HTMLDivElement;
beforeEach(() => { (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); mocks.gradebook.mockReset(); });
const base = { learnerUserId: 'l', fullName: 'Ada', assignmentId: 'a', kind: null, status: 'submitted', submittedAt: null, rubric: null, passed: null, percentage: null, bestScore: null, latestScore: null, official: null, released: false, graded: 'none' as const };

it('shows quiz (auto) and rubric results side by side: weighted rubric text, partial drafts flagged, explicit zero counted', async () => {
  mocks.gradebook.mockResolvedValue([
    { ...base, attemptId: 'q', title: 'Safety quiz', kind: 'knowledge_check', resultKind: 'quiz', status: 'evaluated', percentage: 49.5, bestScore: 90, latestScore: 49.5, passed: true, released: true, graded: true },
    { ...base, attemptId: 'r', title: 'Blockly', resultKind: 'rubric', percentage: 60, graded: 'partial', rubric: { awarded: 12, max: 20, percentage: 60, scoreOutOf10: 6, rating: 'Needs Improvement', gradedCriteria: 1, totalCriteria: 2, complete: false } },
    { ...base, attemptId: 'z', title: 'Final', resultKind: 'rubric', percentage: 0, graded: 'complete', released: true, rubric: { awarded: 0, max: 10, percentage: 0, scoreOutOf10: 0, rating: 'Needs Review', gradedCriteria: 2, totalCriteria: 2, complete: true } },
    { ...base, attemptId: 'n', title: 'Plain', resultKind: 'other' },
  ]);
  await act(async () => root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><GradebookTable classroomId="c" token="t" /></QueryClientProvider>));
  await vi.waitFor(() => expect(host.textContent).toContain('Safety quiz'));
  const cell = (id: string) => host.querySelector(`[data-testid="gradebook-result-${id}"]`)?.textContent;
  expect(cell('q')).toBe('49.5%');                                       // latest 49.5, shown exactly, never floored
  const best = (id: string) => host.querySelector(`[data-testid="gradebook-best-${id}"]`)?.textContent;
  const official = (id: string) => host.querySelector(`[data-testid="gradebook-official-${id}"]`)?.textContent;
  expect(host.querySelectorAll('[aria-label*="Gradebook"]')).toHaveLength(1);   // the section alone carries the name
  expect(host.querySelector('[role="region"][aria-label="Scrollable grades"]')?.getAttribute('tabindex')).toBe('0');
  expect(best('q')).toBe('90%'); expect(official('q')).toBe('—');
  expect(best('r')).toBe('—'); expect(official('r')).toBe('Ungraded');   // a draft is never the official grade, and never 0
  expect([...host.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['Student', 'Assignment', 'Type', 'Best score', 'Latest score', 'Official grade', 'Status']);
  expect(cell('r')).toBe('12 / 20 · 60% · 6/10');
  expect(cell('z')).toBe('0 / 10 · 0% · 0/10');                       // explicit zero is a result, not "—"
  expect(cell('n')).toBe('—');
  expect(host.textContent).toContain('Draft · partly graded'); expect(host.textContent).toContain('Passed'); expect(host.textContent).toContain('Released');
});

it('keeps an earlier released grade official while a newer submission waits for grading', async () => {
  mocks.gradebook.mockResolvedValue([
    { ...base, attemptId: 'new', title: 'Gripper', resultKind: 'rubric', graded: 'none', rubric: { awarded: 0, max: 10, percentage: 0, scoreOutOf10: 0, rating: 'Needs Review', gradedCriteria: 0, totalCriteria: 1, complete: false }, official: { attemptId: 'old', attemptNumber: 1, releasedAt: '2026-12-01T00:00:00Z', percentage: 80, awarded: 8, max: 10 } },
  ]);
  await act(async () => root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><GradebookTable classroomId="c" token="t" /></QueryClientProvider>));
  await vi.waitFor(() => expect(host.textContent).toContain('Gripper'));
  expect(host.querySelector('[data-testid="gradebook-official-new"]')?.textContent).toBe('80% · 8 / 10From an earlier submission');
  expect(host.querySelector('[data-testid="gradebook-result-new"]')?.textContent).toBe('—');
  expect(host.textContent).toContain('Awaiting grading');
});

it('shows a score just under the pass mark as the lower whole percent, next to the recorded outcome', async () => {
  mocks.gradebook.mockResolvedValue([
    { ...base, attemptId: 'fail', title: 'Just short', kind: 'knowledge_check', resultKind: 'quiz', status: 'evaluated', percentage: 79.5, bestScore: 79.5, latestScore: 79.5, passed: false, released: true, graded: true },
    { ...base, attemptId: 'pass', title: 'On the mark', kind: 'knowledge_check', resultKind: 'quiz', status: 'evaluated', percentage: 80, bestScore: 80, latestScore: 80, passed: true, released: true, graded: true },
  ]);
  await act(async () => root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><GradebookTable classroomId="c" token="t" /></QueryClientProvider>));
  await vi.waitFor(() => expect(host.textContent).toContain('Just short'));
  const text = (id: string) => host.querySelector(`[data-testid="${id}"]`)?.textContent;
  const rows = [...host.querySelectorAll('tbody tr')].map((tr) => tr.textContent ?? '');
  expect(text('gradebook-best-fail')).toBe('79.5%'); expect(text('gradebook-result-fail')).toBe('79.5%'); expect(rows[0]).toContain('Not passed');
  expect(text('gradebook-best-pass')).toBe('80%'); expect(text('gradebook-result-pass')).toBe('80%'); expect(rows[1]).toContain('Passed');
});

it('counts rows released, and colours a partly graded draft apart from a released incomplete one', async () => {
  mocks.gradebook.mockResolvedValue([
    { ...base, attemptId: 'w', title: 'Waiting', resultKind: 'rubric' },
    { ...base, attemptId: 'd', title: 'Half draft', resultKind: 'rubric', graded: 'partial' },
    { ...base, attemptId: 'i', title: 'Half released', resultKind: 'rubric', graded: 'partial', released: true },
  ]);
  await act(async () => root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><GradebookTable classroomId="c" token="t" /></QueryClientProvider>));
  await vi.waitFor(() => expect(host.textContent).toContain('Half draft'));
  expect(host.textContent).toContain('Rows released1');
  expect(host.textContent).not.toContain('awaiting assessment');
  const badge = (label: string) => [...host.querySelectorAll('tbody span')].find((el) => el.textContent === label)?.className;
  expect(badge('Awaiting grading')).toContain('text-info');
  expect(badge('Draft · partly graded')).toContain('text-accent-ink');
  expect(badge('Released (incomplete)')).toContain('text-warn');
});
