// @vitest-environment jsdom
// QUIZ-01: reopening (F5) an attempt that was already submitted must show a clearly locked, completed state, not a quiz that looks unanswered and submittable.
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeCheckAttempt, type PublicQuizSnapshot } from './KnowledgeCheckAttempt';

const snapshot: PublicQuizSnapshot = { kind: 'question_bank_quiz', schemaVersion: 1, passPercent: 70, questions: [
  { questionVersionId: 'q1', type: 'single_choice', stem: 'Which control stops the robot instantly?', points: 3, options: [{ id: 'a', text: 'Emergency stop' }, { id: 'b', text: 'Ignore it' }] },
  { questionVersionId: 'q2', type: 'single_choice', stem: 'Which part senses the scene?', points: 1, options: [{ id: 'a', text: 'Camera' }, { id: 'b', text: 'Chair' }] },
] } as PublicQuizSnapshot;
const result = { attemptId: 'att-1', passed: false, score: 75, passPercent: 70, completedLessonId: null, newlyUnlockedLessonIds: [], earnedPoints: 3, possiblePoints: 4,
  feedback: [{ questionVersionId: 'q1', correct: true, earnedPoints: 3, possiblePoints: 3 }, { questionVersionId: 'q2', correct: false, earnedPoints: 0, possiblePoints: 1 }] };

describe('KnowledgeCheckAttempt: an already submitted attempt', () => {
  let root: Root; let container: HTMLDivElement; const onSubmit = vi.fn();
  beforeEach(() => { onSubmit.mockReset(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const mount = async () => { await act(async () => { root.render(<MemoryRouter><KnowledgeCheckAttempt title="Safety quiz" snapshot={snapshot} result={result as never} readOnly onSubmit={onSubmit} backTo={{ to: '/my-learning/d1', label: 'Back to this quiz' }} /></MemoryRouter>); }); };

  it('says the attempt is submitted and locked instead of "still to answer before you can submit"', async () => {
    await mount();
    const summary = container.querySelector('[data-testid="question-map-summary"]')!.textContent!;
    expect(summary).toContain('Submitted');
    expect(summary).not.toMatch(/still to answer|ready to submit|0 of 2 answered/);
    expect(container.querySelector('[data-testid="attempt-locked-notice"]')?.textContent).toContain('already submitted');
    expect(container.querySelector('[aria-label="Question 1"]')).not.toBeNull();   // no "not answered" labels on a finished attempt
    expect(container.innerHTML).not.toContain('not answered');
  });

  it('shows the stored result and each question outcome', async () => {
    await mount();
    const resultSection = container.querySelector('[aria-label="Quiz result"]')!;
    expect(resultSection.textContent).toContain('Score: 75% · Required: 70%');
    expect(container.querySelector('[data-testid="quiz-earned-points"]')?.textContent).toContain('3 of');
    const outcomes = [...container.querySelectorAll('[data-testid="question-outcome"]')].map((el) => el.textContent);
    expect(outcomes).toEqual(['Correct · 3 / 3', 'Not correct · 0 / 1']);
  });

  it('cannot be edited or submitted again', async () => {
    await mount();
    for (const fieldset of container.querySelectorAll('fieldset')) expect((fieldset as HTMLFieldSetElement).disabled).toBe(true);
    const submit = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Submitted') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await act(async () => { submit.click(); });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Back to this quiz');
  });
});

describe('KnowledgeCheckAttempt: an attempt still in progress keeps the answer counter', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  it('shows "0 of 2 answered · 2 still to answer" only while it can still be submitted', async () => {
    await act(async () => { root.render(<MemoryRouter><KnowledgeCheckAttempt title="Safety quiz" snapshot={snapshot} onSubmit={vi.fn()} /></MemoryRouter>); });
    expect(container.querySelector('[data-testid="question-map-summary"]')!.textContent).toContain('0 of 2 answered · 2 still to answer before you can submit');
    expect(container.querySelector('[data-testid="attempt-locked-notice"]')).toBeNull();
  });
});
