// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RobotExecutionPanel } from './RobotExecutionPanel';

const api = vi.hoisted(() => ({ eligibility: vi.fn(async (): Promise<{ eligible: boolean; problems: Array<{ code: string; message: string }>; simulation: { engine: string | null; state: string | null; verdict: string | null } }> => ({ eligible: true, problems: [], simulation: { engine: 'mujoco', state: 'COMPLETED', verdict: null } })), forSubmission: vi.fn(), approve: vi.fn(async () => ({})), stop: vi.fn(async () => ({})), mine: vi.fn(), capabilities: vi.fn(async () => ({ physicalEnabled: false })) }));
const robots = vi.hoisted(() => vi.fn());
vi.mock('../../lib/robotExecutionApi', () => ({ robotExecutionApi: api }));
vi.mock('../../lib/api', () => ({ labSessionApi: { robots } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
async function render() {
  host = document.createElement('div'); document.body.appendChild(host);
  await act(async () => { createRoot(host).render(<QueryClientProvider client={new QueryClient()}><RobotExecutionPanel submissionId="s1" classroomId="c1" token="t" /></QueryClientProvider>); });
  for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
afterEach(() => { document.body.innerHTML = ''; vi.clearAllMocks(); });

describe('RobotExecutionPanel', () => {
  it('renders nothing when the server has the feature off', async () => {
    api.forSubmission.mockRejectedValue(new Error('503')); await render(); expect(host.textContent).toBe('');
  });
  it('needs a Lab Session before anything can be approved', async () => {
    api.forSubmission.mockResolvedValue([]); robots.mockResolvedValue([{ robotId: 'r1', name: 'Rig', serialNo: 'X', reservation: 'none' }]); await render();
    expect(host.textContent).toContain('Start a Lab Session'); expect(button('Approve')).toBeUndefined();
  });
  it('approves the reserved robot, and offers Stop while an execution is open', async () => {
    api.forSubmission.mockResolvedValue([]); robots.mockResolvedValue([{ robotId: 'r1', name: 'Rig', serialNo: 'X', reservation: 'this_classroom' }]); await render();
    await act(async () => { button('Approve')!.click(); }); expect(api.approve).toHaveBeenCalledWith('t', 's1', 'r1', false);
    expect(host.querySelector('input[aria-label="Run on the real robot"]')).toBeNull();
    document.body.innerHTML = '';
    api.forSubmission.mockResolvedValue([{ id: 'e1234567', state: 'RUNNING', engine: null, resultCode: null }]); await render();
    expect(button('Approve')!.disabled).toBe(true);
    await act(async () => { button('Stop')!.click(); }); expect(api.stop).toHaveBeenCalledWith('t', 'e1234567');
  });
  it('offers the real robot only when the server enables it, never preselected', async () => {
    api.capabilities.mockResolvedValue({ physicalEnabled: true });
    api.forSubmission.mockResolvedValue([]); robots.mockResolvedValue([{ robotId: 'r1', name: 'Rig', serialNo: 'X', reservation: 'this_classroom' }]); await render();
    const real = host.querySelector<HTMLInputElement>('input[aria-label="Run on the real robot"]')!;
    expect(real.checked).toBe(false);
    await act(async () => { real.click(); });
    await act(async () => { button('Approve for the REAL robot')!.click(); });
    expect(api.approve).toHaveBeenCalledWith('t', 's1', 'r1', true);
  });

  it('cannot verify eligibility: Approve is off, it says so, and Retry asks again and enables it when the server confirms', async () => {
    api.forSubmission.mockResolvedValue([]); robots.mockResolvedValue([{ robotId: 'r1', name: 'Rig', serialNo: 'X', reservation: 'this_classroom' }]);
    api.eligibility.mockRejectedValueOnce(new Error('503'));
    await render();
    expect(host.textContent).toContain('Unable to verify eligibility');
    expect(host.querySelector('[data-testid="approval-eligibility"]')!.getAttribute('data-eligible')).toBe('unknown');
    expect(button('Approve')!.disabled).toBe(true);
    await act(async () => { button('Approve')!.click(); }); expect(api.approve).not.toHaveBeenCalled();
    await act(async () => { button('Retry')!.click(); });
    for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(api.eligibility).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Ready for approval');
    expect(button('Approve')!.disabled).toBe(false);
    await act(async () => { button('Approve')!.click(); }); expect(api.approve).toHaveBeenCalledWith('t', 's1', 'r1', false);
  });
  it('a server that says not eligible keeps Approve off with its reasons (and no Retry)', async () => {
    api.forSubmission.mockResolvedValue([]); robots.mockResolvedValue([{ robotId: 'r1', name: 'Rig', serialNo: 'X', reservation: 'this_classroom' }]);
    api.eligibility.mockResolvedValueOnce({ eligible: false, problems: [{ code: 'SIMULATION_NOT_MUJOCO', message: 'Only a program that was simulated with MuJoCo can be sent to a robot.' }], simulation: { engine: 'mock', state: 'COMPLETED', verdict: null } });
    await render();
    expect(host.textContent).toContain('Not ready for approval'); expect(host.textContent).not.toContain('Unable to verify'); expect(button('Retry')).toBeUndefined();
    expect(button('Approve')!.disabled).toBe(true);
  });
});

describe('RobotExecutionPanel review card', () => {
  it('has its own title and says that approval is separate from grading', async () => {
    api.forSubmission.mockResolvedValue([]); robots.mockResolvedValue([{ robotId: 'r1', name: 'Rig', serialNo: 'X', reservation: 'this_classroom' }]);
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => { createRoot(host).render(<QueryClientProvider client={new QueryClient()}><RobotExecutionPanel variant="card" submissionId="s1" classroomId="c1" token="t" /></QueryClientProvider>); });
    for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(host.querySelector('h3')!.textContent).toBe('Physical demonstration approval');
    expect(host.textContent).toContain('Separate from grading');
    expect(button('Approve')).toBeDefined(); // the control and its eligibility gating are unchanged
  });
});
