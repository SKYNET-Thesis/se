// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PythonLab } from './PythonLab';

const mocks = vi.hoisted(() => ({ create: vi.fn(), list: vi.fn(), assignments: vi.fn(), submit: vi.fn(), detail: vi.fn(), history: vi.fn() }));
vi.mock('../lib/api', async (original) => ({ ...(await original<typeof import('../lib/api')>()), assignmentApi: { detail: mocks.detail }, learnerApi: { attemptHistory: mocks.history } }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 's' } } }) }));
vi.mock('../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ organizationId: 'org-1', status: 'active', roleCode: 'student' }] }) }));
vi.mock('../components/learning/PythonEditor', () => ({ PythonEditor: ({ value }: { value: string }) => <pre data-testid="editor">{value}</pre> }));
vi.mock('../components/learning/SimulationPlayback', () => ({ SimulationPlayback: ({ trajectory }: { trajectory: unknown }) => <div data-testid="twin">{trajectory ? 'has-trajectory' : 'none'}</div> }));
vi.mock('../components/robot/RobotExecutionPanel', () => ({ MyRobotExecutions: () => null }));
vi.mock('../lib/pythonLabApi', () => ({ pythonLabApi: { list: mocks.list, assignments: mocks.assignments, create: mocks.create, submit: mocks.submit, cancel: vi.fn() } }));

const assignment = { classroomAssignmentId: 'ca-1', title: 'Wave the arm', instructions: 'Wave twice', dueAt: null, classroomName: 'Class A', organizationId: 'org-9', maxAttempts: 3 };
const job = (id: string, over: Record<string, unknown> = {}) => ({ id, state: 'COMPLETED', source: `# ${id}`, stdout: '', plan: { steps: [] }, diagnostic: null, attempts: 1, createdAt: '2026-12-05T00:00:00Z',
  assignmentContext: { classroomAssignmentId: 'ca-1' }, submission: null, result: { simulation: { engine: 'mujoco', trajectory: [{ t: 0, jointsDeg: [0, 0, 0, 0, 0, 0] }] } }, ...over });

describe('PythonLab opened from an assignment', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => { localStorage.clear(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); mocks.assignments.mockResolvedValue([assignment]); mocks.list.mockResolvedValue([]); mocks.create.mockResolvedValue(job('new')); mocks.detail.mockResolvedValue(null); mocks.history.mockResolvedValue([]); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks(); });
  const open = async (url: string) => { await act(async () => { root.render(<MemoryRouter initialEntries={[url]}><PythonLab /></MemoryRouter>); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent;
  const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement;

  it('runs against that assignment and never submits by itself', async () => {
    await open('/python-lab?assignment=ca-1');
    expect(container.textContent).toContain('Wave the arm');
    expect(text('sim-status')).toBe('IDLE');
    await act(async () => { button('Run & Evaluate').click(); });
    expect(mocks.create).toHaveBeenCalledWith('t', expect.objectContaining({ classroomAssignmentId: 'ca-1', organizationId: 'org-9' }));
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it('restores the latest unsubmitted run of the assignment, not a submitted one', async () => {
    mocks.list.mockResolvedValue([job('done', { submission: { submissionId: 'sub', attemptId: 'at-1' } }), job('draft'), job('other', { assignmentContext: { classroomAssignmentId: 'ca-2' } })]);
    await open('/python-lab?assignment=ca-1');
    expect(text('editor')).toBe('# draft');
    expect(text('twin')).toBeUndefined(); // a restored run does not open the twin by itself
    await act(async () => { button('Show Digital Twin').click(); });
    expect(text('twin')).toBe('has-trajectory');
    // a COMPLETED run without a server verdict is never shown as a pass
    expect(text('sim-status')).toBe('NOT EVALUATED');
  });
  it('shows PASS only when the server evaluated a MuJoCo run as PASS', async () => {
    const evaluated = (verdict: string, engine = 'mujoco') => job('draft', { result: { simulation: { engine, trajectory: [{ t: 0, jointsDeg: [0, 0, 0, 0, 0, 0] }] }, evaluation: { verdict, reason: null, engine, criteriaVersion: 1, checks: [] } } });
    mocks.list.mockResolvedValue([evaluated('PASS')]);
    await open('/python-lab?assignment=ca-1');
    expect(text('sim-status')).toBe('PASS');
    await act(async () => { root.render(null); }); // a fresh page, not a re-render of the same one
    mocks.list.mockResolvedValue([evaluated('PASS', 'mock')]);
    await open('/python-lab?assignment=ca-1');
    expect(text('sim-status')).toBe('NOT EVALUATED');
  });
  it('shows the submitted run when opened from that attempt', async () => {
    localStorage.setItem('vista.pythonLab.draft.v1.ca-1', '# local draft');
    mocks.list.mockResolvedValue([job('draft'), job('done', { submission: { submissionId: 'sub', attemptId: 'at-1' } })]);
    await open('/python-lab?assignment=ca-1&attempt=at-1');
    expect(text('editor')).toBe('# done');
    expect(text('submitted-note')).toContain('Submitted');
  });
  it('refuses a Blockly assignment: points to the Blockly Lab, never runs or submits it as Python', async () => {
    mocks.assignments.mockResolvedValue([{ ...assignment, language: 'blockly' }]);
    await open('/python-lab?assignment=ca-1');
    const note = container.querySelector('[data-testid="blockly-assignment-redirect"]')!;
    expect(note.textContent).toContain('Blockly assignment');
    expect(note.querySelector('a')!.getAttribute('href')).toContain('/blockly-lab');
    expect(note.querySelector('a')!.getAttribute('href')).toContain('ca-1');
    expect(button('Run & Evaluate').disabled).toBe(true);
    expect(container.textContent).not.toContain('not open for new Python runs');
    await act(async () => { button('Run & Evaluate').click(); });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it('does not run when the assignment is not open', async () => {
    mocks.assignments.mockResolvedValue([]);
    await open('/python-lab?assignment=ca-1');
    expect(container.textContent).toContain('not open for new Python runs');
    expect(button('Run & Evaluate').disabled).toBe(true);
  });
  it('hands in the passed run of this assignment, and describes the task', async () => {
    mocks.list.mockResolvedValue([job('draft')]);
    mocks.submit.mockResolvedValue({});
    await open('/python-lab?assignment=ca-1');
    expect(text('assignment-description')).toContain('Wave twice');
    await act(async () => { button('Submit to assignment').click(); });
    expect(mocks.submit).toHaveBeenCalledWith('t', 'draft', { classroomAssignmentId: 'ca-1', reflection: undefined });
  });
  it('practice without an assignment offers no submission and invents no task', async () => {
    mocks.list.mockResolvedValue([job('free', { assignmentContext: null })]);
    await open('/python-lab');
    expect(text('sim-status')).toBe('Previous result — Code modified'); // the editor holds the starter, not the code of that run
    expect(text('submit-panel')).toBeUndefined();
    expect(button('Submit to assignment')).toBeUndefined();
    expect(text('assignment-description')).toBeUndefined();
    expect(text('lab-description')).toContain('Practice workspace');
    expect(text('robot-api-reference')).toContain('robot.move_joint(joint, degrees, duration_s=2.0)');
    expect(container.querySelector('#tab-hints')).toBeNull();
    expect(container.querySelector('#tab-submissions')).toBeNull();
  });
  it('the Description tab lists what a passing run must show, minimum uses and the required order included, in plain words', async () => {
    mocks.detail.mockResolvedValue({ constraints: { language: 'python', simulationCriteria: { version: 1, endsAtHome: true, minCounts: { move_joint: 2 }, sequence: ['home', 'gripper:open', 'move_joint:shoulder_pan', 'gripper:close'] } } });
    await open('/python-lab?assignment=ca-1');
    const criteria = text('run-criteria') ?? '';
    expect(criteria).toContain('Returns to Home');
    expect(criteria).toContain('Uses Move joint at least 2 times');
    expect(criteria).toContain('Home → Open gripper → Move shoulder pan → Close gripper');
    expect(criteria).not.toContain('gripper:open');
  });
  it('opens hints one at a time, only when asked', async () => {
    mocks.detail.mockResolvedValue({ constraints: { language: 'python', hints: ['Think first', 'Use these commands', 'Small example'] } });
    await open('/python-lab?assignment=ca-1');
    expect(container.textContent).not.toContain('Think first');
    await act(async () => { button('Show hint 1 of 3').click(); });
    expect(text('hints-panel')).toContain('Think first');
    expect(container.textContent).not.toContain('Use these commands');
    await act(async () => { button('Show hint 2 of 3').click(); });
    expect(text('hints-panel')).toContain('Use these commands');
    expect(container.textContent).not.toContain('Small example');
  });
  it('shows no hint when the server sends none', async () => {
    mocks.detail.mockResolvedValue({ constraints: { language: 'python', hintsEnabled: false } });
    await open('/python-lab?assignment=ca-1');
    expect(text('no-hints')).toContain('no hints');
  });
  it('lists the attempts and keeps an unreleased grade private', async () => {
    mocks.history.mockResolvedValue([{ id: 'at-1', attempt_number: 1, submitted_at: '2026-12-05T01:00:00Z', grading_released: false, score: 9, passed: true }]);
    await open('/python-lab?assignment=ca-1');
    expect(text('submissions-panel')).toContain('Attempt 1');
    expect(text('submissions-panel')).toContain('Waiting for your instructor');
    expect(text('submissions-panel')).not.toContain('score 9');
  });
});
