// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherAssignmentEditor } from './TeacherAssignmentEditor';

// PR-W2: an Instructor creates and edits Blockly and Python practicals in the editor, without any seed script.
const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), publish: vi.fn(), list: vi.fn(), blocks: { current: null as null | Record<string, unknown> } }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  instructorApi: { teachingClassrooms: vi.fn().mockResolvedValue([{ id: 'room-1', name: 'Room 1' }]) },
  assignmentApi: {
    create: mocks.create, update: mocks.update, publish: mocks.publish, list: mocks.list,
    getAcademic: vi.fn().mockResolvedValue({ gradingMethod: 'manual', learningObjectives: [], passScore: null, maxScore: null }),
    deliveryOptions: vi.fn().mockResolvedValue([{ course_id: 'c1', course_title: 'Robotics', lesson_id: 'lesson-1', lesson_title: 'Module 1', title: '', instructions: '', challenge_id: null, challenges: [], rubric: [{ title: 'Accuracy', maxPoints: 5 }] }]),
    getRubric: vi.fn().mockResolvedValue({ criteria: [{ id: 'c1', title: 'Accuracy', maxPoints: 5, ordinal: 1 }], editable: true, lockedReason: null, totalPoints: 5 }),
  },
}));
vi.mock('../../components/learning/PythonEditor', () => ({ PythonEditor: ({ value, onChange, testId }: { value: string; onChange?: (v: string) => void; testId?: string }) => <textarea data-testid={testId} value={value} onChange={(e) => onChange?.(e.target.value)} /> }));
vi.mock('../../components/assignments/StarterBlocks', () => ({ default: ({ initialState, onSave }: { initialState: Record<string, unknown>; onSave: (s: Record<string, unknown>) => void }) => (
  <div data-testid="starter-blocks" data-initial={JSON.stringify(initialState)}><button type="button" onClick={() => onSave(mocks.blocks.current!)}>Drop blocks</button></div>) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const start = (...body: Array<Record<string, unknown>>) => ({ blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 0, y: 0, ...(body.length ? { next: { block: body[0] } } : {}) }] } });
const criteria = { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } }, endsAtHome: false };

let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (url: string) => {
  await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[url]}><Routes>
    <Route path="/teacher/assignments/new" element={<TeacherAssignmentEditor />} /><Route path="/teacher/assignments/:classroomId/:assignmentId/edit" element={<TeacherAssignmentEditor />} /><Route path="/teacher/assignments" element={<p>list</p>} /></Routes></MemoryRouter></QueryClientProvider>); });
  await flush();
};
const setValue = async (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); });
};
const byLabel = (text: string) => { const label = [...container.querySelectorAll('label')].find((l) => l.textContent?.trim().startsWith(text)); return label ? container.querySelector<HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement>(`#${CSS.escape(label.htmlFor)}`)! : null; };
const aria = (text: string) => container.querySelector<HTMLInputElement>(`[aria-label="${text}"]`)!;
const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined | null) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const existing = (constraints: Record<string, unknown>, over: Record<string, unknown> = {}) => ({ id: 'ca-1', classroom_id: 'room-1', assignment_id: 'a-1', lesson_id: 'lesson-1', challenge_id: null, challenge_title: null, title: 'Wave', instructions: 'Wave twice', status: 'draft', constraints, rubric: [], grading_method: 'manual', max_attempts: null, available_from: null, due_at: null, close_at: null, ...over });

