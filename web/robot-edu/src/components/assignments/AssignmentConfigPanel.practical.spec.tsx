// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssignmentConfigPanel } from './AssignmentConfigPanel';

const api = vi.hoisted(() => ({ getRubric: vi.fn(), replaceRubric: vi.fn(), updateSchedule: vi.fn(), getAcademic: vi.fn(), updateAcademic: vi.fn() }));
vi.mock('../../lib/api', () => ({ assignmentApi: api }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('AssignmentConfigPanel advice stays non-blocking for practical labs (#345 x V2)', () => {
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

  const python = { constraints: { language: 'python', simulationCriteria: { version: 1 } }, challengeId: null };
  const tests = () => Array.from(host.querySelectorAll('[data-testid="rubric-warning"]')).map((el) => el.textContent);

  it('warns once about a missing rubric on a practical lab and still saves everything', async () => {
    await mount(python, { assignmentType: 'simulation', gradingMethod: 'manual' });
    expect(tests()).toEqual(['This practical has no rubric yet. Add criteria so you can grade it.']);
    expect(warnings()).toEqual([]);
    expect(saveButton().disabled).toBe(false);
    await act(async () => { saveButton().click(); await Promise.resolve(); });
    expect(api.updateAcademic).toHaveBeenCalledWith('room', 'a', 't', expect.objectContaining({ assignmentType: 'simulation', gradingMethod: 'manual' }));
  });
  it('keeps the grading method as stored when Automatic is chosen on a lab, and only advises', async () => {
    await mount(python);
    await choose('Grading method', 'automatic');
    expect(warnings()).toEqual(['A practical lab is checked by simulation only. The official grade is yours: grade the rubric after you review the run.']);
    expect(select('Grading method').value).toBe('automatic');
    expect(saveButton().disabled).toBe(false);
  });
  it('shows no rubric warning once the rubric has criteria, and none for a quiz', async () => {
    api.getRubric.mockResolvedValue({ criteria: [{ title: 'Pose', maxPoints: 5 }], editable: true, lockedReason: null });
    await mount(python);
    expect(tests()).toEqual([]);
  });
  it('shows a Blockly Lab mismatch exactly once', async () => {
    await mount({ constraints: { language: 'blockly' }, challengeId: null }, { assignmentType: 'quiz' });
    expect(warnings()).toEqual(["This is a Blockly activity. Consider 'Blockly programming'."]);
  });
});
