// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import * as Blockly from 'blockly';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlocklyLab } from './BlocklyLab';
import { registerVistaBlocks } from '../components/studio/blocklyConfig';
import recorded from '../lib/__fixtures__/mujoco-trajectory.v1.json';

const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const hadActFlag = 'IS_REACT_ACT_ENVIRONMENT' in actGlobal; const priorActFlag = actGlobal.IS_REACT_ACT_ENVIRONMENT;
actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
// singleFork runs every file in one process: put the global back so this file cannot change how other files' React behaves.
afterAll(() => { if (hadActFlag) actGlobal.IS_REACT_ACT_ENVIRONMENT = priorActFlag; else delete actGlobal.IS_REACT_ACT_ENVIRONMENT; });

// Blockly Lab: blocks -> generated Python -> ONE Run & Evaluate -> Digital Twin replays the MuJoCo trajectory by itself -> explicit Submit.
// The trajectory is RECORDED from the Edge MuJoCo engine (lib/__fixtures__); only the WebGL viewer and the Blockly canvas chrome are replaced. The block edits go
// through a real (headless) Blockly workspace, so serialization and the generator are the real ones.
const mocks = vi.hoisted(() => ({ history: vi.fn(), create: vi.fn(), get: vi.fn(), list: vi.fn(), assignments: vi.fn(), submit: vi.fn(), cancel: vi.fn(), simulationStatus: vi.fn(), detail: vi.fn(), onChange: null as null | ((e: unknown) => void), workspace: null as null | { ws: unknown } }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 's' } } }) }));
vi.mock('../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ organizationId: 'org-1', status: 'active', roleCode: 'student' }] }) }));
vi.mock('../components/learning/PythonEditor', () => ({ PythonEditor: ({ value, testId }: { value: string; testId?: string }) => <pre data-testid={testId}>{value}</pre> }));
vi.mock('../components/digital-twin/So101DigitalTwinViewer', () => ({ So101DigitalTwinViewer: ({ frame }: { frame: { measured: Array<{ position: number }> } }) => <div data-testid="viewer" data-pan={frame.measured[0].position.toFixed(2)} /> }));
vi.mock('../components/studio/BlocklyCanvas', () => ({
  BlocklyCanvas: ({ initialState, onReady, onChange }: { initialState: Record<string, unknown>; onReady: (ws: unknown) => void; onChange: (e: unknown) => void }) => {
    // One headless workspace per mounted canvas (re-renders of the page must not replace it).
    if (!mocks.workspace) { const ws = new Blockly.Workspace(); Blockly.serialization.workspaces.load(initialState, ws); mocks.workspace = { ws }; onReady(ws); } // like the real canvas: it loads what it is given
    mocks.onChange = onChange;
    return <div data-testid="canvas" />;
  },
}));
vi.mock('../lib/api', async (original) => ({ ...(await original<typeof import('../lib/api')>()), assignmentApi: { detail: mocks.detail }, learnerApi: { attemptHistory: mocks.history } }));
vi.mock('../lib/pythonLabApi', () => ({ pythonLabApi: { list: mocks.list, assignments: mocks.assignments, create: mocks.create, get: mocks.get, submit: mocks.submit, cancel: mocks.cancel, simulationStatus: mocks.simulationStatus } }));

const assignment = { classroomAssignmentId: 'ca-1', title: 'Wave with blocks', instructions: 'Wave twice', dueAt: null, classroomName: 'Class A', organizationId: 'org-9', maxAttempts: 3, language: 'blockly' };
const job = (state: string, over: Record<string, unknown> = {}) => ({ id: 'job-1', organizationId: 'org-9', state, source: '', plan: { steps: [] }, stdout: '', diagnostic: null, result: { assignmentContext: { classroomAssignmentId: 'ca-1' } }, attempts: 1, cancelRequested: false, createdAt: '2026-12-07T00:00:00Z', finishedAt: null, assignmentContext: { classroomAssignmentId: 'ca-1' }, submission: null, ...over });
const done = (verdict = 'PASS', engine = 'mujoco') => job('COMPLETED', { finishedAt: '2026-12-07T00:00:09Z', result: { assignmentContext: { classroomAssignmentId: 'ca-1' }, simulation: engine === 'mujoco' ? recorded.passed : { engine }, evaluation: { verdict, reason: verdict === 'PASS' ? null : 'ENGINE_NOT_MUJOCO', engine, criteriaVersion: 1, checks: [] } } });
const blocks = (...body: Array<Record<string, unknown>>) => ({ blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', x: 0, y: 0, next: { block: body.reduceRight<Record<string, unknown> | null>((next, b) => (next ? { ...b, next: { block: next } } : b), null) } }] } });
const home = { type: 'so101_home' };
const joint = (angle: number) => ({ type: 'so101_move_joint', fields: { JOINT: 'shoulder_pan', ANGLE: angle, SECONDS: 2 } });

describe('BlocklyLab', () => {
  let root: Root; let container: HTMLDivElement;
  const text = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent;
  const el = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
  const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  const open = async (url = '/blockly-lab?assignment=ca-1') => { await act(async () => { root.render(<MemoryRouter initialEntries={[url]}><BlocklyLab /></MemoryRouter>); }); await flush(); };
  /** The student builds this program on the canvas. */
  const build = async (state: Record<string, unknown>) => {
    await act(async () => {
      const ws = mocks.workspace!.ws as Blockly.Workspace;
      ws.clear(); Blockly.serialization.workspaces.load(state, ws);
      mocks.onChange!({ isUiEvent: false });
    });
  };

  beforeEach(() => {
    vi.useFakeTimers(); localStorage.clear(); registerVistaBlocks();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    mocks.assignments.mockResolvedValue([assignment]); mocks.list.mockResolvedValue([]);
    mocks.create.mockResolvedValue(job('CREATED')); mocks.get.mockResolvedValue(job('CREATED')); mocks.submit.mockResolvedValue({ submissionId: 's1', attemptId: 'a1', alreadySubmitted: false });
    mocks.simulationStatus.mockResolvedValue({ edgeOnline: true, lastSeenAt: null, windowSeconds: 60 });
    mocks.detail.mockResolvedValue({ constraints: { language: 'blockly' }, learning_objectives: [] });
    mocks.history.mockResolvedValue([]);
  });
  afterEach(async () => {
    act(() => root.unmount()); container.remove();
    // React's scheduler (shared by every file when they run in one process) queues its work with setImmediate, which the fake clock replaced: uninstalling the clock with that callback still pending leaves the scheduler believing a flush is under way, so later files never get their non-act renders flushed. Let the pending callbacks run first.
    await act(async () => { await vi.runOnlyPendingTimersAsync(); });
    vi.useRealTimers(); vi.clearAllMocks(); mocks.workspace = null;
  });

  it('an empty program cannot be run and says what to do', async () => {
    await open();
    expect(button('Run & Evaluate')!.disabled).toBe(true);
    expect(text('blockly-problems')).toContain('Add blocks');
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('shows the Python generated from the blocks', async () => {
    await open(); await build(blocks(home, joint(30)));
    expect(text('generated-python-editor')).toContain('robot.home()');
    expect(text('generated-python-editor')).toContain('robot.move_joint("shoulder_pan", 30, 2)');
  });

  it('one click creates ONE job with the generated Python, the Digital Twin replays the MuJoCo run by itself, nothing is submitted', async () => {
    mocks.get.mockResolvedValue(done());
    await open(); await build(blocks(home, joint(30)));
    await act(async () => { button('Run & Evaluate')!.click(); button('Run & Evaluate')!.click(); });
    await flush();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledWith('t', expect.objectContaining({ organizationId: 'org-9', classroomAssignmentId: 'ca-1', source: expect.stringContaining('robot.move_joint("shoulder_pan", 30, 2)') }));
    await flush(1500);
    expect(text('run-phase')).toBe('Completed');
    expect(button('Pause')).toBeDefined(); // playing without a Preview or Play click
    const pan = () => Number(el('viewer')!.dataset.pan);
    const before = pan(); await flush(2000);
    expect(pan()).not.toBe(before);
    expect(el('evaluation-card')?.getAttribute('data-verdict')).toBe('PASS');
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(container.textContent).not.toMatch(/preview/i);
  });

  it('a program outside the joint limits is refused before anything is sent', async () => {
    await open(); await build(blocks(joint(120)));
    expect(button('Run & Evaluate')!.disabled).toBe(true);
    expect(text('blockly-problems')).toContain('shoulder_pan must stay between');
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('a mock-engine run is NOT EVALUATED, never PASS', async () => {
    mocks.get.mockResolvedValue(done('NOT_EVALUATED', 'mock'));
    await open(); await build(blocks(home));
    await act(async () => { button('Run & Evaluate')!.click(); }); await flush(1500);
    expect(el('evaluation-card')?.getAttribute('data-verdict')).toBe('NOT_EVALUATED');
    expect(container.textContent).not.toMatch(/\bPASS\b/);
  });

  it.each([
    ['no attempt left', 3, [1, 2, 3].map(() => ({ status: 'evaluated', grading_released: true })), 'No submissions left – practice runs are not submitted.'],
    ['one still being evaluated', 3, [{ status: 'submitted', grading_released: false }], 'Your last submission is being evaluated. You can practice, but not submit again yet.'],
  ])('%s: the program still runs, Submit is disabled and says why', async (_name, max, attempts, reason) => {
    mocks.history.mockResolvedValue(attempts); mocks.detail.mockResolvedValue({ constraints: { language: 'blockly' }, max_attempts: max, learning_objectives: [] });
    mocks.get.mockResolvedValue(done());
    await open(); await build(blocks(home, joint(30)));
    await act(async () => { button('Run & Evaluate')!.click(); }); await flush(1500);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(button('Submit to assignment')!.disabled).toBe(true);
    expect(el('submit-panel')!.textContent).toContain(reason);
  });

  it('a FAIL run cannot be handed in: Submit is disabled with the reason beside it', async () => {
    mocks.get.mockResolvedValue(done('FAIL'));
    await open(); await build(blocks(home, joint(30)));
    await act(async () => { button('Run & Evaluate')!.click(); }); await flush(1500);
    expect(button('Submit to assignment')!.disabled).toBe(true);
    expect(el('submit-panel')!.textContent).toContain('Your last run did not meet the assignment criteria.');
  });

  it('Submit is a separate step: unavailable before a completed run, then hands in the run AND the blocks', async () => {
    mocks.get.mockResolvedValue(done());
    await open(); await build(blocks(home, joint(30)));
    expect(button('Submit to assignment')!.disabled).toBe(true);
    await act(async () => { button('Run & Evaluate')!.click(); }); await flush(1500);
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(button('Submit to assignment')!.disabled).toBe(false);
    await act(async () => { button('Submit to assignment')!.click(); }); await flush();
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    const [, jobId, body] = mocks.submit.mock.calls[0];
    expect(jobId).toBe('job-1');
    expect(body).toMatchObject({ classroomAssignmentId: 'ca-1' });
    expect(JSON.stringify(body.blocklyWorkspace)).toContain('so101_move_joint');
  });

  it('blocks edited AFTER the run: Submit still hands in the blocks that were run, not the later edit', async () => {
    mocks.get.mockResolvedValue(done());
    await open(); await build(blocks(home, joint(30)));
    await act(async () => { button('Run & Evaluate')!.click(); }); await flush(1500);
    await build(blocks(home, joint(75)));
    await act(async () => { button('Submit to assignment')!.click(); }); await flush();
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(mocks.submit.mock.calls[0][2].blocklyWorkspace);
    expect(sent).toContain('"ANGLE":30');
    expect(sent).not.toContain('"ANGLE":75');
  });

  it('starts from the assignment\'s starter workspace when the student has no draft, and shows its learning objectives', async () => {
    mocks.detail.mockResolvedValue({ constraints: { language: 'blockly', starterWorkspace: blocks(home, joint(40)) }, learning_objectives: ['Use Move Joint'] });
    await open();
    const loaded = JSON.stringify(Blockly.serialization.workspaces.save(mocks.workspace!.ws as Blockly.Workspace));
    expect(loaded).toContain('so101_move_joint'); expect(loaded).toContain('"ANGLE":40');
    expect(text('generated-python-editor')).toContain('robot.move_joint("shoulder_pan", 40, 2)');
    expect(container.querySelector('section[aria-label="Learning objectives"]')!.textContent).toContain('Use Move Joint');
  });

  it('the student\'s own draft wins over the starter workspace', async () => {
    localStorage.setItem('vista.blocklyLab.workspace.v1.ca-1', JSON.stringify(blocks(home)));
    mocks.detail.mockResolvedValue({ constraints: { language: 'blockly', starterWorkspace: blocks(home, joint(40)) }, learning_objectives: [] });
    await open();
    expect(JSON.stringify(Blockly.serialization.workspaces.save(mocks.workspace!.ws as Blockly.Workspace))).not.toContain('so101_move_joint');
  });

  it('a starter that is not a usable workspace falls back to the blank start block; a failed lookup too', async () => {
    mocks.detail.mockResolvedValue({ constraints: { language: 'blockly', starterWorkspace: { blocks: { blocks: [] } } } });
    await open();
    expect(JSON.stringify(Blockly.serialization.workspaces.save(mocks.workspace!.ws as Blockly.Workspace))).toContain('so101_start');
    await act(async () => { root.render(null); }); mocks.workspace = null; localStorage.clear();
    mocks.detail.mockRejectedValue(new Error('offline'));
    await open();
    expect(el('canvas')).not.toBeNull();
    expect(button('Run & Evaluate')).toBeDefined();
  });

  it('the workspace is kept as a draft per assignment', async () => {
    await open(); await build(blocks(home));
    expect(localStorage.getItem('vista.blocklyLab.workspace.v1.ca-1')).toContain('so101_home');
  });

  it('a Python assignment does not open here', async () => {
    mocks.assignments.mockResolvedValue([{ ...assignment, language: 'python' }]);
    await open(); await build(blocks(home));
    expect(container.textContent).toContain('not open for new runs');
    expect(button('Run & Evaluate')!.disabled).toBe(true);
  });

  it('without an assignment it is practice only: no Submit', async () => {
    await open('/blockly-lab');
    expect(button('Submit to assignment')).toBeUndefined();
  });

  it('Run & Evaluate is the one primary action; Submit is a separate, secondary control; instructions sit in a collapsible', async () => {
    await open();
    expect(button('Run & Evaluate')!.className).toContain('bg-accent');
    expect(button('Submit to assignment')!.className).not.toContain('bg-accent ');
    expect(button('Submit to assignment')!.closest('[data-testid="submit-panel"]')).not.toBeNull();
    const details = container.querySelector('details');
    expect(details?.querySelector('[data-testid="blockly-instructions"]')?.textContent).toContain('Wave twice');
    expect(details?.hasAttribute('open')).toBe(true); // short instructions start open
  });

  it('an empty program takes one compact line instead of a blank editor panel, and the editor appears once there is code', async () => {
    await open();
    expect(el('generated-python')?.querySelector('[data-testid="generated-python-editor"]')?.tagName).toBe('P');
    expect(el('generated-python')?.getBoundingClientRect().height ?? 0).toBeLessThan(400);
    await build(blocks(home));
    expect(el('generated-python-editor')?.tagName).toBe('PRE'); // the (mocked) editor
    expect(el('generated-python-panel')?.className).toContain('flex-1'); // the editor fills the side panel and scrolls inside it
    expect(text('generated-python-editor')).toContain('robot.home()');
  });

  it('the instructions list what a passing run must show; with no criteria there is no such list', async () => {
    await open();
    expect(el('run-criteria')).toBeNull();
    await act(async () => { root.render(null); });
    mocks.detail.mockResolvedValue({ constraints: { language: 'blockly', simulationCriteria: { version: 1, minCounts: { gripper: 2 }, sequence: ['home', 'wait'] } }, learning_objectives: [] });
    await open();
    expect(text('run-criteria')).toContain('Uses Gripper at least 2 times');
    expect(text('run-criteria')).toContain('Home → Wait');
  });

  describe('resizing the blocks and the results panel', () => {
    const divider = () => container.querySelector('[role="separator"][aria-label="Resize blocks and results"]') as HTMLElement | null;
    const narrow = (on: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: !on, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    afterEach(() => { vi.unstubAllGlobals(); });

    it('side by side with the panel open: the divider is there and the canvas has no fixed minimum height that would hold it back', async () => {
      narrow(false); await open();
      await act(async () => { button('Show panel')?.click(); });
      expect(button('Hide panel')).toBeDefined();
      expect(divider()).not.toBeNull();
      expect(el('blocks-canvas')!.className).not.toMatch(/min-h-\[/);
      expect(el('blocks-canvas')!.className).toContain('min-h-0');
      // the keyboard still moves it, within the SplitPane range
      const before = Number(divider()!.getAttribute('aria-valuenow'));
      await act(async () => { divider()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })); });
      expect(Number(divider()!.getAttribute('aria-valuenow'))).toBe(before - 2);
      await act(async () => { divider()!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
      expect(divider()!.getAttribute('aria-valuenow')).toBe('74');
    });

    it('with the panel hidden there is no divider to drag', async () => {
      narrow(false); await open();
      if (button('Hide panel')) await act(async () => { button('Hide panel')!.click(); });
      expect(button('Show panel')).toBeDefined();
      expect(divider()).toBeNull();
    });

    it('on a narrow screen the views are tabs, nothing to drag, and the canvas keeps its minimum height', async () => {
      narrow(true); await open();
      expect(container.querySelector('[role="tablist"][aria-label="Lab view"]')).not.toBeNull();
      expect(divider()).toBeNull();
      expect(el('blocks-canvas')!.className).toContain('min-h-[22rem]');
    });
  });
});
