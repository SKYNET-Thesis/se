// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherAssignmentEditor } from './TeacherAssignmentEditor';

// PR-W4B: an Instructor starts a Blockly or Python practical from a course practical template; the template is a copy-once starting point.
const mocks = vi.hoisted(() => ({ create: vi.fn(), deliveryOptions: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  instructorApi: { teachingClassrooms: vi.fn().mockResolvedValue([{ id: 'room-1', name: 'Room 1' }]) },
  assignmentApi: { create: mocks.create, update: vi.fn(), publish: vi.fn(), list: vi.fn().mockResolvedValue([]), deliveryOptions: mocks.deliveryOptions,
    getAcademic: vi.fn().mockResolvedValue({}), getRubric: vi.fn().mockResolvedValue({ criteria: [], editable: true, lockedReason: null, totalPoints: 0 }) },
}));
vi.mock('../../components/learning/PythonEditor', () => ({ PythonEditor: ({ value, onChange, testId }: { value: string; onChange?: (v: string) => void; testId?: string }) => <textarea data-testid={testId} value={value} onChange={(e) => onChange?.(e.target.value)} /> }));
vi.mock('../../components/assignments/StarterBlocks', () => ({ default: ({ initialState }: { initialState: Record<string, unknown> }) => <div data-testid="starter-blocks" data-initial={JSON.stringify(initialState)} /> }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const start = (...body: Array<Record<string, unknown>>) => ({ blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 0, y: 0, ...(body.length ? { next: { block: body[0] } } : {}) }] } });
const workspace = start({ type: 'so101_home', next: { block: { type: 'so101_move_joint', fields: { JOINT: 'shoulder_pan', ANGLE: 30, SECONDS: 2 } } } });
const blocklyCriteria = { version: 1, requiredOps: ['home', 'move_joint'], endsAtHome: true, maxDurationS: 30 };
const pythonCriteria = { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 3 } }, maxDurationS: 20 };
const rubric = [{ title: 'Sequence', description: null, maxPoints: 4, descriptors: null }];
const BLOCKLY = { id: 't-blockly', title: 'Blockly 1 — Wave', language: 'blockly', instructions: 'Finish the wave.', objectives: ['Order blocks'], hints: [], hintsEnabled: true, starterCode: null, starterWorkspace: workspace, simulationCriteria: blocklyCriteria, rubric };
const PYTHON = { id: 't-python', title: 'Python 1 — Pose', language: 'python', instructions: 'Move two joints.', objectives: ['Call move_joint'], hints: ['a', 'b'], hintsEnabled: true, starterCode: 'robot.home()\n', starterWorkspace: null, simulationCriteria: pythonCriteria, rubric };
const option = (extra: Record<string, unknown> = {}) => [{ course_id: 'c1', course_title: 'Robotics', lesson_id: 'lesson-1', lesson_title: 'Module 1', title: '', instructions: '', challenge_id: null, challenges: [], rubric: [], language: null, source_template_id: null, practical_template: null, practical_templates: [BLOCKLY, PYTHON], ...extra }];

let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async () => { await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/teacher/assignments/new?classroomId=room-1']}><Routes>
  <Route path="/teacher/assignments/new" element={<TeacherAssignmentEditor />} /><Route path="/teacher/assignments" element={<p>list</p>} /></Routes></MemoryRouter></QueryClientProvider>); }); await flush(); };
const setValue = async (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value); el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); });
};
const field = (text: string) => { const label = [...container.querySelectorAll('label')].find((l) => l.textContent?.trim().startsWith(text))!; return (label.htmlFor ? container.querySelector(`#${CSS.escape(label.htmlFor)}`) : label.querySelector('input,select,textarea')) as HTMLInputElement & HTMLSelectElement & HTMLTextAreaElement; };
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined | null) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const templateSelect = () => container.querySelector<HTMLSelectElement>('[data-testid="practical-template-picker"] select')!;
const chooseType = (label: string) => click(container.querySelector(`input[aria-label="${label}"]`));
const starterCode = () => container.querySelector<HTMLTextAreaElement>('[data-testid="starter-code-editor"]')!;
const starterBlocks = () => JSON.parse(container.querySelector('[data-testid="starter-blocks"]')!.getAttribute('data-initial')!);

beforeEach(() => {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  vi.clearAllMocks(); mocks.create.mockResolvedValue({ assignment_id: 'a-new' }); mocks.deliveryOptions.mockResolvedValue(option());
});
afterEach(() => { act(() => root.unmount()); container.remove(); document.body.innerHTML = ''; });

