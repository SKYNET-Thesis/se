// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PythonLab } from './PythonLab';
import recorded from '../lib/__fixtures__/mujoco-trajectory.v1.json';

// Regression tests for "Run & Evaluate": ONE click starts the simulation, the Digital Twin opens by itself and replays the trajectory the MuJoCo engine
// reported. The trajectory below is RECORDED from the Edge engine (lib/__fixtures__/mujoco-trajectory.v1.json); only the WebGL viewer is replaced.
const mocks = vi.hoisted(() => ({ create: vi.fn(), get: vi.fn(), list: vi.fn(), assignments: vi.fn(), submit: vi.fn(), cancel: vi.fn(), simulationStatus: vi.fn(), detail: vi.fn(), history: vi.fn() }));
vi.mock('../lib/api', async (original) => ({ ...(await original<typeof import('../lib/api')>()), assignmentApi: { detail: mocks.detail }, learnerApi: { attemptHistory: mocks.history } }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 's' } } }) }));
vi.mock('../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ organizationId: 'org-1', status: 'active', roleCode: 'student' }] }) }));
vi.mock('../components/learning/PythonEditor', () => ({ PythonEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <textarea data-testid="editor" value={value} onChange={(e) => onChange(e.target.value)} /> }));
vi.mock('../components/digital-twin/So101DigitalTwinViewer', () => ({ So101DigitalTwinViewer: ({ frame }: { frame: { measured: Array<{ position: number }> } }) => <div data-testid="viewer" data-pan={frame.measured[0].position.toFixed(2)} /> }));
vi.mock('../components/robot/RobotExecutionPanel', () => ({ MyRobotExecutions: () => null }));
vi.mock('../lib/pythonLabApi', () => ({ pythonLabApi: { list: mocks.list, assignments: mocks.assignments, create: mocks.create, get: mocks.get, submit: mocks.submit, cancel: mocks.cancel, simulationStatus: mocks.simulationStatus } }));

const assignment = { classroomAssignmentId: 'ca-1', title: 'Wave the arm', instructions: 'Wave twice', dueAt: null, classroomName: 'Class A', organizationId: 'org-9', maxAttempts: 3 };
const job = (state: string, over: Record<string, unknown> = {}) => ({ id: 'job-1', organizationId: 'org-9', state, source: 'robot.home()', plan: { steps: [] }, stdout: '', diagnostic: null, result: { assignmentContext: { classroomAssignmentId: 'ca-1' } }, attempts: 1, cancelRequested: false, createdAt: '2026-12-07T00:00:00Z', finishedAt: null, assignmentContext: { classroomAssignmentId: 'ca-1' }, submission: null, ...over });
const evaluated = (verdict: string, engine = 'mujoco') => job('COMPLETED', { finishedAt: '2026-12-07T00:00:09Z', result: { simulation: engine === 'mujoco' ? recorded.passed : { engine }, evaluation: { verdict, reason: verdict === 'PASS' ? null : 'NO_CRITERIA', engine, criteriaVersion: 1, checks: [] } } });

describe('PythonLab: Run & Evaluate', () => {
  let root: Root; let container: HTMLDivElement;
  const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent;
  const el = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
  const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const open = async (url = '/python-lab?assignment=ca-1') => { await act(async () => { root.render(<MemoryRouter initialEntries={[url]}><PythonLab /></MemoryRouter>); }); await flush(); };
  const type = async (value: string) => { await act(async () => { const area = el('editor') as HTMLTextAreaElement; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value); area.dispatchEvent(new Event('input', { bubbles: true })); }); };

  beforeEach(() => {
    vi.useFakeTimers(); localStorage.clear();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    mocks.assignments.mockResolvedValue([assignment]); mocks.list.mockResolvedValue([]); mocks.detail.mockResolvedValue({ constraints: { starterCode: 'robot.home()' } }); // the editor holds the code the mocked jobs ran
    mocks.history.mockResolvedValue([]);
    mocks.create.mockResolvedValue(job('CREATED')); mocks.get.mockResolvedValue(job('CREATED')); mocks.cancel.mockResolvedValue(job('CANCELLED', { finishedAt: '2026-12-07T00:00:05Z' }));
    mocks.simulationStatus.mockResolvedValue({ edgeOnline: true, lastSeenAt: null, windowSeconds: 60 });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); vi.clearAllMocks(); });

  it.each([
    ['no attempt left', 3, [1, 2, 3].map(() => ({ status: 'evaluated', grading_released: true })), 'No submissions left – practice runs are not submitted.'],
    ['one still being evaluated', 3, [{ status: 'submitted', grading_released: false }], 'Your last submission is being evaluated. You can practice, but not submit again yet.'],
  ])('%s: the program still runs, Submit is disabled and says why', async (_name, max, attempts, reason) => {
    mocks.history.mockResolvedValue(attempts); mocks.detail.mockResolvedValue({ constraints: { starterCode: 'robot.home()' }, max_attempts: max, learning_objectives: [] });
    mocks.get.mockResolvedValue(evaluated('PASS'));
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); }); await flush(1500);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(button('Submit to assignment')!.disabled).toBe(true);
    expect(el('submit-panel')!.textContent).toContain(reason);
  });

  it('a run of older code is a previous result: no old ERROR or PASS is claimed for the code in the editor', async () => {
    mocks.list.mockResolvedValue([job('FAILED', { diagnostic: 'elbow_flex target 500 is outside the limits', finishedAt: '2026-12-07T00:00:09Z' })]);
    await open();
    expect(text('sim-status')).toBe('ERROR'); // the editor holds exactly the code that ran
    await type('robot.home()\nrobot.wait(1)\n');
    expect(text('sim-status')).toBe('Previous result — Code modified');
    expect(text('run-phase')).toMatch(/^Previous run: /);
    expect(text('previous-note')).toContain('Previous result — Code modified');
    expect(container.querySelector('#panel-console [role="alert"]')).toBeNull();
    expect(text('results-drawer')).toContain('Runtime error'); // the old error is still there to read
    await type('robot.home()');
    expect(text('sim-status')).toBe('ERROR');
  });

  it('the button is "Run & Evaluate" and there is no Preview anywhere: the twin does not wait for a second click', async () => {
    await open();
    expect(button('Run & Evaluate')).toBeDefined();
    expect(button('Run simulation')).toBeUndefined();
    expect(container.textContent).not.toMatch(/preview/i);
  });

  it('one click creates one job, opens the Digital Twin and replays the MuJoCo trajectory by itself; nothing is submitted', async () => {
    mocks.get.mockResolvedValueOnce(job('SIMULATING')).mockResolvedValue(evaluated('PASS'));
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledWith('t', expect.objectContaining({ classroomAssignmentId: 'ca-1', organizationId: 'org-9' }));
    expect(el('viewer')).toBeNull(); // nothing to replay yet: no empty or earlier preview is opened
    expect(text('run-phase')).toContain('Queued');
    expect(button('Pause')).toBeUndefined(); // no data yet: nothing is animated
    await flush(1500); expect(text('run-phase')).toContain('Simulating');
    await flush(1500); // the job completes with the recorded trajectory
    expect(text('run-phase')).toBe('Completed');
    expect(button('Pause')).toBeDefined(); // playing, without Play or Preview
    const pan = () => Number(el('viewer')!.dataset.pan);
    const before = pan();
    await flush(2000);
    expect(pan()).not.toBe(before);
    expect(el('evaluation-card')?.getAttribute('data-verdict')).toBe('PASS');
    expect(text('sim-status')).toBe('PASS');
    expect(el('results-drawer')?.getAttribute('data-open')).toBe('true');
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it('before the first run there is no Digital Twin, no 3D viewer, and the results drawer is closed', async () => {
    await open();
    expect(el('viewer')).toBeNull();
    expect(el('twin-panel')!.parentElement!.className).toContain('hidden');
    expect(el('results-drawer')?.getAttribute('data-open')).toBe('false');
    expect(button('Show Digital Twin')).toBeUndefined();
  });

  it('editing after a run marks the replay STALE and keeps it; running again clears the mark', async () => {
    mocks.create.mockResolvedValueOnce(evaluated('PASS')).mockResolvedValueOnce(job('COMPLETED', { id: 'job-2', source: 'robot.wait(1)', result: { simulation: recorded.passed } }));
    await open();
    await type('robot.home()');
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    expect(el('stale-badge')).toBeNull();
    await type('robot.wait(1)');
    expect(text('stale-badge')).toBe('STALE');
    expect(el('viewer')).not.toBeNull();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    expect(el('stale-badge')).toBeNull();
  });

  it('a failed run after a good one keeps the old replay, labelled as an earlier run', async () => {
    mocks.create.mockResolvedValueOnce(evaluated('PASS')).mockResolvedValueOnce(job('FAILED', { id: 'job-2', diagnostic: { kind: 'simulation', code: 'COLLISION', message: 'self-collision' } }));
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    expect(text('sim-status')).toBe('ERROR');
    expect(text('replay-note')).toContain('earlier run');
  });

  it('the twin can go fullscreen in the page with the same viewer, and Escape closes it', async () => {
    mocks.create.mockResolvedValue(evaluated('PASS'));
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    const viewer = el('viewer');
    await act(async () => { button('Fullscreen')!.click(); });
    expect(el('twin-panel')!.getAttribute('data-fullscreen')).toBe('true');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(el('twin-panel')!.getAttribute('data-fullscreen')).toBe('false');
    expect(el('viewer')).toBe(viewer);
    expect(container.querySelectorAll('[data-testid="viewer"]').length).toBe(1);
  });

  it('a double click, and a click while the run is active, create a single job', async () => {
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); button('Run & Evaluate')!.click(); });
    await flush();
    await act(async () => { button('Run & Evaluate')?.click(); });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(button('Run & Evaluate')?.disabled).toBe(true);
  });

  it('a run on the mock engine is NOT EVALUATED and the page never says PASS', async () => {
    mocks.create.mockResolvedValue(evaluated('PASS', 'mock'));
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    expect(text('sim-status')).toBe('NOT EVALUATED');
    expect(el('evaluation-card')?.getAttribute('data-verdict')).toBe('NOT_EVALUATED');
    const workspace = container.querySelector('[aria-label="Simulation workspace"]')?.textContent ?? '';
    expect(workspace.length).toBeGreaterThan(0);
    expect(workspace).not.toMatch(/\bPASS(ED)?\b/i); // the run area: description text elsewhere may legitimately say "pass"
    expect(workspace).not.toMatch(/Simulation passed/i);
  });

  it('a failed run shows why, is never PASS, and the same program can be run again with a new job', async () => {
    mocks.create.mockResolvedValueOnce(job('FAILED', { finishedAt: '2026-12-07T00:00:03Z', diagnostic: { kind: 'simulation', code: 'COLLISION', message: 'self-collision at t=1.2s' } })).mockResolvedValueOnce(job('CREATED', { id: 'job-2' }));
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    expect(text('sim-status')).toBe('ERROR');
    expect(container.textContent).toContain('self-collision');
    expect(container.textContent).not.toMatch(/\bPASS\b/);
    expect(button('Run & Evaluate')?.disabled).toBe(false);
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create.mock.calls[0][1].idempotencyKey).not.toBe(mocks.create.mock.calls[1][1].idempotencyKey);
  });

  it('Edge offline: the run stays queued, the page says so after 20 s and the student can cancel', async () => {
    mocks.simulationStatus.mockResolvedValue({ edgeOnline: false, lastSeenAt: null, windowSeconds: 60 });
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush(21_000);
    expect(el('run-notice')?.getAttribute('data-kind')).toBe('edge-offline');
    expect(el('run-notice')?.textContent).toMatch(/offline/i);
    expect(mocks.simulationStatus).toHaveBeenCalledWith('t', 'org-9');
    await act(async () => { Array.from(container.querySelectorAll('button')).filter((b) => b.textContent?.includes('Cancel run'))[0].click(); });
    await flush();
    expect(mocks.cancel).toHaveBeenCalledWith('t', 'job-1');
    expect(text('run-phase')).toContain('Cancelled');
  });

  it('a timed-out run (no Edge picked it up) is an error with the existing explanation, never a pass', async () => {
    mocks.create.mockResolvedValue(job('TIMED_OUT', { finishedAt: '2026-12-07T01:00:00Z' }));
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    expect(text('sim-status')).toBe('ERROR');
    expect(container.textContent).toContain('No Edge device picked up this program in time');
  });

  it('starts from the assignment\'s own starter code, keeps a student draft, and Reset goes back to the assignment starter', async () => {
    mocks.detail.mockResolvedValue({ id: 'ca-1', constraints: { language: 'python', starterCode: 'robot.home()\nrobot.move_joint("shoulder_pan", 20, 2)\n' } });
    await open();
    expect((el('editor') as HTMLTextAreaElement).value).toContain('shoulder_pan", 20, 2');
    await type('robot.home()  # mine');
    expect((el('editor') as HTMLTextAreaElement).value).toBe('robot.home()  # mine');
    await act(async () => { button('Reset')!.click(); });
    expect((el('editor') as HTMLTextAreaElement).value).toContain('shoulder_pan", 20, 2');
    // a draft the student typed wins over the starter on the next visit
    await type('robot.home()  # mine');
    await act(async () => { root.render(null); });
    await open();
    expect((el('editor') as HTMLTextAreaElement).value).toBe('robot.home()  # mine');
  });

  it('falls back to the generic starter when the assignment has none', async () => {
    mocks.detail.mockResolvedValue({ id: 'ca-1', constraints: { language: 'python' } });
    await open();
    expect((el('editor') as HTMLTextAreaElement).value).toContain('VISTA Python Lab');
  });

  it('a FAIL run cannot be handed in: Submit is disabled and the reason sits next to it', async () => {
    mocks.list.mockResolvedValue([evaluated('FAIL')]);
    await open();
    expect(button('Submit to assignment')!.disabled).toBe(true);
    expect(button('Submit to assignment')!.getAttribute('aria-describedby')).toBe('submit-blocked-reason');
    expect(el('submit-panel')!.textContent).toContain('Your last run did not meet the assignment criteria.');
  });

  it('an automatically marked hand-in says the practice is complete, not that the instructor will grade it', async () => {
    mocks.list.mockResolvedValue([{ ...evaluated('PASS'), submission: { submissionId: 's1', attemptId: 'at-1', autoGraded: true } }]);
    await open('/python-lab?assignment=ca-1&attempt=at-1');
    expect(text('submitted-note')).toContain('this practice is complete');
  });

  it('Run and Submit are independent: after a finished run the student submits explicitly, and only then', async () => {
    mocks.create.mockResolvedValue(evaluated('PASS'));
    mocks.submit.mockResolvedValue({});
    await open();
    await act(async () => { button('Run & Evaluate')!.click(); });
    await flush();
    expect(mocks.submit).not.toHaveBeenCalled();
    await act(async () => { button('Submit to assignment')!.click(); });
    await flush();
    expect(mocks.submit).toHaveBeenCalledWith('t', 'job-1', { classroomAssignmentId: 'ca-1', reflection: undefined });
  });
});
