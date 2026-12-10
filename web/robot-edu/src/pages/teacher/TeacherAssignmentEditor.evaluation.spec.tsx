// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherAssignmentEditor } from './TeacherAssignmentEditor';

const mocks = vi.hoisted(() => ({ list: vi.fn(), publish: vi.fn(), update: vi.fn(), getAcademic: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  instructorApi: { teachingClassrooms: vi.fn().mockResolvedValue([{ id: 'room-1', name: 'Room 1' }]) },
  assignmentApi: {
    list: mocks.list, publish: mocks.publish, update: mocks.update, getAcademic: mocks.getAcademic,
    deliveryOptions: vi.fn().mockResolvedValue([{ course_title: 'Course', lesson_id: 'lesson-1', lesson_title: 'Module 1', title: 'T', instructions: '', challenge_id: null, challenges: [], rubric: [{ title: 'Template criterion', maxPoints: 1 }] }]),
    getRubric: vi.fn().mockResolvedValue({ criteria: [{ id: 'c1', title: 'Own criterion', maxPoints: 5, ordinal: 1 }], editable: true, lockedReason: null, totalPoints: 5 }),
  },
}));
vi.mock('../../components/learning/PythonEditor', () => ({ PythonEditor: ({ value }: { value: string }) => <pre data-testid="starter-code-editor">{value}</pre> }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const draft = (over: Record<string, unknown> = {}) => ({ id: 'ca-1', classroom_id: 'room-1', assignment_id: 'a-1', lesson_id: 'lesson-1', challenge_id: null, challenge_title: null, title: 'Patrol', instructions: '', status: 'draft', constraints: {}, rubric: [], ...over });
const render = async () => {
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/teacher/assignments/room-1/a-1/edit']}><Routes><Route path="/teacher/assignments/:classroomId/:assignmentId/edit" element={<TeacherAssignmentEditor />} /></Routes></MemoryRouter></QueryClientProvider>);
  });
  await flush();
};
const publishButton = () => Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Publish') as HTMLButtonElement;

describe('TeacherAssignmentEditor evaluation readiness (F09)', () => {
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    vi.clearAllMocks();
    mocks.list.mockResolvedValue([draft()]);
    mocks.getAcademic.mockResolvedValue({ gradingMethod: 'manual', learningObjectives: [], passScore: null, maxScore: null });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); document.body.innerHTML = ''; });

  it('blocks publishing automatic grading without a challenge and says how to fix it', async () => {
    mocks.getAcademic.mockResolvedValue({ gradingMethod: 'automatic', learningObjectives: [], passScore: null, maxScore: null });
    await render();
    expect(container.querySelector('[data-testid="evaluation-readiness"]')?.textContent).toContain('Change the grading method to Manual');
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    await act(async () => { publishButton().click(); });
    expect(document.body.textContent).not.toContain('Publish to the classroom?');
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    // the reason is announced, focused and scrolled to, also on a repeated click
    expect(document.activeElement?.getAttribute('role')).toBe('alert');
    expect(document.activeElement?.textContent).toContain('Automatic grading needs a Blockly challenge');
    publishButton().focus();
    await act(async () => { publishButton().click(); });
    expect(document.activeElement?.getAttribute('role')).toBe('alert');
    expect(scrolled).toHaveBeenCalledTimes(2);
  });

  it('keeps the manual-grading publish flow and shows the rubric of this assignment', async () => {
    await render();
    expect(container.querySelector('[data-testid="evaluation-readiness"]')).toBeNull();
    expect(container.textContent).not.toContain('Template criterion');
    expect(container.innerHTML).toContain('Own criterion');
    await act(async () => { publishButton().click(); });
    expect(document.body.textContent).toContain('Publish to the classroom?');
  });

  it('shows a saved Python Lab draft as Python and never asks it for a Blockly challenge', async () => {
    mocks.list.mockResolvedValue([draft({ constraints: { language: 'python' } })]);
    mocks.getAcademic.mockResolvedValue({ gradingMethod: 'automatic', learningObjectives: [], passScore: null, maxScore: null });
    await render();
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Python Lab assignment"]')?.checked).toBe(true);
    const readiness = container.querySelector('[data-testid="evaluation-readiness"]')?.textContent;
    expect(readiness).toContain('Python Lab assignments are graded by you');
    expect(readiness).not.toContain('Blockly');
    expect(container.textContent).toContain('Python Lab assignments do not use a classic Blockly challenge.');
    expect(container.textContent).not.toContain('Choose it now');
    await act(async () => { publishButton().click(); });
    expect(document.body.textContent).not.toContain('Publish to the classroom?');
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('names an attached challenge that is no longer in the selectable list', async () => {
    mocks.list.mockResolvedValue([draft({ challenge_id: 'ch-old', challenge_title: 'Archived patrol' })]);
    await render();
    const select = Array.from(container.querySelectorAll('select')).find((item) => item.value === 'ch-old');
    expect(select?.selectedOptions[0].textContent).toBe('Archived patrol');
    expect(container.textContent).not.toContain('Without a challenge');
  });

  it.each(['draft', 'published'])('warns in the config panel from the saved %s assignment (F10)', async (status) => {
    mocks.list.mockResolvedValue([draft({ status, constraints: { kind: 'symbolic_program' } })]);
    mocks.getAcademic.mockResolvedValue({ assignmentType: 'knowledge', gradingMethod: 'automatic', learningObjectives: [], passScore: null, maxScore: null });
    await render();
    const warnings = Array.from(container.querySelectorAll('[data-testid="academic-warning"]')).map((el) => el.textContent);
    expect(warnings).toEqual(["This is a Blockly activity. Consider 'Blockly programming'."]);
    // the missing challenge is reported once, by "Grading settings"
    expect(container.querySelector('[data-testid="evaluation-readiness"]')?.textContent).toContain('Automatic grading needs a Blockly challenge');
    expect(container.textContent).not.toContain('No automatic evaluator is configured.');
  });
});