describe('TeacherAssignmentEditor: course practical templates', () => {
  it('lists the Blockly and Python templates of the module with their language; the other language cannot be chosen', async () => {
    await mount(); await setValue(field('Module'), 'lesson-1'); await chooseType('Blockly Programming');
    const options = [...templateSelect().options];
    expect(options.map((o) => o.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Blockly 1 — Wave · Blockly'), expect.stringContaining('Python 1 — Pose · Python')]));
    expect(options.find((o) => o.value === 't-blockly')!.disabled).toBe(false);
    expect(options.find((o) => o.value === 't-python')!.disabled).toBe(true);
    await chooseType('Python Lab assignment');
    expect([...templateSelect().options].find((o) => o.value === 't-python')!.disabled).toBe(false);
    expect([...templateSelect().options].find((o) => o.value === 't-blockly')!.disabled).toBe(true);
  });

  it('a Blockly template loads its starter blocks, title, instructions and criteria, and the draft is created from it', async () => {
    await mount(); await setValue(field('Module'), 'lesson-1'); await chooseType('Blockly Programming');
    await setValue(templateSelect(), 't-blockly');
    expect(starterBlocks()).toEqual(workspace);
    expect(field('Assignment title').value).toBe('Blockly 1 — Wave');
    expect(field('Description / instructions').value).toBe('Finish the wave.');
    expect(container.querySelector('[data-testid="criteria-summary"]')!.textContent).toContain('Returns to Home');
    expect(container.querySelector('[data-testid="template-copy-summary"]')!.textContent).toContain('starter blocks');
    await click(button('Save Draft'));
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create.mock.calls[0][2]).toMatchObject({ lessonId: 'lesson-1', language: 'blockly', templateAssignmentId: 't-blockly', starterWorkspace: workspace, simulationCriteria: blocklyCriteria });
  });

  it('a Python template loads its starter code and criteria and still works as before', async () => {
    await mount(); await setValue(field('Module'), 'lesson-1'); await chooseType('Python Lab assignment');
    await setValue(templateSelect(), 't-python');
    expect(starterCode().value).toBe('robot.home()\n');
    await click(button('Save Draft'));
    expect(mocks.create.mock.calls[0][2]).toMatchObject({ language: 'python', templateAssignmentId: 't-python', starterCode: 'robot.home()\n', simulationCriteria: pythonCriteria });
  });

  it('never replaces what the instructor typed: title is kept, and changed starter content is replaced only after confirmation', async () => {
    await mount(); await setValue(field('Module'), 'lesson-1'); await chooseType('Python Lab assignment');
    await setValue(field('Assignment title'), 'My own title');
    await setValue(starterCode(), 'robot.home()\nrobot.wait(2)\n');
    await setValue(templateSelect(), 't-python');
    expect(document.body.textContent).toContain('Replace your starter and criteria?');
    expect(starterCode().value).toBe('robot.home()\nrobot.wait(2)\n'); // nothing changed yet
    await click(button('Cancel'));
    expect(starterCode().value).toBe('robot.home()\nrobot.wait(2)\n');
    await setValue(templateSelect(), 't-python'); await click(button('Use template'));
    expect(starterCode().value).toBe('robot.home()\n');
    expect(field('Assignment title').value).toBe('My own title'); // an edited title is never replaced
  });

  it('choosing "None" unlinks the template without wiping the form, and sends no template ID', async () => {
    await mount(); await setValue(field('Module'), 'lesson-1'); await chooseType('Python Lab assignment');
    await setValue(templateSelect(), 't-python'); await setValue(templateSelect(), '');
    expect(starterCode().value).toBe('robot.home()\n');
    await setValue(field('Assignment title'), 'Plain'); await click(button('Save Draft'));
    expect(mocks.create.mock.calls[0][2]).not.toHaveProperty('templateAssignmentId');
  });

  it('a field the instructor emptied after choosing a template is sent as empty, so the template does not bring it back', async () => {
    await mount(); await setValue(field('Module'), 'lesson-1'); await chooseType('Python Lab assignment');
    await setValue(templateSelect(), 't-python'); await setValue(starterCode(), ''); await setValue(field('Assignment title'), 'x');
    await click(button('Save Draft'));
    const body = mocks.create.mock.calls[0][2];
    expect(body.templateAssignmentId).toBe('t-python'); expect(body.starterCode).toBe('');
  });

  it('a template of the other language is not used even if it was chosen before the type changed', async () => {
    await mount(); await setValue(field('Module'), 'lesson-1'); await chooseType('Blockly Programming');
    await setValue(templateSelect(), 't-blockly'); await chooseType('Python Lab assignment');
    await setValue(field('Assignment title'), 'x'); await click(button('Save Draft'));
    expect(mocks.create.mock.calls[0][2]).not.toHaveProperty('templateAssignmentId');
    expect(mocks.create.mock.calls[0][2].language).toBe('python');
  });

  it('shows an empty state when the module has no template, and keeps writing from scratch possible', async () => {
    mocks.deliveryOptions.mockResolvedValue(option({ practical_templates: [] }));
    await mount(); await setValue(field('Module'), 'lesson-1'); await chooseType('Blockly Programming');
    expect(container.querySelector('[data-testid="no-practical-templates"]')!.textContent).toContain('no practical template');
    expect(container.querySelector('[data-testid="starter-blocks"]')).not.toBeNull();
  });

  it('shows a loading state, and a retryable error without blocking the editor', async () => {
    let resolve!: (v: unknown) => void;
    mocks.deliveryOptions.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/teacher/assignments/new?classroomId=room-1']}><Routes><Route path="/teacher/assignments/new" element={<TeacherAssignmentEditor />} /></Routes></MemoryRouter></QueryClientProvider>); });
    await flush();
    await chooseType('Blockly Programming');
    expect(container.textContent).toContain('Loading course practicals…');
    await act(async () => { resolve(option()); }); await flush();
    expect(container.textContent).not.toContain('Loading course practicals…');
    act(() => root.unmount()); root = createRoot(container);
    mocks.deliveryOptions.mockRejectedValue(new Error('down'));
    await mount(); await chooseType('Blockly Programming');
    expect(container.textContent).toContain('Course practical templates could not be loaded');
    expect(container.querySelector('[data-testid="starter-blocks"]')).not.toBeNull();
  });

  it('an older API that only knows the single Python template still offers it', async () => {
    mocks.deliveryOptions.mockResolvedValue(option({ title: 'Old practical', practical_templates: undefined, practical_template: { id: 'legacy', title: 'Old practical', rubric }, language: 'python', source_template_id: 'legacy' }));
    await mount(); await setValue(field('Module'), 'lesson-1');
    expect(templateSelect().value).toBe('legacy'); // preselected as before (python module prefill)
    await click(button('Save Draft'));
    expect(mocks.create.mock.calls[0][2]).toMatchObject({ language: 'python', templateAssignmentId: 'legacy' });
  });
});
