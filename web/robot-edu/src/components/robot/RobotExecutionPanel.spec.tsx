// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RobotExecutionPanel } from './RobotExecutionPanel';

type Elig = { eligible: boolean; problems: Array<{ code: string; message: string }>; simulation: { engine: string | null; state: string | null; verdict: string | null } };
const OK: Elig = { eligible: true, problems: [], simulation: { engine: 'mujoco', state: 'COMPLETED', verdict: null } };
const api = vi.hoisted(() => ({ eligibility: vi.fn(), forSubmission: vi.fn(), approve: vi.fn(), reject: vi.fn(), stop: vi.fn(async () => ({})), mine: vi.fn(), capabilities: vi.fn() }));
const robots = vi.hoisted(() => vi.fn());
vi.mock('../../lib/robotExecutionApi', () => ({ robotExecutionApi: api }));
vi.mock('../../lib/api', () => ({ labSessionApi: { robots } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RIG = { robotId: 'r1', name: 'Rig', serialNo: 'X1', modelName: 'SO-101', reservation: 'this_classroom', connectivity: 'unknown' };
const SUMMARY = { student: 'Demo Student', assignment: 'Pose', language: 'python', commands: 4, sourceSha256: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789' };
let host: HTMLDivElement; let root: Root;
const tick = async (n = 5) => { for (let i = 0; i < n; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function render(props: Record<string, unknown> = {}) {
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><RobotExecutionPanel submissionId="s1" classroomId="c1" token="t" summary={SUMMARY} {...props} /></QueryClientProvider>); });
  await tick();
}
const btn = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const dialog = () => document.querySelector('[role="dialog"]');
const click = async (el: Element | undefined) => { await act(async () => { (el as HTMLElement).click(); }); await tick(2); };
const exec = (state: string, extra: Record<string, unknown> = {}) => ({ id: 'e1234567-aaaa', state, engine: null, physical: false, resultCode: null, robotId: 'r1', ...extra });
beforeEach(() => {
  api.eligibility.mockResolvedValue(OK); api.forSubmission.mockResolvedValue([]); api.approve.mockResolvedValue({}); api.reject.mockResolvedValue({}); api.capabilities.mockResolvedValue({ physicalEnabled: false });
  robots.mockResolvedValue([RIG]);
});
afterEach(async () => { await act(async () => root?.unmount()); document.body.innerHTML = ''; vi.clearAllMocks(); });

describe('inline card', () => {
  it('renders nothing when the server has the feature off', async () => { api.forSubmission.mockRejectedValue(new Error('503')); await render(); expect(host.textContent).toBe(''); });
  it('is compact: no robot selector, checkbox or approve form on the page', async () => {
    await render();
    expect(host.textContent).toContain('Physical Robot Demonstration');
    expect(host.textContent).toContain('An Operator will confirm execution at the Desktop Station');
    expect(host.querySelector('select, input, [role="dialog"]')).toBeNull();
    expect(host.querySelectorAll('button')).toHaveLength(1);
  });
  it('eligible → Review & Approve', async () => { await render(); expect(btn('Review & Approve')).toBeDefined(); expect(host.querySelector('[data-testid="approval-eligibility"]')!.getAttribute('data-eligible')).toBe('true'); });
  it('not eligible → View Requirements, with the reasons in the dialog and no approve button', async () => {
    api.eligibility.mockResolvedValue({ eligible: false, problems: [{ code: 'SIMULATION_NOT_MUJOCO', message: 'Only MuJoCo.' }], simulation: { engine: 'mock', state: 'COMPLETED', verdict: null } });
    await render(); await click(btn('View Requirements'));
    expect(dialog()!.textContent).toContain('Only MuJoCo.'); expect(btn('Approve for Simulation Run')!.disabled).toBe(true);
  });
  it('eligibility cannot be verified → View Requirements, Approve off, Retry asks again', async () => {
    api.eligibility.mockRejectedValueOnce(new Error('503')); await render(); await click(btn('View Requirements'));
    expect(dialog()!.textContent).toContain('Unable to verify eligibility'); expect(btn('Approve for Simulation Run')!.disabled).toBe(true);
    await click(btn('Retry')); await tick(4); expect(api.eligibility).toHaveBeenCalledTimes(2); expect(btn('Approve for Simulation Run')!.disabled).toBe(false);
  });
  it('needs a Lab Session', async () => {
    robots.mockResolvedValue([{ ...RIG, reservation: 'none' }]); await render(); await click(btn('View Requirements'));
    expect(dialog()!.textContent).toContain('Start a Lab Session'); expect(btn('Approve for Simulation Run')).toBeUndefined();
  });
});

describe('approval dialog', () => {
  it('Reject Physical Execution is its own decision: it calls reject for the chosen robot and never approve', async () => {
    await render(); await click(btn('Review & Approve'));
    await click(btn('Reject Physical Execution'));
    expect(api.reject).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'r1');
    expect(api.approve).not.toHaveBeenCalled();
  });
  it('shows the submission summary without source or plan JSON, with the hash shortened', async () => {
    await render(); await click(btn('Review & Approve'));
    const text = dialog()!.textContent!;
    for (const part of ['Demo Student', 'Pose', 'python', 'mujoco', 'abcdef01…6789']) expect(text).toContain(part);
    expect(text).not.toContain(SUMMARY.sourceSha256); expect(dialog()!.querySelector('pre, code')).toBeNull();
  });
  it('fake follower approval sends the unchanged payload (physical false) and updates the card without reload', async () => {
    await render(); await click(btn('Review & Approve'));
    api.forSubmission.mockResolvedValue([exec('APPROVED')]);
    await click(btn('Approve for Simulation Run')); await tick(4);
    expect(api.approve).toHaveBeenCalledWith('t', 's1', 'r1', false);
    expect(host.textContent).toContain('e1234567'); expect(host.textContent).toContain('Approved'); expect(host.querySelector('button')!.textContent).toBe('View Details');
  });
  it('never offers the real robot while the server has it off, and never preselects it when on', async () => {
    await render(); await click(btn('Review & Approve')); expect(dialog()!.querySelector('input[aria-label="Real SO-101 robot"]')).toBeNull(); expect(dialog()!.textContent).toContain('simulation run only');
    await act(async () => root.unmount()); document.body.innerHTML = '';
    api.capabilities.mockResolvedValue({ physicalEnabled: true }); await render(); await click(btn('Review & Approve'));
    expect((dialog()!.querySelector('input[aria-label="Simulation run"]') as HTMLInputElement).checked).toBe(true);
    expect((dialog()!.querySelector('input[aria-label="Real SO-101 robot"]') as HTMLInputElement).checked).toBe(false);
    expect(dialog()!.querySelector('input[aria-label="Confirm real robot"]')).toBeNull();
  });
  it('real robot needs the explicit warning checkbox, then sends physical true', async () => {
    api.capabilities.mockResolvedValue({ physicalEnabled: true }); await render(); await click(btn('Review & Approve'));
    await click(dialog()!.querySelector('input[aria-label="Real SO-101 robot"]')!);
    expect(dialog()!.textContent).toContain('The real arm will move'); expect(btn('Approve for Real Robot')!.disabled).toBe(true);
    await click(btn('Approve for Real Robot')); expect(api.approve).not.toHaveBeenCalled();
    await click(dialog()!.querySelector('input[aria-label="Confirm real robot"]')!);
    await click(btn('Approve for Real Robot')); expect(api.approve).toHaveBeenCalledWith('t', 's1', 'r1', true);
  });
  it('shows a server refusal and keeps the dialog open', async () => {
    api.approve.mockRejectedValue(new Error('LAB_SESSION_REQUIRED')); await render(); await click(btn('Review & Approve')); await click(btn('Approve for Simulation Run')); await tick(3);
    expect(dialog()!.textContent).toContain('LAB_SESSION_REQUIRED');
  });
  it('prevents a double submit and cannot be closed while the request is pending', async () => {
    let finish!: () => void; api.approve.mockImplementation(() => new Promise((r) => { finish = () => r({}); }));
    await render(); await click(btn('Review & Approve'));
    const approve = btn('Approve for Simulation Run')!;
    await act(async () => { approve.click(); approve.click(); }); await tick(2);
    expect(api.approve).toHaveBeenCalledTimes(1); expect(approve.disabled).toBe(true); expect(btn('Close')!.disabled).toBe(true);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }); expect(dialog()).not.toBeNull();
    await act(async () => { finish(); }); await tick(3);
  });
  it('Escape closes it, the card stays, and it reopens', async () => {
    await render(); await click(btn('Review & Approve'));
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }); await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(dialog()).toBeNull(); expect(host.textContent).toContain('Physical Robot Demonstration');
    await click(btn('Review & Approve')); expect(dialog()).not.toBeNull();
  });
  it('is an accessible modal dialog', async () => { await render(); await click(btn('Review & Approve')); expect(dialog()!.getAttribute('aria-modal')).toBe('true'); expect(dialog()!.getAttribute('aria-labelledby')).toBeTruthy(); expect(btn('Close')).toBeDefined(); });
  it('does not touch an unsaved grading field', async () => {
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><textarea aria-label="Feedback" defaultValue="" /><RobotExecutionPanel submissionId="s1" classroomId="c1" token="t" /></QueryClientProvider>); }); await tick();
    const area = host.querySelector('textarea')!; area.value = 'keep me';
    await click(btn('Review & Approve')); await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }); await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
    expect(host.querySelector('textarea')!.value).toBe('keep me');
  });
});

