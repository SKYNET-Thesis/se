// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSimulationRun, type SimulationRun, type SimulationRunOptions } from './useSimulationRun';

const mocks = vi.hoisted(() => ({ create: vi.fn(), get: vi.fn(), cancel: vi.fn(), simulationStatus: vi.fn() }));
vi.mock('../lib/pythonLabApi', () => ({ pythonLabApi: mocks }));

const job = (state: string, over: Record<string, unknown> = {}) => ({ id: 'job-1', organizationId: 'org-1', state, source: 'robot.home()', plan: null, stdout: '', diagnostic: null, result: null, attempts: 1, cancelRequested: false, createdAt: '2026-12-07T00:00:00Z', finishedAt: null, ...over });
const base: SimulationRunOptions = { token: 't', organizationId: 'org-1' };

describe('useSimulationRun', () => {
  let root: Root; let container: HTMLDivElement; let latest: SimulationRun;
  function Harness({ options }: { options: SimulationRunOptions }) { latest = useSimulationRun(options); return null; }
  const mount = async (options: SimulationRunOptions = base) => { await act(async () => { root.render(<Harness options={options} />); }); };
  const advance = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    mocks.create.mockResolvedValue(job('CREATED')); mocks.get.mockResolvedValue(job('CREATED')); mocks.cancel.mockResolvedValue(job('CANCELLED'));
    mocks.simulationStatus.mockResolvedValue({ edgeOnline: true, lastSeenAt: null, windowSeconds: 60 });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.useRealTimers(); vi.clearAllMocks(); });

  it('creates exactly one job when Run is triggered twice in the same tick (double click)', async () => {
    await mount();
    await act(async () => { await Promise.all([latest.run('robot.home()'), latest.run('robot.home()')]); });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(latest.job?.id).toBe('job-1');
  });

  it('creates nothing while a run is already queued or running', async () => {
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await act(async () => { await latest.run('robot.home()'); await latest.run('robot.wait(1)'); });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(latest.active).toBe(true);
    expect(latest.busy).toBe(true);
  });

  it('sends the organization, lesson reference and assignment the page configured, with an idempotency key', async () => {
    await mount({ ...base, lessonRef: 'Course / Lesson', classroomAssignmentId: 'ca-1' });
    await act(async () => { await latest.run('robot.home()'); });
    expect(mocks.create).toHaveBeenCalledWith('t', expect.objectContaining({ organizationId: 'org-1', source: 'robot.home()', lessonRef: 'Course / Lesson', classroomAssignmentId: 'ca-1', idempotencyKey: expect.stringMatching(/.{8,}/) }));
  });

  it('keeps the same idempotency key when a failed request is retried with the same program', async () => {
    mocks.create.mockRejectedValueOnce(new Error('network down')).mockResolvedValue(job('CREATED'));
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    expect(latest.error).toBeTruthy();
    expect(latest.busy).toBe(false);
    await act(async () => { await latest.run('robot.home()'); });
    const keys = mocks.create.mock.calls.map((c) => c[1].idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(latest.error).toBeNull();
  });

  it('uses a NEW key after the previous run finished, so a failed or timed-out program can be run again', async () => {
    mocks.create.mockResolvedValueOnce(job('TIMED_OUT', { finishedAt: '2026-12-07T01:00:00Z' })).mockResolvedValueOnce(job('CREATED', { id: 'job-2' }));
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    expect(latest.active).toBe(false);
    await act(async () => { await latest.run('robot.home()'); });
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create.mock.calls[0][1].idempotencyKey).not.toBe(mocks.create.mock.calls[1][1].idempotencyKey);
    expect(latest.job?.id).toBe('job-2');
  });

  it('uses a new key when the program changes', async () => {
    mocks.create.mockResolvedValueOnce(job('COMPLETED')).mockResolvedValueOnce(job('COMPLETED', { id: 'job-2' }));
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await act(async () => { await latest.run('robot.wait(1)'); });
    expect(mocks.create.mock.calls[0][1].idempotencyKey).not.toBe(mocks.create.mock.calls[1][1].idempotencyKey);
  });

  it('polls the job while it is active and stops once it is terminal', async () => {
    mocks.get.mockResolvedValueOnce(job('SIMULATING')).mockResolvedValue(job('COMPLETED', { finishedAt: '2026-12-07T00:00:09Z' }));
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await advance(1500); expect(latest.job?.state).toBe('SIMULATING');
    await advance(1500); expect(latest.job?.state).toBe('COMPLETED');
    expect(latest.active).toBe(false);
    const calls = mocks.get.mock.calls.length;
    await advance(10_000);
    expect(mocks.get.mock.calls.length).toBe(calls);
  });

  it('never lets a late poll response of an older job replace the job being shown', async () => {
    let release: (j: unknown) => void = () => undefined;
    mocks.get.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await advance(1500); // poll for job-1 is now in flight
    act(() => latest.select(job('COMPLETED', { id: 'job-9' }) as never));
    await act(async () => { release(job('SIMULATING')); await Promise.resolve(); });
    expect(latest.job?.id).toBe('job-9');
  });

  it('after 20 s still queued it asks the server for the Edge status: offline is reported as such', async () => {
    mocks.simulationStatus.mockResolvedValue({ edgeOnline: false, lastSeenAt: null, windowSeconds: 60 });
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await advance(19_000); expect(latest.notice).toBeNull();
    await advance(1_500);
    expect(mocks.simulationStatus).toHaveBeenCalledWith('t', 'org-1');
    expect(latest.notice?.kind).toBe('edge-offline');
    expect(latest.notice?.message).toMatch(/offline/i);
  });

  it('a queued run with a reachable Edge only says it is still waiting; an unreachable status endpoint does not hide the delay', async () => {
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await advance(21_000);
    expect(latest.notice?.kind).toBe('queue-slow');
    mocks.simulationStatus.mockRejectedValue(new Error('boom'));
    await act(async () => { latest.select(job('CREATED', { id: 'job-3' }) as never); });
    await advance(21_000);
    expect(latest.notice?.kind).toBe('queue-slow');
  });

  it('clears the queue notice as soon as the Edge picks the job up', async () => {
    mocks.simulationStatus.mockResolvedValue({ edgeOnline: false, lastSeenAt: null, windowSeconds: 60 });
    mocks.get.mockResolvedValue(job('VALIDATING'));
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await advance(1_400); // before the 1.5 s poll
    expect(latest.notice).toBeNull();
    await advance(200); // poll now sees VALIDATING
    expect(latest.job?.state).toBe('VALIDATING');
    await advance(25_000);
    expect(latest.notice?.kind).not.toBe('edge-offline');
  });

  it('warns when a started run takes far longer than the simulator limits', async () => {
    mocks.get.mockResolvedValue(job('SIMULATING'));
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await advance(1_600); expect(latest.job?.state).toBe('SIMULATING'); // the 60 s timer starts when the run starts
    await advance(58_000); expect(latest.notice).toBeNull();
    await advance(3_000);
    expect(latest.notice?.kind).toBe('run-slow');
  });

  it('reports a lost connection while polling, and recovers by itself', async () => {
    mocks.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(job('SIMULATING'));
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await advance(1500); expect(latest.notice?.kind).toBe('poll-failed');
    await advance(1500); expect(latest.notice?.kind).not.toBe('poll-failed');
    expect(latest.job?.state).toBe('SIMULATING');
  });

  it('cancel() asks the server and shows the result', async () => {
    await mount();
    await act(async () => { await latest.run('robot.home()'); });
    await act(async () => { await latest.cancel(); });
    expect(mocks.cancel).toHaveBeenCalledWith('t', 'job-1');
    expect(latest.job?.state).toBe('CANCELLED');
    expect(latest.active).toBe(false);
  });

  it('refuses to run without an active student membership and reports why', async () => {
    await mount({ ...base, organizationId: null });
    await act(async () => { await latest.run('robot.home()'); });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(latest.error).toMatch(/membership/i);
  });

  it('reload() refreshes the selected job (used after a submission)', async () => {
    await mount();
    act(() => latest.select(job('COMPLETED') as never));
    mocks.get.mockResolvedValue(job('COMPLETED', { submission: { submissionId: 'sub-1' } }));
    await act(async () => { await latest.reload(); });
    expect((latest.job as { submission?: { submissionId?: string } }).submission?.submissionId).toBe('sub-1');
  });
});
