// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Practice } from './Practice';

const mocks = vi.hoisted(() => ({ session: { access_token: 'token', user: { id: 'student' } }, attempt: vi.fn(), assignment: vi.fn(), lessonDetail: vi.fn() }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: mocks.session }) }));
vi.mock('../components/studio/BlocklyCanvas', () => ({ BlocklyCanvas: () => null }));
vi.mock('../components/studio/So101Viewer3D', () => ({ So101Viewer3D: () => null }));
vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    learnerApi: { ...actual.learnerApi, attempt: mocks.attempt },
    assignmentApi: { ...actual.assignmentApi, detail: mocks.assignment },
    catalogApi: { ...actual.catalogApi, lessonDetail: mocks.lessonDetail },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// An attempt graded by the original Course 1 knowledge check: the server stored the outcome, not the questions.
const legacyAttempt = {
  id: 'attempt-1', classroom_assignment_id: 'ca-1', status: 'evaluated', program_id: null, workspace_snapshot: null,
  submitted_at: '2026-11-28T07:43:26Z',
  result_snapshot: { kind: 'knowledge_check_result', schemaVersion: 1, score: 20, passPercent: 80, passed: false },
};
const assignment = { id: 'ca-1', assignment_id: 'a-1', title: 'Safety Knowledge Check', lesson_id: 'lesson-1', constraints: { kind: 'knowledge_check' } };

describe('opening the result of a quiz attempt that has no question snapshot', () => {
  let root: Root;
  let container: HTMLDivElement;
  const render = async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <MemoryRouter initialEntries={[{ pathname: '/practice/attempt-1', state: { kind: 'quiz' } }]}>
            <Routes><Route path="/practice/:attemptId" element={<Practice />} /></Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
  };
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.assignment.mockResolvedValue(assignment);
    mocks.lessonDetail.mockResolvedValue({ id: 'lesson-1', course_id: 'course-1', title: 'Meet Your Robot' });
    mocks.attempt.mockResolvedValue(legacyAttempt);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks(); });

  it('shows the recorded score and outcome exactly as stored, and says question detail is unavailable', async () => {
    await render();
    await vi.waitFor(() => expect(container.textContent).toContain('Recorded result'), { timeout: 4000 });
    expect(container.textContent).toContain('Score: 20%');
    expect(container.textContent).toContain('Pass mark: 80%');
    expect(container.textContent).toContain('Not passed');
    expect(container.textContent).toContain('Question-by-question detail was not recorded');
    expect(container.textContent).not.toContain('Knowledge Check stays in Lesson Detail');
    expect(container.querySelector('a[href="/my-learning/ca-1"]')).not.toBeNull();
  });

  it('keeps the lesson redirect for an attempt with neither snapshot nor recorded result', async () => {
    mocks.attempt.mockResolvedValue({ ...legacyAttempt, status: 'in_progress', result_snapshot: {} });
    await render();
    await vi.waitFor(() => expect(container.textContent).toContain('Knowledge Check stays in Lesson Detail'), { timeout: 4000 });
    expect(container.textContent).not.toContain('Recorded result');
  });
});
