// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnpublishedQuestions } from './UnpublishedQuestions';

const api = vi.hoisted(() => ({ unpublished: vi.fn(), submitReview: vi.fn(), publishVersion: vi.fn() }));
vi.mock('../../lib/api', () => ({ quizAuthoringApi: api }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const waitFor = <T,>(callback: () => T) => vi.waitFor(callback, { timeout: 4000, interval: 20 });

const draft = {
  versionId: 'v1', questionId: 'q1', code: 'IMP-1', type: 'single_choice', status: 'draft', stem: 'Which part holds an object?',
  options: [{ id: 'a', text: 'Gripper' }, { id: 'b', text: 'Base' }], answerKey: ['a'], explanation: 'The gripper holds objects.', objectiveCodes: ['LO-1'],
};
const inReview = { ...draft, versionId: 'v2', code: 'IMP-2', status: 'in_review', stem: 'A simulation certifies hardware.' };

describe('unpublished questions of a lesson', () => {
  let root: Root;
  let host: HTMLDivElement;
  const onPublished = vi.fn();
  const render = async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <UnpublishedQuestions lessonId="lesson-1" token="token" onPublished={onPublished} />
        </QueryClientProvider>,
      );
    });
  };
  const publishButton = (code: string) => host.querySelector(`button[aria-label="Publish question ${code}"]`) as HTMLButtonElement;
  beforeEach(() => {
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    api.unpublished.mockResolvedValue([draft, inReview]);
    api.submitReview.mockResolvedValue({});
    api.publishVersion.mockResolvedValue({});
  });
  afterEach(() => { act(() => root.unmount()); host.remove(); vi.clearAllMocks(); });

  it('shows each unpublished question with its correct answer so it can be checked before publishing', async () => {
    await render();
    await waitFor(() => expect(host.textContent).toContain('Which part holds an object?'));
    expect(host.textContent).toContain('2 questions are not published');
    expect(host.textContent).toContain('Gripper (correct)');
    expect(host.textContent).toContain('LO-1');
    expect(publishButton('IMP-1')).not.toBeNull();
  });

  it('sends a draft to review and then publishes it, and tells the quiz builder', async () => {
    await render();
    await waitFor(() => expect(publishButton('IMP-1')).not.toBeNull());
    await act(async () => { publishButton('IMP-1').click(); });
    await waitFor(() => expect(api.publishVersion).toHaveBeenCalledWith('v1', 'token'));
    expect(api.submitReview).toHaveBeenCalledWith('v1', 'token');
    expect(api.submitReview.mock.invocationCallOrder[0]).toBeLessThan(api.publishVersion.mock.invocationCallOrder[0]);
    await waitFor(() => expect(onPublished).toHaveBeenCalled());
  });

  it('publishes a question that is already in review without submitting it again', async () => {
    await render();
    await waitFor(() => expect(publishButton('IMP-2')).not.toBeNull());
    await act(async () => { publishButton('IMP-2').click(); });
    await waitFor(() => expect(api.publishVersion).toHaveBeenCalledWith('v2', 'token'));
    expect(api.submitReview).not.toHaveBeenCalled();
  });

  it('keeps the question listed and shows why when publishing is refused', async () => {
    api.publishVersion.mockRejectedValue(new Error('At least one Learning Outcome is required before publishing.'));
    await render();
    await waitFor(() => expect(publishButton('IMP-1')).not.toBeNull());
    await act(async () => { publishButton('IMP-1').click(); });
    await waitFor(() => expect(host.textContent).toContain('At least one Learning Outcome is required'));
    expect(host.textContent).toContain('Which part holds an object?');
    expect(onPublished).not.toHaveBeenCalled();
  });

  it('renders nothing when every question is published', async () => {
    api.unpublished.mockResolvedValue([]);
    await render();
    await waitFor(() => expect(api.unpublished).toHaveBeenCalled());
    expect(host.textContent).toBe('');
  });
});
