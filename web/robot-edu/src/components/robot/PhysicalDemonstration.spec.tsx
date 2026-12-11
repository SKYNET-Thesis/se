// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import type { StudentRobotExecution } from '../../lib/robotExecutionApi';
import { PhysicalDemonstration, describeExecution } from './PhysicalDemonstration';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const had = 'IS_REACT_ACT_ENVIRONMENT' in g; const prior = g.IS_REACT_ACT_ENVIRONMENT; g.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => { if (had) g.IS_REACT_ACT_ENVIRONMENT = prior; else delete g.IS_REACT_ACT_ENVIRONMENT; });

const mocks = vi.hoisted(() => ({ forMySubmission: vi.fn() }));
vi.mock('../../lib/robotExecutionApi', () => ({ robotExecutionApi: { forMySubmission: mocks.forMySubmission } }));

const exec = (over: Partial<StudentRobotExecution> = {}): StudentRobotExecution => ({ id: 'e1', submissionId: 's1', state: 'APPROVED', engine: null, physical: true, startBefore: '2026-12-09T10:10:00Z', stepsDone: null, createdAt: '2026-12-09T10:00:00Z', finishedAt: null, note: null, ...over });

describe('PhysicalDemonstration (Student, read only)', () => {
  let root: Root; let container: HTMLDivElement;
  const show = async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => { root.render(<QueryClientProvider client={client}><PhysicalDemonstration submissionId="s1" token="t" /></QueryClientProvider>); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks(); });
  const latest = () => container.querySelector('[data-testid="physical-latest"]');

  it('no execution: "Not requested", nothing invented', async () => {
    mocks.forMySubmission.mockResolvedValue([]); await show();
    expect(container.querySelector('[data-testid="physical-none"]')?.textContent).toContain('Not requested');
    expect(latest()).toBeNull(); expect(container.textContent).not.toMatch(/pending approval|completed/i);
  });
  it.each([
    ['APPROVED', 'Approved — waiting for the operator'], ['CLAIMED', 'Starting'], ['RUNNING', 'Running'], ['COMPLETED', 'Completed'],
    ['FAILED', 'Failed'], ['STOPPED', 'Stopped'], ['TIMED_OUT', 'Not started in time'], ['CANCELLED', 'Cancelled'],
  ] as const)('%s is shown as "%s", exactly as the server says', async (state, label) => {
    mocks.forMySubmission.mockResolvedValue([exec({ state, finishedAt: ['COMPLETED', 'FAILED'].includes(state) ? '2026-12-09T10:05:00Z' : null })]); await show();
    expect(latest()?.getAttribute('data-state')).toBe(state); expect(latest()?.textContent).toContain(label);
    expect(latest()?.textContent).toContain('Real robot');
  });
  it('a rehearsal on the fake follower is never presented as a real robot demonstration', async () => {
    mocks.forMySubmission.mockResolvedValue([exec({ state: 'COMPLETED', physical: false, engine: 'fake-follower', finishedAt: '2026-12-09T10:05:00Z' })]); await show();
    expect(latest()?.textContent).toContain('Practice run'); expect(latest()?.textContent).not.toContain('Real robot'); expect(latest()?.textContent).toMatch(/no real robot moves/);
  });
  it('shows the server-worded reason of a failure and the time it finished; earlier runs are listed', async () => {
    mocks.forMySubmission.mockResolvedValue([exec({ id: 'e2', state: 'FAILED', note: 'The robot station stopped reporting, so the demonstration was closed.', finishedAt: '2026-12-09T10:05:00Z' }), exec({ id: 'e1', state: 'TIMED_OUT' })]); await show();
    expect(latest()?.textContent).toContain('stopped reporting'); expect(latest()?.textContent).toContain('Finished');
    expect(container.querySelector('details')?.textContent).toContain('Earlier demonstrations (1)');
  });
  it('simulation is separate: the section never reads or shows a simulation verdict', async () => {
    mocks.forMySubmission.mockResolvedValue([]); await show();
    expect(container.textContent).toContain('the simulation result is separate'); expect(container.textContent).not.toMatch(/PASS|FAIL\b/);
  });
  it('there is nothing to start, approve, retry, arm, connect or configure', async () => {
    mocks.forMySubmission.mockResolvedValue([exec({ state: 'FAILED' })]); await show();
    const names = Array.from(container.querySelectorAll('button,a')).map((e) => e.textContent ?? '').join('|');
    expect(names).not.toMatch(/start|arm|connect|approve|retry|execute|run on|stop|robot resource|download/i);
  });
  it('an API error is a visible alert with Retry, not an empty state', async () => {
    mocks.forMySubmission.mockRejectedValue(new Error('boom')); await show();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be loaded');
    expect(Array.from(container.querySelectorAll('button')).some((b) => b.textContent === 'Retry')).toBe(true);
    expect(container.querySelector('[data-testid="physical-none"]')).toBeNull();
  });
  it('no permission (403/404) and feature off (503) are told apart from a failure', async () => {
    mocks.forMySubmission.mockRejectedValue(new ApiError(403, 'no')); await show();
    expect(container.textContent).toContain('cannot see a robot demonstration'); expect(container.querySelector('[role="alert"]')).toBeNull();
    act(() => root.unmount()); container.remove(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    mocks.forMySubmission.mockRejectedValue(new ApiError(503, 'off')); await show();
    expect(container.textContent).toContain('not available right now');
  });
  it('describeExecution never promotes a state', () => {
    expect(describeExecution(exec({ state: 'APPROVED' })).tone).toBe('accent');
    expect(describeExecution(exec({ state: 'FAILED' })).tone).toBe('danger');
    expect(describeExecution(exec({ state: 'COMPLETED' })).label).toBe('Completed');
  });
});
