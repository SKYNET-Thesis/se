// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SimulationRunPanel } from './SimulationRunPanel';
import type { RunNotice } from '../../hooks/useSimulationRun';
import type { PythonJob } from '../../lib/pythonLabModel';
import recorded from '../../lib/__fixtures__/mujoco-trajectory.v1.json';

// Only the WebGL viewer is replaced. SimulationPlayback (auto-play, Replay) is the real component, fed with a trajectory
// RECORDED from the Edge MuJoCo engine (lib/__fixtures__/mujoco-trajectory.v1.json): nothing here is a hand-made animation.
vi.mock('../digital-twin/So101DigitalTwinViewer', () => ({ So101DigitalTwinViewer: ({ frame }: { frame: { measured: Array<{ position: number }> } }) => <div data-testid="viewer" data-pan={frame.measured[0].position.toFixed(2)} /> }));

const job = (state: string, over: Partial<PythonJob> = {}) => ({ id: 'job-1', organizationId: 'org-1', state, source: 'robot.home()', plan: { steps: [] }, stdout: '', diagnostic: null, result: null, attempts: 1, cancelRequested: false, createdAt: '2026-12-07T00:00:00Z', finishedAt: null, ...over }) as PythonJob;
const mujocoRun = (verdict: 'PASS' | 'FAIL' | 'NOT_EVALUATED', over: Record<string, unknown> = {}) => job('COMPLETED', {
  result: { simulation: recorded.passed, evaluation: { verdict, reason: verdict === 'PASS' ? null : verdict === 'FAIL' ? 'CRITERIA_NOT_MET' : 'NO_CRITERIA', engine: 'mujoco', criteriaVersion: 1, checks: [], ...over } } as PythonJob['result'],
});

