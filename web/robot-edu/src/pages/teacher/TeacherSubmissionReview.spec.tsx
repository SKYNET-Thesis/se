// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherSubmissionReview } from './TeacherSubmissionReview';

const mocks = vi.hoisted(() => ({ submission: vi.fn() }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('../../components/submission/TeacherAttemptPanel', () => ({ TeacherAttemptPanel: () => null }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual, instructorApi: { ...actual.instructorApi, submission: mocks.submission } };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const detail = (over: Record<string, unknown>) => ({
  id: 'sub-1', assignment_id: 'a1', learner_user_id: 'u1', status: 'submitted', submitted_at: '2026-11-13T01:00:00Z', full_name: 'VISTA Demo Student', assignment_title: 'Gripper',
  attempt: null, program_version: null, symbolic_evaluation: null, experiments: [], assessment: null, feedback: [], rubric_criteria: [], ...over,
});

describe('TeacherSubmissionReview written answers (F03)', () => {
  let container: HTMLDivElement; let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); vi.clearAllMocks(); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const open = async (over: Record<string, unknown>) => {
    mocks.submission.mockResolvedValue(detail(over));
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/teacher/classes/c1/submissions/sub-1']}><Routes><Route path="/teacher/classes/:classroomId/submissions/:submissionId" element={<TeacherSubmissionReview />} /></Routes></MemoryRouter></QueryClientProvider>); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    return container.querySelector('section[aria-label="Submitted answers"]')?.textContent ?? '';
  };

  it('shows all three reflection sources with their labels', async () => {
    const text = await open({
      submittedReflection: 'At submit.',
      submissionReflections: [{ id: 'r1', experimentId: null, promptText: 'What changed?', responseText: 'The wait.', createdAt: '2026-11-14T01:00:00Z' }],
      experiments: [{ id: 'exp-1', executionMode: 'schematic', status: 'succeeded', events: [], artifacts: [], demonstration: { id: 'd1', status: 'success', segments: [], datasets: [], reflection: { prompt: 'Observed?', response: 'The cube moved.', createdAt: '2026-11-12T01:00:00Z' } } }],
    });
    for (const expected of ['Written when submitting', 'At submit.', 'Written after assessment', 'The wait.', 'Robot demonstration', 'The cube moved.']) expect(text).toContain(expected);
  });

  it('says there is nothing when nothing was written', async () => {
    expect(await open({ submittedReflection: null, submissionReflections: [] })).toContain('No written answers or reflections were submitted with this attempt.');
  });
});
