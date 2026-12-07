// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDraftBody, createUpdateBody } from '../../queries/teacherLearningQueries';
import { TeacherAssignmentEditor } from './TeacherAssignmentEditor';

const mocks = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  instructorApi: { teachingClassrooms: vi.fn().mockResolvedValue([{ id: 'room-1', name: 'Room 1' }]) },
  assignmentApi: {
    list: mocks.list, update: mocks.update, getAcademic: vi.fn().mockResolvedValue({ gradingMethod: 'manual', learningObjectives: [] }),
    deliveryOptions: vi.fn().mockResolvedValue([{ course_title: 'Course', lesson_id: 'lesson-1', lesson_title: 'Module 1', title: 'T', instructions: '', challenge_id: null, challenges: [], rubric: [] }]),
    getRubric: vi.fn().mockResolvedValue({ criteria: [], editable: true, lockedReason: null, totalPoints: 0 }),
  },
}));
vi.mock('../../components/learning/PythonEditor', () => ({ PythonEditor: ({ value }: { value: string }) => <pre>{value}</pre> }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement; let root: Root;
const draft = (constraints: Record<string, unknown>) => ({ id: 'ca-1', classroom_id: 'room-1', assignment_id: 'a-1', lesson_id: 'lesson-1', challenge_id: null, challenge_title: null, title: 'Patrol', instructions: '', status: 'draft', constraints, rubric: [] });
const render = async () => {
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/teacher/assignments/room-1/a-1/edit']}><Routes><Route path="/teacher/assignments/:classroomId/:assignmentId/edit" element={<TeacherAssignmentEditor />} /></Routes></MemoryRouter></QueryClientProvider>);
  });
  for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
};
const toggle = () => container.querySelector<HTMLInputElement>('input[aria-label="Requires Desktop"]');

describe('Teacher editor: no Desktop requirement for students (PR-S2)', () => {
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); vi.clearAllMocks(); mocks.update.mockResolvedValue({}); });
  afterEach(() => { act(() => root.unmount()); container.remove(); document.body.innerHTML = ''; });

  it('does not offer "Requires Desktop" any more, even for a Python draft that has it saved', async () => {
    mocks.list.mockResolvedValue([draft({ language: 'python', requiresDesktop: true })]);
    await render();
    expect(toggle()).toBeNull();
    expect(container.textContent).not.toMatch(/Open VISTA Desktop|Requires Desktop/);
  });

  it('saving a draft leaves the stored requirement untouched (nothing is sent for it)', async () => {
    mocks.list.mockResolvedValue([draft({ language: 'python', requiresDesktop: true })]);
    await render();
    const title = container.querySelector<HTMLInputElement>('input') as HTMLInputElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Patrol 2'); title.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { (Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Save Draft') as HTMLButtonElement).click(); });
    expect(mocks.update).toHaveBeenCalled();
    expect(mocks.update.mock.calls[0][3]).not.toHaveProperty('requiresDesktop');
  });

  it('only sends the flag for a Python or Blockly assignment', () => {
    const base = { lessonId: 'l', challengeId: '', title: 't', instructions: '' };
    expect(createDraftBody({ ...base, language: 'python', requiresDesktop: true })).toMatchObject({ requiresDesktop: true });
    expect(createDraftBody({ ...base, requiresDesktop: true })).not.toHaveProperty('requiresDesktop');
    expect(createUpdateBody('t', '')).toEqual({ title: 't', instructions: '' });
  });
});
