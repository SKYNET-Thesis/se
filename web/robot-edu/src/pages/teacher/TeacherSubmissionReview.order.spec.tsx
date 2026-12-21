// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherSubmissionReview } from './TeacherSubmissionReview';

// The page follows the grading flow: read the hand-in, assess, give feedback, and release as the last step.
const mocks = vi.hoisted(() => ({ submission: vi.fn(), release: vi.fn(), attemptFiles: vi.fn(), assess: vi.fn() }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual, instructorApi: { ...actual.instructorApi, submission: mocks.submission, releaseGrading: mocks.release, attemptFiles: mocks.attemptFiles, assess: mocks.assess } };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const criterion = { id: 'c1', ordinal: 1, title: 'Accuracy', description: null, maxPoints: 4, descriptors: null };
const assessment = { overallFeedback: 'Good', scores: [{ criterionId: 'c1', awardedPoints: 3, comment: null }] };
const detail = (over: Record<string, unknown> = {}) => ({
  id: 'sub-1', assignment_id: 'a1', learner_user_id: 'u1', status: 'submitted', submitted_at: '2026-11-13T01:00:00Z', full_name: 'Ada', assignment_title: 'Wave', origin: 'original',
  attempt: { id: 'att-1', attemptNumber: 1, gradingReleasedAt: null }, program_version: null, symbolic_evaluation: null, experiments: [], assessment: null, feedback: [], rubric_criteria: [criterion], ...over,
});

describe('TeacherSubmissionReview: order of the grading flow', () => {
  let container: HTMLDivElement; let root: Root;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); vi.clearAllMocks(); mocks.attemptFiles.mockResolvedValue([]); mocks.release.mockResolvedValue({}); });
  afterEach(() => { act(() => root.unmount()); container.remove(); document.body.innerHTML = ''; });
  const open = async (over: Record<string, unknown> = {}) => {
    mocks.submission.mockResolvedValue(detail(over));
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/teacher/classes/c1/submissions/sub-1']}><Routes><Route path="/teacher/classes/:classroomId/submissions/:submissionId" element={<TeacherSubmissionReview />} /></Routes></MemoryRouter></QueryClientProvider>); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  const cards = () => Array.from(container.querySelectorAll('section[aria-label]')).map((s) => s.getAttribute('aria-label'));
  const releaseCard = () => container.querySelector('section[aria-label="Release"]')!;
  const releaseButton = () => Array.from(releaseCard().querySelectorAll('button')).find((b) => b.textContent === 'Release grade & feedback')!;

  it('puts attachments right after the submission and release after feedback', async () => {
    await open({ assessment });
    expect(cards()).toEqual(['Submission', 'Student attachments', 'Program evidence', 'Symbolic evaluation', 'Submitted answers', 'Experiment evidence', 'Assessment', 'Feedback', 'Release']);
    expect(releaseCard().textContent).toContain('Not released to student');
  });

  it('keeps release disabled, with the reason, until the assessment is saved', async () => {
    await open({ feedback: [{ id: 'f1', content: 'Nice', createdAt: '2026-11-13T02:00:00Z' }] });
    expect(releaseButton().disabled).toBe(true);
    expect(releaseCard().textContent).toContain('Save the assessment before releasing it.');
  });

  it('releases through the existing confirmation once assessed', async () => {
    await open({ assessment });
    await act(async () => { releaseButton().click(); });
    const confirm = Array.from(document.querySelectorAll('[role="alertdialog"] button, [role="dialog"] button')).find((b) => b.textContent === 'Release') as HTMLButtonElement;
    await act(async () => { confirm.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(mocks.release).toHaveBeenCalledWith('sub-1', 'tok');
  });

  it('without a rubric there is no assessment to save, so feedback is enough to release', async () => {
    await open({ rubric_criteria: [] });
    expect(releaseButton().disabled).toBe(true);
    expect(releaseCard().textContent).toContain('Send feedback before releasing it.');
    act(() => root.unmount()); root = createRoot(container);
    await open({ rubric_criteria: [], feedback: [{ id: 'f1', content: 'Nice', createdAt: '2026-11-13T02:00:00Z' }] });
    expect(releaseButton().disabled).toBe(false);
  });

  const field = (name: string) => container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
  const type = async (name: string, value: string) => {
    const element = field(name);
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
      element.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const save = async () => {
    const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Save assessment')!;
    await act(async () => { button.click(); await new Promise((r) => setTimeout(r, 0)); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  const expectBlocked = () => {
    expect(releaseButton().disabled).toBe(true);
    expect(releaseCard().textContent).toContain('Save assessment changes before releasing.');
  };

  it.each([['points-c1', '4'], ['points-c1', ''], ['comment-c1', 'Tighten the wrist'], ['overall-feedback', 'Better']])('blocks release while %s has an unsaved edit (%j)', async (name, value) => {
    await open({ assessment });
    expect(releaseButton().disabled).toBe(false);
    await type(name, value);
    expectBlocked();
  });

  it('blocks release while unsent feedback is in the box', async () => {
    await open({ assessment });
    await type('student-feedback', 'One more thing');
    expect(releaseButton().disabled).toBe(true);
    expect(releaseCard().textContent).toContain('Send or clear the unsent feedback before releasing.');
  });

  it('keeps release blocked while the save is running', async () => {
    mocks.assess.mockReturnValue(new Promise(() => undefined));
    await open({ assessment });
    await save();
    expectBlocked();
  });

  it('keeps release blocked after a failed save', async () => {
    mocks.assess.mockRejectedValue(new Error('offline'));
    await open({ assessment });
    await save();
    expectBlocked();
  });

  it('allows release once the edit is saved and reloaded', async () => {
    await open({ assessment });
    await type('points-c1', '4');
    mocks.assess.mockResolvedValue({});
    mocks.submission.mockResolvedValue(detail({ assessment: { ...assessment, scores: [{ criterionId: 'c1', awardedPoints: 4, comment: null }] } }));
    await save();
    expect(releaseButton().disabled).toBe(false);
  });
});