describe('SimulationRunPanel', () => {
  let root: Root; let container: HTMLDivElement;
  const render = async (props: Partial<React.ComponentProps<typeof SimulationRunPanel>> = {}) => {
    await act(async () => { root.render(<SimulationRunPanel job={null} starting={false} notice={null} {...props} />); });
  };
  const text = () => container.textContent ?? '';
  const q = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(label));

  beforeEach(() => { vi.useFakeTimers(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); });

  it('before any run: says to Run & Evaluate, shows an empty Digital Twin and no evaluation', async () => {
    await render();
    expect(q('run-phase')?.textContent).toContain('Not run yet');
    expect(q('playback-empty')?.textContent).toContain('Run & Evaluate');
    expect(q('evaluation-card')).toBeNull();
    expect(q('viewer')).not.toBeNull(); // the Digital Twin is there from the start: nothing to open
  });

  it('shows Starting while the request is in flight', async () => {
    await render({ starting: true });
    expect(q('run-phase')?.textContent).toContain('Starting');
  });

  it.each([['CREATED', 'Queued'], ['VALIDATING', 'Running in the sandbox'], ['SIMULATING', 'Simulating']])('active state %s is shown as "%s" and the replay is announced, not faked', async (state, label) => {
    await render({ job: job(state) });
    expect(q('run-phase')?.textContent).toContain(label);
    expect(q('playback-empty')?.textContent).toContain('replay starts by itself');
    expect(q('evaluation-card')).toBeNull();
    expect(button('Pause')).toBeUndefined(); // nothing is animating without data
  });

  it('plays the recorded MuJoCo trajectory by itself when the run completes: no Preview, no Play click', async () => {
    await render({ job: job('SIMULATING') });
    await render({ job: mujocoRun('PASS') });
    expect(button('Pause')).toBeDefined(); // playing
    expect(q('replay-status')?.textContent).toBe('Simulation completed — replaying');
    const pan = () => Number((q('viewer') as HTMLElement).dataset.pan);
    const start = pan();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(pan()).not.toBe(start); // the arm moved, driven by the recorded samples
    expect(q('playback-time')?.textContent).not.toMatch(/^0\.0 /);
  });

  it('Replay restarts the same trajectory from its first sample', async () => {
    await render({ job: mujocoRun('PASS') });
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(button('Play')).toBeDefined(); // finished
    expect(q('replay-status')?.textContent).toBe('Replay completed');
    await act(async () => { button('Replay')!.click(); });
    expect(button('Pause')).toBeDefined();
    expect(q('replay-status')?.textContent).toBe('Simulation completed — replaying');
    expect(q('playback-time')?.textContent).toMatch(/^0\.[0-9] \//);
  });

  it('PASS: green verdict and the passed checks', async () => {
    await render({ job: mujocoRun('PASS', { checks: [{ id: 'finalPose.shoulder_pan', status: 'pass', message: 'shoulder_pan ended at 30° (target 30° ± 5°).' }] }) });
    const card = q('evaluation-card')!;
    expect(card.getAttribute('data-verdict')).toBe('PASS');
    expect(card.textContent).toContain('shoulder_pan ended at 30°');
  });

  it('FAIL: names what was not met', async () => {
    await render({ job: mujocoRun('FAIL', { checks: [{ id: 'finalPose.shoulder_pan', status: 'fail', message: 'shoulder_pan ended at 12° but the target is 30° ± 5°.' }, { id: 'requiredOps.gripper', status: 'pass', message: 'The program uses gripper.' }] }) });
    const card = q('evaluation-card')!;
    expect(card.getAttribute('data-verdict')).toBe('FAIL');
    expect(card.textContent).toContain('12° but the target is 30°');
    expect(card.textContent).toMatch(/does not meet/i);
  });

  it('a mock-engine run is NOT EVALUATED and the word PASS appears nowhere, even if a verdict claims it', async () => {
    const mock = job('COMPLETED', { result: { simulation: { engine: 'mock' }, evaluation: { verdict: 'PASS', reason: null, engine: 'mock', criteriaVersion: 1, checks: [] } } as PythonJob['result'] });
    await render({ job: mock });
    expect(q('evaluation-card')?.getAttribute('data-verdict')).toBe('NOT_EVALUATED');
    expect(text()).toContain('test engine');
    expect(text()).not.toMatch(/\bPASS\b/);
    expect(q('playback-empty')?.textContent).toContain('no motion samples');
  });

  it.each([['NO_CRITERIA', 'No automatic grading for free practice'], ['EVIDENCE_MISSING', 'did not report'], ['CRITERIA_INVALID', 'not set up correctly']])('NOT_EVALUATED (%s) explains itself', async (reason, phrase) => {
    await render({ job: mujocoRun('NOT_EVALUATED', { reason }) });
    expect(q('evaluation-card')?.textContent).toContain(phrase);
  });

  it('an assignment without criteria is not called free practice', async () => {
    await render({ job: { ...mujocoRun('NOT_EVALUATED'), assignmentContext: { classroomAssignmentId: 'ca-1' } } as PythonJob });
    expect(q('evaluation-card')?.textContent).toContain('không có đánh giá tự động');
    expect(q('evaluation-card')?.textContent).not.toContain('Free practice');
  });

  it('a PASS that checked no joint angle says so, and each check is labelled', async () => {
    await render({ job: mujocoRun('PASS', { checks: [{ id: 'requiredOps.move_joint', status: 'pass', expected: true, actual: true, message: 'The program uses move_joint.' }] }) });
    expect(q('angles-not-checked')).not.toBeNull();
    expect(text()).toContain('Passed: The program uses move_joint.');
    await render({ job: mujocoRun('PASS', { checks: [{ id: 'reachedPose.shoulder_pan', status: 'pass', expected: {}, actual: 20, message: 'ok' }] }) });
    expect(q('angles-not-checked')).toBeNull();
  });

  it('a run made before evaluation existed is not presented as passed', async () => {
    await render({ job: job('COMPLETED', { result: { simulation: recorded.passed } as PythonJob['result'] }) });
    expect(q('evaluation-card')?.getAttribute('data-verdict')).toBe('NOT_EVALUATED');
    expect(text()).not.toMatch(/\bPASS\b/);
  });

  it('a failed, timed-out or cancelled run has a phase but no evaluation card and no PASS', async () => {
    for (const [state, label] of [['FAILED', 'Failed'], ['TIMED_OUT', 'Timed out'], ['CANCELLED', 'Cancelled']] as const) {
      await render({ job: job(state) });
      expect(q('run-phase')?.textContent).toContain(label);
      expect(q('evaluation-card')).toBeNull();
      expect(text()).not.toMatch(/\bPASS\b/);
    }
  });

  it('a failed run still replays what the simulator recorded up to the failure', async () => {
    await render({ job: job('FAILED', { diagnostic: recorded.failed as PythonJob['diagnostic'] }) });
    expect(button('Pause')).toBeDefined();
    expect(container.textContent).toContain('replay stops where the run stopped');
  });

  it('shows a notice and offers Cancel only while the run is active', async () => {
    const onCancel = vi.fn();
    const notice: RunNotice = { kind: 'edge-offline', message: 'The Simulation Edge appears to be offline.' };
    await render({ job: job('CREATED'), notice, onCancel });
    expect(q('run-notice')?.textContent).toContain('offline');
    await act(async () => { button('Cancel run')!.click(); });
    expect(onCancel).toHaveBeenCalledTimes(1);
    await render({ job: job('TIMED_OUT'), notice, onCancel });
    expect(button('Cancel run')).toBeUndefined();
  });

  it('says that evaluating does not submit or grade, and has no submit control of its own', async () => {
    await render({ job: mujocoRun('PASS') });
    expect(q('evaluation-card')?.textContent).toMatch(/does not submit/i);
    expect(Array.from(container.querySelectorAll('button')).some((b) => /submit/i.test(b.textContent ?? ''))).toBe(false);
  });
});