describe('TeacherAssignmentEditor: Blockly and Python practicals', () => {
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    vi.clearAllMocks(); mocks.create.mockResolvedValue({ assignment_id: 'a-new' }); mocks.update.mockResolvedValue({}); mocks.list.mockResolvedValue([]); mocks.blocks.current = start({ type: 'so101_home' });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); document.body.innerHTML = ''; });
  const fillBasics = async (title: string) => { await setValue(byLabel('Module')!, 'lesson-1'); await setValue(byLabel('Assignment title')!, title); };

  it('offers only Blockly and Python for new assignments, and no Desktop wording', async () => {
    await mount('/teacher/assignments/new?classroomId=room-1');
    const group = container.querySelector('[role="radiogroup"][aria-label="Assignment type"]')!;
    expect(group.textContent).toContain('Blockly Programming'); expect(group.textContent).toContain('Level 1');
    expect(group.textContent).toContain('Python Programming'); expect(group.textContent).toContain('Level 2');
    expect(group.querySelectorAll('input[type="radio"]')).toHaveLength(2);
    expect(group.querySelector('input[aria-label="Classic Blockly challenge"]')).toBeNull();
    expect(group.textContent).toContain('MuJoCo');
    expect(container.textContent).not.toMatch(/VISTA Desktop|vista-lab/);
    expect(container.textContent).not.toContain('Starter blocks'); // New assignments require an explicit supported type selection.
  });

  it('creates a Blockly assignment: language=blockly, the starter workspace, and criteria', async () => {
    await mount('/teacher/assignments/new?classroomId=room-1');
    await fillBasics('Wave with blocks');
    await click(container.querySelector('input[aria-label="Blockly Programming"]'));
    expect(container.querySelector('[data-testid="starter-blocks"]')).not.toBeNull();
    expect(container.textContent).toContain('Blocks students can use');
    await click(button('Drop blocks'));
    await click(aria('shoulder pan')?.closest('label')?.querySelector('input') ?? [...container.querySelectorAll('input[type=checkbox]')].find((c) => c.closest('label')?.textContent?.includes('shoulder pan')));
    await setValue(aria('shoulder pan target in degrees'), '30');
    await setValue(container.querySelector<HTMLSelectElement>('select option[value="yes"]')!.parentElement as HTMLSelectElement, 'no');
    expect(container.querySelector('[data-testid="criteria-summary"]')!.textContent).toContain('shoulder pan ends at 30° ± 5°');
    await click(button('Save Draft'));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    const body = mocks.create.mock.calls[0][2];
    expect(body).toMatchObject({ lessonId: 'lesson-1', title: 'Wave with blocks', language: 'blockly', starterWorkspace: start({ type: 'so101_home' }), simulationCriteria: criteria });
    expect(body.starterCode).toBeUndefined();
  });

  it('creates a Python assignment with its starter code and criteria', async () => {
    await mount('/teacher/assignments/new?classroomId=room-1');
    await fillBasics('Joint control');
    await click(aria('Python Lab assignment'));
    expect(container.textContent).toContain('robot.* commands students can use');
    await setValue(container.querySelector<HTMLTextAreaElement>('[data-testid="starter-code-editor"]')!, 'robot.home()\n');
    await click([...container.querySelectorAll('input[type=checkbox]')].find((c) => c.closest('label')?.textContent?.includes('shoulder pan')));
    await setValue(aria('shoulder pan target in degrees'), '30');
    await setValue(container.querySelector<HTMLSelectElement>('select option[value="yes"]')!.parentElement as HTMLSelectElement, 'no');
    await click(button('Save Draft'));
    expect(mocks.create.mock.calls[0][2]).toMatchObject({ language: 'python', starterCode: 'robot.home()\n', simulationCriteria: criteria });
    expect(mocks.create.mock.calls[0][2].starterWorkspace).toBeUndefined();
  });

  it('refuses invalid criteria with the field named, and saves nothing', async () => {
    await mount('/teacher/assignments/new?classroomId=room-1');
    await fillBasics('Bad criteria');
    await click(aria('Python Lab assignment'));
    await click([...container.querySelectorAll('input[type=checkbox]')].find((c) => c.closest('label')?.textContent?.includes('wrist roll')));
    await setValue(aria('wrist roll target in degrees'), '400');
    await setValue(byLabel('Finish within')!, '500');
    await click(button('Save Draft'));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Target must be between -150 and 150 degrees.');
    expect(container.textContent).toContain('Maximum duration must be above 0 and at most 120 seconds.');
    expect(container.querySelector('[data-testid="publish-checklist"]')!.textContent).toContain('Fix the highlighted starter content or criteria.');
    expect(aria('wrist roll target in degrees').getAttribute('aria-invalid')).toBe('true');
  });

  it('sets a minimum number of uses and a required order of steps (add, change, reorder, remove) and saves them in the server form', async () => {
    await mount('/teacher/assignments/new?classroomId=room-1');
    await fillBasics('Pick and release');
    await click(aria('Python Lab assignment'));
    const minimum = (op: string) => container.querySelector<HTMLInputElement>(`input[name="minCounts.${op}"]`)!;
    await setValue(minimum('move_joint'), '2');
    await setValue(minimum('gripper'), '2');
    expect(container.textContent).toContain('No required order');
    for (let i = 0; i < 3; i += 1) await click(button('Add step'));
    const step = (n: number) => aria(`Step ${n}`) as unknown as HTMLSelectElement;
    expect(document.activeElement).toBe(step(3)); // the new step is ready to be chosen
    expect(step(1).value).toBe('home');
    await setValue(step(2), 'gripper:close');
    await setValue(step(3), 'move_joint:shoulder_pan');
    expect(aria('Move step 1 up').disabled).toBe(true);
    expect(aria('Move step 3 down').disabled).toBe(true);
    await click(aria('Move step 3 up')); // close and pan swap: home, pan, close
    expect([1, 2, 3].map((n) => step(n).value)).toEqual(['home', 'move_joint:shoulder_pan', 'gripper:close']);
    expect(document.activeElement).toBe(aria('Move step 2 up')); // focus follows the step that moved
    await click(button('Add step')); await click(aria('Remove step 4'));
    expect(container.querySelectorAll('[data-testid="sequence-steps"] li')).toHaveLength(3);
    expect(container.querySelector('[data-testid="criteria-summary"]')!.textContent).toContain('Home → Move shoulder pan → Close gripper');
    await click(button('Save Draft'));
    expect(mocks.create.mock.calls[0][2].simulationCriteria).toEqual({ version: 1, minCounts: { move_joint: 2, gripper: 2 }, sequence: ['home', 'move_joint:shoulder_pan', 'gripper:close'] });
  });

  it('refuses a minimum that is not a whole number from 1 to 200, at its field', async () => {
    await mount('/teacher/assignments/new?classroomId=room-1');
    await fillBasics('Bad minimum');
    await click(aria('Python Lab assignment'));
    const wait = container.querySelector<HTMLInputElement>('input[name="minCounts.wait"]')!;
    await setValue(wait, '0');
    await click(button('Save Draft'));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(wait.getAttribute('aria-invalid')).toBe('true');
    expect(container.textContent).toContain('Enter a whole number from 1 to 200, or leave it empty.');
  });

  it('a saved draft with a minimum and an order reopens with them and saves them back unchanged', async () => {
    const strict = { version: 1, requiredOps: ['home'], minCounts: { gripper: 4 }, sequence: ['home', 'gripper:open', 'wait', 'gripper:close'] };
    mocks.list.mockResolvedValue([existing({ language: 'python', starterCode: 'robot.home()', simulationCriteria: strict })]);
    await mount('/teacher/assignments/room-1/a-1/edit');
    expect(container.querySelector<HTMLInputElement>('input[name="minCounts.gripper"]')!.value).toBe('4');
    expect(container.querySelectorAll('[data-testid="sequence-steps"] li')).toHaveLength(4);
    await click(button('Save Draft'));
    expect(mocks.update.mock.calls[0][3].simulationCriteria).toEqual(strict);
  });

  it('refuses starter blocks that are not valid, and oversized starter code', async () => {
    await mount('/teacher/assignments/new?classroomId=room-1');
    await fillBasics('Bad blocks');
    await click(container.querySelector('input[aria-label="Blockly Programming"]'));
    mocks.blocks.current = start({ type: 'text_print' });
    await click(button('Drop blocks'));
    await click(button('Save Draft'));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(container.textContent).toContain('The starter blocks cannot be used');
    await click(aria('Python Lab assignment'));
    await setValue(container.querySelector<HTMLTextAreaElement>('[data-testid="starter-code-editor"]')!, 'a'.repeat(33 * 1024));
    await click(button('Save Draft'));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(container.textContent).toContain('larger than 32 KB');
  });

  it('a saved Blockly draft reopens with its starter workspace and criteria, the type cannot change, and saving sends the content as an update', async () => {
    mocks.list.mockResolvedValue([existing({ language: 'blockly', starterWorkspace: start({ type: 'so101_home' }), simulationCriteria: criteria })]);
    await mount('/teacher/assignments/room-1/a-1/edit');
    expect(JSON.parse(container.querySelector('[data-testid="starter-blocks"]')!.getAttribute('data-initial')!)).toEqual(start({ type: 'so101_home' }));
    expect(container.querySelector('[data-testid="criteria-summary"]')!.textContent).toContain('shoulder pan ends at 30° ± 5°');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Blockly Programming"]')!.checked).toBe(true);
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Python Lab assignment"]')!.disabled).toBe(true);
    await setValue(byLabel('Assignment title')!, 'Wave v2');
    await click(button('Save Draft'));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][3]).toMatchObject({ starterWorkspace: start({ type: 'so101_home' }), simulationCriteria: criteria });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('clearing the criteria of a saved Python draft sends null so they really go away', async () => {
    mocks.list.mockResolvedValue([existing({ language: 'python', starterCode: 'robot.home()', simulationCriteria: criteria })]);
    await mount('/teacher/assignments/room-1/a-1/edit');
    expect((container.querySelector('[data-testid="starter-code-editor"]') as HTMLTextAreaElement).value).toBe('robot.home()');
    await click([...container.querySelectorAll('input[type=checkbox]')].find((c) => c.closest('label')?.textContent?.includes('shoulder pan')));
    await setValue(container.querySelector<HTMLSelectElement>('select option[value="yes"]')!.parentElement as HTMLSelectElement, 'any');
    await click(button('Save Draft'));
    expect(mocks.update.mock.calls[0][3]).toMatchObject({ starterCode: 'robot.home()', simulationCriteria: null });
  });

  it('an existing classic assignment is untouched: no practical sections, and its update carries only title and instructions', async () => {
    mocks.list.mockResolvedValue([existing({ kind: 'symbolic_program' })]);
    await mount('/teacher/assignments/room-1/a-1/edit');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Classic Blockly challenge"]')!.checked).toBe(true);
    expect(container.textContent).not.toContain('Simulation evaluation');
    expect(container.textContent).toContain('Blockly challenge');
    await setValue(byLabel('Assignment title')!, 'Wave again');
    await click(button('Save Draft'));
    expect(mocks.update.mock.calls[0][3]).toEqual({ title: 'Wave again', instructions: 'Wave twice' });
  });
});
