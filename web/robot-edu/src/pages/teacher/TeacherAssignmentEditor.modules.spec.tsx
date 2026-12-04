// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherAssignmentEditor } from './TeacherAssignmentEditor';

const mocks = vi.hoisted(() => ({ teachingClassrooms: vi.fn(), deliveryOptions: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  instructorApi: { teachingClassrooms: mocks.teachingClassrooms },
  assignmentApi: { deliveryOptions: mocks.deliveryOptions, list: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const render = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/teacher/assignments/new?classroomId=room-1']}><Routes><Route path="/teacher/assignments/new" element={<TeacherAssignmentEditor />} /></Routes></MemoryRouter></QueryClientProvider>);
  });
  await flush();
};
const moduleSelect = () => {
  const label = Array.from(container.querySelectorAll('label')).find((item) => item.textContent === 'Module');
  return label ? container.querySelector<HTMLSelectElement>(`#${CSS.escape(label.htmlFor)}`) : null;
};

describe('TeacherAssignmentEditor module availability (F04)', () => {
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    mocks.teachingClassrooms.mockReset().mockResolvedValue([{ id: 'room-1', name: 'Room 1' }]);
    mocks.deliveryOptions.mockReset();
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it("explains that the classroom's course has no modules and disables the module selector", async () => {
    mocks.deliveryOptions.mockResolvedValue([]);
    await render();
    const select = moduleSelect();
    expect(select?.disabled).toBe(true);
    const hint = select?.getAttribute('aria-describedby') ? container.querySelector(`#${CSS.escape(select.getAttribute('aria-describedby') ?? '')}`) : null;
    expect(hint?.textContent).toMatch(/course has no modules yet/);
  });

  it('keeps the module selector unchanged when the course has modules', async () => {
    mocks.deliveryOptions.mockResolvedValue([{ course_id: 'c1', course_title: 'Robotics', lesson_id: 'l1', lesson_title: 'Module 1', title: 'Module 1', instructions: '', challenge_id: null, challenges: [], rubric: [] }]);
    await render();
    const select = moduleSelect();
    expect(select?.disabled).toBe(false);
    expect(Array.from(select?.options ?? []).map((option) => option.textContent)).toEqual(['Select a module', 'Module 1']);
    expect(container.textContent).not.toMatch(/course has no modules yet/);
  });
});
