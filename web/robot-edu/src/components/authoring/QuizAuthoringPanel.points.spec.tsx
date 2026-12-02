// @vitest-environment jsdom
// QB-01: points imported from CSV/XLSX (or typed by the author) must survive a reload and still allow a manual override.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QuizAuthoringPanel } from './QuizAuthoringPanel';
import { isValidPoints, loadPointsDraft, savePointsDraft } from './quizPointsDraft';

const api = vi.hoisted(() => ({
  questions: vi.fn(), assignment: vi.fn(), preview: vi.fn(), createAssignment: vi.fn(), updateAssignment: vi.fn(), addQuestion: vi.fn(), removeQuestion: vi.fn(), reorderQuestions: vi.fn(),
  unpublished: vi.fn(async () => []), submitReview: vi.fn(), publishVersion: vi.fn(),
}));
vi.mock('../../lib/api', () => ({ quizAuthoringApi: api }));
// The real dialog needs a file upload; here it only reports an import result, exactly like the real one does through onImported.
vi.mock('./ImportQuestionsDialog', () => ({ ImportQuestionsDialog: (props: { open: boolean; onImported: (r: unknown) => void }) => props.open ? createElement('button', { 'data-testid': 'simulate-import', onClick: () => props.onImported({ results: [{ rowNumber: 2, status: 'created', versionId: 'v-9', points: 3 }, { rowNumber: 3, status: 'created', versionId: 'v-10', points: 2 }] }) }, 'simulate import') : null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const assignment = { id: 'as-1', title: 'Safety quiz', instructions: 'Read.', constraints: { kind: 'knowledge_check', passPercent: 80 }, questions: [] };
const item = (id: string, code: string) => ({ id, questionId: `q-${id}`, code, type: 'single_choice', stem: `Stem ${code}`, options: [], versionNumber: 1, objectives: [] });
let root: Root | undefined;
const mount = async (lessonId = 'lesson-1') => {
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => { root!.render(createElement(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }, createElement(QuizAuthoringPanel, { lessonId, token: 't', title: 'Safety quiz', instructions: 'Read.', assignmentId: 'as-1', onChange: vi.fn() }))); await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { ([...host.querySelectorAll('button')].find((b) => b.textContent === 'Questions') as HTMLButtonElement).click(); });
  await vi.waitFor(() => expect(host.textContent).toContain('Stem NEW-1'));
  return host;
};
const unmount = async () => { await act(async () => { root?.unmount(); }); root = undefined; document.body.innerHTML = ''; };
const pointsInput = (host: HTMLElement, index: number) => host.querySelector(`input[aria-label="Points for NEW-${index + 1}"]`) as HTMLInputElement;
const type = async (input: HTMLInputElement, value: string) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; await act(async () => { set.call(input, value); input.dispatchEvent(new Event('input', { bubbles: true })); }); };

beforeEach(() => { localStorage.clear(); api.assignment.mockResolvedValue(assignment); api.addQuestion.mockResolvedValue({}); api.questions.mockResolvedValue({ items: [item('v-9', 'NEW-1'), item('v-10', 'NEW-2')], total: 2, page: 1, pageSize: 20 }); });
afterEach(async () => { await unmount(); vi.clearAllMocks(); });

describe('QB-01 imported points survive a reload', () => {
  it('pre-fills the points reported by the import and keeps them after the panel is closed and reopened', async () => {
    let host = await mount();
    expect(pointsInput(host, 0).value).toBe('1');                                     // nothing imported yet: the explicit default
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Import questions'))!.click(); });
    await act(async () => { (document.querySelector('button[data-testid="simulate-import"]') as HTMLButtonElement).click(); });
    expect(pointsInput(host, 0).value).toBe('3');
    expect(pointsInput(host, 1).value).toBe('2');
    await unmount();                                                                   // reload: new component, same lesson, same browser storage
    host = await mount();
    expect(pointsInput(host, 0).value).toBe('3');
    expect(pointsInput(host, 1).value).toBe('2');
    await act(async () => { ([...host.querySelectorAll('button')].find((b) => b.textContent === 'Add') as HTMLButtonElement).click(); });
    expect(api.addQuestion).toHaveBeenCalledWith('as-1', 't', { questionVersionId: 'v-9', ordinal: 1, points: 3 });
  });

  it('a manual override wins and is itself remembered; an invalid value is never sent', async () => {
    let host = await mount();
    await type(pointsInput(host, 0), '4.5');
    await unmount();
    host = await mount();
    expect(pointsInput(host, 0).value).toBe('4.5');
    await type(pointsInput(host, 0), '0');                                              // invalid (below 0.01): Add must be disabled and nothing sent
    const add = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Add') as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    await act(async () => { add.click(); });
    expect(api.addQuestion).not.toHaveBeenCalled();
    await type(pointsInput(host, 0), '2.5');
    await act(async () => { ([...host.querySelectorAll('button')].find((b) => b.textContent === 'Add') as HTMLButtonElement).click(); });
    expect(api.addQuestion).toHaveBeenCalledWith('as-1', 't', { questionVersionId: 'v-9', ordinal: 1, points: 2.5 });
  });

  it('keeps each quiz lesson separate', async () => {
    savePointsDraft('lesson-OTHER', { 'v-9': '7' });
    const host = await mount('lesson-1');
    expect(pointsInput(host, 0).value).toBe('1');
  });
});

describe('quizPointsDraft storage', () => {
  it('validates on read: corrupt JSON, wrong shape and out-of-range values are dropped', () => {
    localStorage.setItem('vista:quiz-points:L', '{not json'); expect(loadPointsDraft('L')).toEqual({});
    localStorage.setItem('vista:quiz-points:L', '["x"]'); expect(loadPointsDraft('L')).toEqual({});
    localStorage.setItem('vista:quiz-points:L', JSON.stringify({ a: '3', b: '0', c: '1001', d: '1.234', e: 5, f: 'abc', g: '0.01', h: '1000' }));
    expect(loadPointsDraft('L')).toEqual({ a: '3', g: '0.01', h: '1000' });
  });
  it('saves only valid points and accepts the documented range', () => {
    savePointsDraft('L2', { a: '2', b: '-1', c: '' });
    expect(loadPointsDraft('L2')).toEqual({ a: '2' });
    expect([isValidPoints('0.01'), isValidPoints('1000'), isValidPoints('0.001'), isValidPoints('1000.01'), isValidPoints(2)]).toEqual([true, true, false, false, false]);
  });
});
