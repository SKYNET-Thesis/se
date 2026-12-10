// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssignmentConfigPanel } from './AssignmentConfigPanel';

const api = vi.hoisted(() => ({ getRubric: vi.fn(), replaceRubric: vi.fn(), updateSchedule: vi.fn(), getAcademic: vi.fn(), updateAcademic: vi.fn() }));
vi.mock('../../lib/api', () => ({ assignmentApi: api }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BLOCKLY_TYPE = "This is a Blockly activity. Consider 'Blockly programming'.";
const NO_EVALUATOR = 'No automatic evaluator is configured. Students would see automatic grading but no score would be produced.';
const blockly = { constraints: { kind: 'symbolic_program' }, challengeId: 'ch-1' };
const noChallenge = { constraints: { kind: 'symbolic_program' }, challengeId: null };

describe('AssignmentConfigPanel academic warnings (F10)', () => {
  let root: Root; let host: HTMLDivElement;
  const flush = async () => { for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); }); };
  const mount = async (assignment: { constraints?: unknown; challengeId?: string | null }, saved: { assignmentType?: string | null; gradingMethod?: string | null } = {}) => {
    api.getAcademic.mockResolvedValue({ difficulty: null, assignmentType: null, gradingMethod: null, passScore: null, maxScore: 10, learningObjectives: [], ...saved });
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AssignmentConfigPanel classroomId="room" assignmentId="a" token="t" assignment={assignment} /></QueryClientProvider>); });
    await flush();
  };
  const select = (label: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  const choose = async (label: string, value: string) => { await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select(label), value); select(label).dispatchEvent(new Event('change', { bubbles: true })); }); };
  const warnings = () => Array.from(host.querySelectorAll('[data-testid="academic-warning"]')).map((el) => el.textContent);
  const saveButton = () => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Save academic settings')!;

  beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); api.getRubric.mockResolvedValue({ criteria: [], editable: true, lockedReason: null }); api.updateAcademic.mockResolvedValue({}); });
  afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.clearAllMocks(); });

  it('shows no warning and selects nothing for a new Blockly assignment', async () => {
    await mount(blockly);
    expect(select('Assignment type').value).toBe('');
    expect(select('Grading method').value).toBe('');
    expect(warnings()).toEqual([]);
  });

  it.each(['knowledge', 'quiz'])('warns about type %s on a Blockly activity and still saves it', async (type) => {
    await mount(blockly);
    await choose('Assignment type', type);
    expect(warnings()).toEqual([BLOCKLY_TYPE]);
    expect(saveButton().disabled).toBe(false);
    await act(async () => { saveButton().click(); await Promise.resolve(); });
    expect(api.updateAcademic).toHaveBeenCalledWith('room', 'a', 't', expect.objectContaining({ assignmentType: type, gradingMethod: null }));
  });

  it('recognises a Blockly activity by its attached challenge when the constraints carry no kind', async () => {
    await mount({ constraints: {}, challengeId: 'ch-1' }, { assignmentType: 'knowledge' });
    expect(warnings()).toEqual([BLOCKLY_TYPE]);
  });

  it('does not call a Python Lab a Blockly activity', async () => {
    await mount({ constraints: { language: 'python' }, challengeId: null }, { assignmentType: 'knowledge' });
    expect(warnings()).toEqual([]);
  });

  it('does not warn about automatic grading when a challenge is attached', async () => {
    await mount(blockly, { gradingMethod: 'automatic' });
    expect(warnings()).toEqual([]);
  });

  it('warns about automatic grading without a challenge and still allows saving', async () => {
    await mount(noChallenge);
    await choose('Grading method', 'automatic');
    expect(warnings()).toEqual([NO_EVALUATOR]);
    expect(saveButton().disabled).toBe(false);
    await choose('Grading method', 'manual');
    expect(warnings()).toEqual([]);
  });

  it.each([['a quiz', 'knowledge_check'], ['a physical lab', 'physical_lab']])('does not judge the evaluator of %s', async (_name, kind) => {
    await mount({ constraints: { kind }, challengeId: null }, { assignmentType: 'knowledge', gradingMethod: 'automatic' });
    expect(warnings()).toEqual([]);
  });

  it('shows the saved values unchanged on reload, with their warnings, without saving anything', async () => {
    await mount(noChallenge, { assignmentType: 'knowledge', gradingMethod: 'automatic' });
    expect(select('Assignment type').value).toBe('knowledge');
    expect(select('Grading method').value).toBe('automatic');
    expect(warnings()).toEqual([BLOCKLY_TYPE, NO_EVALUATOR]);
    expect(api.updateAcademic).not.toHaveBeenCalled();
  });
});
