// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuizAuthoringPanel } from './QuizAuthoringPanel';

const api = vi.hoisted(() => ({
  questions: vi.fn(), assignment: vi.fn(), preview: vi.fn(), createAssignment: vi.fn(), updateAssignment: vi.fn(), addQuestion: vi.fn(), removeQuestion: vi.fn(), reorderQuestions: vi.fn(),
  unpublished: vi.fn(), submitReview: vi.fn(), publishVersion: vi.fn(), objectives: vi.fn(), authorQuestion: vi.fn(), importPreview: vi.fn(), importCommit: vi.fn(), downloadTemplate: vi.fn(),
}));
vi.mock('../../lib/api', () => ({ quizAuthoringApi: api }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOT_ADDED = 'Question saved and published, but not added to the quiz.';
const LOCKED = 'This quiz has already been delivered, so its questions are locked. The questions were saved to the Question Bank.';
const MISSING = "Create the quiz in 'Quiz information' first to add questions to it automatically. Questions imported now go to the Question Bank only.";
const PINNED = 'Delivered assignment questions are pinned.';   // the API's 409 message
const inQuiz = (versionId: string, ordinal: number) => ({ versionId, questionId: `q-${versionId}`, ordinal, points: 1, type: 'single_choice', stem: `Stem ${versionId}`, options: [], code: versionId });
const bank = (id: string) => ({ id, questionId: `q-${id}`, code: id, type: 'single_choice', stem: `Stem ${id}`, options: [], versionNumber: 1, objectives: [] });

describe('QuizAuthoringPanel: adding new and imported questions to the quiz (F11)', () => {
  let root: Root; let host: HTMLDivElement; let quiz: ReturnType<typeof inQuiz>[] | null; let bankIds: string[];

  beforeEach(() => {
    localStorage.clear(); quiz = [inQuiz('v-old', 1)]; bankIds = ['v-old'];
    // The fake keeps state, so the panel sees what a real server would report after each call.
    api.assignment.mockImplementation(async () => quiz && { id: 'as-1', title: 'Quiz', instructions: '', constraints: { kind: 'knowledge_check', passPercent: 80 }, questions: [...quiz] });
    api.questions.mockImplementation(async () => ({ items: bankIds.map(bank), total: bankIds.length, page: 1, pageSize: 20 }));
    api.addQuestion.mockImplementation(async (_id: string, _t: string, body: { questionVersionId: string; ordinal: number }) => { quiz!.push(inQuiz(body.questionVersionId, body.ordinal)); return {}; });
    api.unpublished.mockResolvedValue([]); api.objectives.mockResolvedValue([{ id: 'o1', code: 'LO-1', description: 'Outcome' }]);
    api.authorQuestion.mockImplementation(async () => { bankIds.push('v-new'); return { questionId: 'q-new', versionId: 'v-new', status: 'published' }; });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.resetAllMocks(); });

  const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); }); };
  const button = (text: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement | undefined;
  const click = async (text: string) => { const target = button(text); if (!target) throw new Error(`Button "${text}" not found`); await act(async () => { target.click(); }); await flush(); };
  const checkbox = (label: string) => Array.from(document.querySelectorAll('label')).find((l) => l.textContent?.startsWith(label))?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null;
  const toggle = async (label: string) => { await act(async () => { checkbox(label)!.click(); }); };
  const text = () => document.body.textContent ?? '';
  const open = async (readOnly = false) => {
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><QuizAuthoringPanel lessonId="lesson-1" token="t" title="Quiz" instructions="" assignmentId="as-1" readOnly={readOnly} onChange={() => undefined} /></QueryClientProvider>); });
    await flush(); await click('Questions');
  };
  const type = async (el: Element, value: string) => { await act(async () => { const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
  const fillQuestion = async () => {
    const dialog = document.querySelector('[role="dialog"]')!;
    const [stem, explanation] = Array.from(dialog.querySelectorAll('textarea'));
    await type(stem, 'Is it safe?'); await type(explanation, 'Because.');
    await type(dialog.querySelector('[aria-label="Option 1"]')!, 'Yes'); await type(dialog.querySelector('[aria-label="Option 2"]')!, 'No');
    await act(async () => { (dialog.querySelector('[aria-label="Correct answer 1"]') as HTMLInputElement).click(); });
    const outcome = Array.from(dialog.querySelectorAll('select')).find((s) => s.textContent?.includes('LO-1'))!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(outcome, 'o1'); outcome.dispatchEvent(new Event('change', { bubbles: true })); });
  };

  describe('new question', () => {
    it('creates, then adds it with the default points, and the list shows it as Added', async () => {
      await open(); await click('New question');
      expect(checkbox('Add to this quiz')?.checked).toBe(true);
      expect(text()).not.toContain(MISSING);
      await fillQuestion(); await click('Save, publish and add');
      expect(api.addQuestion).toHaveBeenCalledWith('as-1', 't', { questionVersionId: 'v-new', ordinal: 2, points: 1 });
      expect(api.authorQuestion.mock.invocationCallOrder[0]).toBeLessThan(api.addQuestion.mock.invocationCallOrder[0]);
      await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());   // closed on success
      const added = Array.from(document.querySelectorAll('article')).find((a) => a.textContent?.includes('Stem v-new'))!;
      expect(added.querySelector('button')?.textContent).toBe('Added');
    });

    it('only saves and publishes when the box is unchecked', async () => {
      await open(); await click('New question'); await toggle('Add to this quiz');
      expect(button('Save, publish and add')).toBeUndefined();
      await fillQuestion(); await click('Save and publish question');
      expect(api.authorQuestion).toHaveBeenCalledTimes(1);
      expect(api.addQuestion).not.toHaveBeenCalled();
    });

    it('keeps the question and offers Retry when adding fails, without creating it again', async () => {
      api.addQuestion.mockRejectedValueOnce(new Error('Question must cover a Learning Outcome.'));
      await open(); await click('New question'); await fillQuestion(); await click('Save, publish and add');
      expect(text()).toContain(NOT_ADDED);
      expect(text()).toContain('Question must cover a Learning Outcome.');
      expect(button('Save, publish and add')).toBeUndefined();
      await click('Retry');
      expect(api.authorQuestion).toHaveBeenCalledTimes(1);
      expect(api.addQuestion).toHaveBeenCalledTimes(2);
      await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    });

    it('explains a delivered quiz is locked and offers no Retry', async () => {
      api.addQuestion.mockRejectedValue(new Error(PINNED));
      await open(); await click('New question'); await fillQuestion(); await click('Save, publish and add');
      expect(text().split(LOCKED)).toHaveLength(2);                 // shown exactly once
      expect(text()).not.toContain(PINNED);
      expect(text()).not.toContain(NOT_ADDED);
      expect(button('Retry')).toBeUndefined();
      expect(button('Save, publish and add')).toBeUndefined();
      expect(button('Close')).toBeDefined();
      expect(api.addQuestion).toHaveBeenCalledTimes(1);
      expect(api.authorQuestion).toHaveBeenCalledTimes(1);
    });

    it('replaces the checkbox with an explanation before the quiz draft exists', async () => {
      quiz = null;
      await open(); await click('New question');
      expect(checkbox('Add to this quiz')).toBeNull();
      expect(text()).toContain(MISSING);
      await fillQuestion(); await click('Save and publish question');
      expect(api.addQuestion).not.toHaveBeenCalled();
    });

    it('does not claim the quiz is missing when it could not be loaded', async () => {
      api.assignment.mockRejectedValue(new Error('Network down.'));
      await open(); await click('New question');
      expect(text()).not.toContain(MISSING);
    });

    it('offers neither dialog on a read-only quiz', async () => {
      await open(true);
      expect(button('New question')).toBeUndefined();
      expect(button('Import questions')).toBeUndefined();
    });
  });

  describe('import', () => {
    const rows = [{ rowNumber: 2, versionId: 'v-1', points: 3 }, { rowNumber: 3, versionId: 'v-2', points: undefined }, { rowNumber: 4, versionId: 'v-3', points: 2 }];
    const preview = { fileSha256: 'abc', total: 3, valid: 3, invalid: 0, duplicates: 0, items: rows.map((r) => ({ rowNumber: r.rowNumber, status: 'valid', errors: [], stem: `Row ${r.rowNumber}`, learningObjectiveCode: 'LO-1' })) };
    const committed = (over: object = {}) => ({ ...preview, created: 3, failed: 0, results: rows.map((r) => ({ ...r, status: 'created' })), ...over });
    const chooseFile = async () => {
      await click('Import questions');
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [new File(['x'], 'q.csv')], configurable: true });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); }); await flush();
    };
    const runImport = async () => { await toggle('I reviewed'); await click('Import 3 valid questions'); };
    const addedIds = () => api.addQuestion.mock.calls.map((call) => call[2].questionVersionId);
    beforeEach(() => { api.importPreview.mockResolvedValue(preview); api.importCommit.mockResolvedValue(committed()); });

    it('forces publishing and says why, then adds every created row in file order with its points', async () => {
      await open(); await chooseFile();
      expect(checkbox('Add imported questions to this quiz')?.checked).toBe(true);
      expect(text()).not.toContain(MISSING);
      expect(checkbox('Publish immediately')?.checked).toBe(true);
      expect(checkbox('Publish immediately')?.disabled).toBe(true);
      expect(text()).toContain('Questions must be published to be added to a quiz.');
      await runImport();
      expect(api.importCommit.mock.calls[0][3]).toMatchObject({ publish: 'true' });
      expect(api.addQuestion.mock.calls.map((call) => call[2])).toEqual([{ questionVersionId: 'v-1', ordinal: 2, points: 3 }, { questionVersionId: 'v-2', ordinal: 3, points: 1 }, { questionVersionId: 'v-3', ordinal: 4, points: 2 }]);
      expect(text()).toContain('Imported 3 · added 3 to this quiz · failed 0');
      expect(button('Retry adding')).toBeUndefined();
    });

    it('reports a row that was not added and retries only that row, never the import', async () => {
      const succeed = api.addQuestion.getMockImplementation()!;
      let failed = false;
      api.addQuestion.mockImplementation(async (...args) => { if (args[2].questionVersionId === 'v-2' && !failed) { failed = true; throw new Error('Question must cover a Learning Outcome.'); } return succeed(...args); });
      await open(); await chooseFile(); await runImport();
      expect(text()).toContain('Imported 3 · added 2 to this quiz · failed 1');
      expect(text()).toContain('Row 3: Question must cover a Learning Outcome.');
      api.addQuestion.mockClear();
      await click('Retry adding');
      expect(addedIds()).toEqual(['v-2']);
      expect(api.importCommit).toHaveBeenCalledTimes(1);
      expect(text()).toContain('Imported 3 · added 3 to this quiz · failed 0');
    });

    it.each([[1, 0], [2, 1]])('stops at row %s when the quiz turns out to be delivered, says so once and offers no Retry', async (failingCall, added) => {
      const succeed = api.addQuestion.getMockImplementation()!;
      let calls = 0;
      api.addQuestion.mockImplementation(async (...args) => { calls += 1; if (calls >= failingCall) throw new Error(PINNED); return succeed(...args); });
      await open(); await chooseFile(); await runImport();
      expect(api.addQuestion).toHaveBeenCalledTimes(failingCall);     // the remaining rows are not attempted
      expect(text().split(LOCKED)).toHaveLength(2);
      expect(text()).not.toContain(PINNED);
      expect(text()).not.toMatch(/Row \d:/);
      expect(text()).toContain(`Imported 3 · added ${added} to this quiz · failed ${3 - added}`);
      expect(button('Retry adding')).toBeUndefined();
    });

    it('lists rows that could not be imported and does not try to add them', async () => {
      api.importCommit.mockResolvedValue(committed({ created: 0, failed: 1, results: [{ rowNumber: 2, status: 'failed', message: 'Import transaction failed.' }] }));
      await open(); await chooseFile(); await runImport();
      expect(api.addQuestion).not.toHaveBeenCalled();
      expect(text()).toContain('Imported 0 · added 0 to this quiz · failed 1');
      expect(text()).toContain('Row 2: Import transaction failed.');
      expect(button('Retry adding')).toBeUndefined();
    });

    it('skips a question already in the quiz without treating it as an error', async () => {
      quiz = [inQuiz('v-1', 1)];
      await open(); await chooseFile(); await runImport();
      expect(addedIds()).toEqual(['v-2', 'v-3']);
      expect(text()).toContain('Imported 3 · added 2 to this quiz · failed 0 · 1 already in this quiz');
      expect(button('Retry adding')).toBeUndefined();
    });

    it('adds nothing and keeps the current behaviour when the box is unchecked', async () => {
      await open(); await chooseFile(); await toggle('Add imported questions to this quiz');
      expect(checkbox('Publish immediately')?.checked).toBe(false);
      expect(checkbox('Publish immediately')?.disabled).toBe(false);
      await runImport();
      expect(api.importCommit.mock.calls[0][3]).not.toHaveProperty('publish');
      expect(api.addQuestion).not.toHaveBeenCalled();
      expect(text()).toContain('Imported 3 questions as draft.');
    });

    it('replaces the checkbox with an explanation before the quiz draft exists', async () => {
      quiz = null;
      await open(); await click('Import questions');
      expect(text()).toContain(MISSING);   // visible before a file is chosen
      await click('Cancel'); await chooseFile();
      expect(text()).toContain(MISSING);
      expect(checkbox('Add imported questions to this quiz')).toBeNull();
      expect(checkbox('Publish immediately')?.disabled).toBe(false);
    });
  });
});