describe('execution states are the server\'s, never invented', () => {
  it.each([
    ['APPROVED', 'View Details', 'Approved'], ['CLAIMED', 'View Execution', 'Taken by the Edge device'], ['RUNNING', 'View Execution', 'Running'],
    ['COMPLETED', 'View Result', 'Completed'], ['FAILED', 'View Result', 'Failed'], ['STOPPED', 'View Result', 'Stopped'], ['TIMED_OUT', 'View Details', 'Not started in time'],
  ])('%s → %s', async (state, label, text) => {
    api.forSubmission.mockResolvedValue([exec(state, state === 'COMPLETED' ? { engine: 'fake-follower' } : {})]); await render();
    expect(host.querySelector('button')!.textContent).toBe(label); await click(btn(label));
    expect(dialog()!.textContent).toContain(text);
    if (state === 'COMPLETED') expect(dialog()!.textContent).toContain('fake follower (no real robot moved)');
  });
  it('an open execution blocks a second approval and offers Stop only (never Start)', async () => {
    api.forSubmission.mockResolvedValue([exec('RUNNING')]); await render(); await click(btn('View Execution'));
    expect(btn('Approve for Simulation Run')).toBeUndefined(); expect(btn('Start')).toBeUndefined(); expect([...dialog()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['', 'Stop', 'Close']);
    await click(btn('Stop')); expect(api.stop).toHaveBeenCalledWith('t', 'e1234567-aaaa');
  });
  it('after a finished run the instructor may approve again (server policy still decides)', async () => {
    api.forSubmission.mockResolvedValue([exec('COMPLETED')]); await render(); await click(btn('View Result'));
    expect(btn('Approve for Simulation Run')).toBeDefined();
  });
});
