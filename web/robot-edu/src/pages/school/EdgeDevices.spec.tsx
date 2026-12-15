// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EdgeDevices } from './EdgeDevices';

const mocks = vi.hoisted(() => ({ list: vi.fn(), robots: vi.fn(), register: vi.fn(), replaceRobot: vi.fn() }));
vi.mock('../../lib/edgeDevicesApi', () => ({ edgeDevicesApi: mocks }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ roleCode: 'school_admin', status: 'active', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const field = <T extends HTMLElement>(label: string) => container.querySelector(`[aria-label="${label}"]`) as T;
const setValue = async (element: HTMLInputElement | HTMLSelectElement, value: string) => {
  const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
};
const add = async () => {
  const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Generate enrollment code')!;
  await act(async () => { button.click(); });
  await flush();
};

describe('EdgeDevices', () => {
  beforeEach(async () => {
    mocks.list.mockResolvedValue([]);
    mocks.robots.mockResolvedValue([{ id: 'r1', name: 'SO-101 Dev Rig', serialNo: 'SN-1', adminState: 'available' }, { id: 'r2', name: 'Old arm', serialNo: 'SN-2', adminState: 'retired' }, { id: 'r3', name: 'Second Rig', serialNo: 'SN-3', adminState: 'available' }]);
    mocks.register.mockResolvedValue({ device: { id: 'd1', name: 'Station', robotId: null }, enrollmentCode: 'vd_code_1234567890', enrollmentExpiresAt: new Date(Date.now() + 600_000).toISOString() });
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<EdgeDevices />); });
    await flush();
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); vi.clearAllMocks(); });

  it('binds the device to the chosen robot and hands over the code for Robot Setup', async () => {
    const select = field<HTMLSelectElement>('Robot served by this device');
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', 'r1', 'r3']);
    await setValue(field<HTMLInputElement>('Device name'), 'Station');
    await setValue(select, 'r1');
    await add();
    expect(mocks.register).toHaveBeenCalledWith('tok', 'org-1', 'Station', 'r1');
    expect(container.querySelector('[data-testid="enroll-command"]')?.textContent).toBe('vd_code_1234567890');
    expect(container.textContent).toContain('open VISTA Lab Station → Robot Setup');
  });

  it('keeps a simulation computer unbound and shows the agent command', async () => {
    await setValue(field<HTMLInputElement>('Device name'), 'Sim PC');
    await add();
    expect(mocks.register).toHaveBeenCalledWith('tok', 'org-1', 'Sim PC', undefined);
    expect(container.querySelector('[data-testid="enroll-command"]')?.textContent).toContain('vista-edge enroll --api ');
  });

  const device = { id: 'd-old', name: 'Station A', robotId: 'r1', status: 'active', lastSeenAt: new Date().toISOString(), createdAt: new Date().toISOString(), revokeReason: null };
  const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;

  it('offers Change robot only for a device that serves a robot, with other robots as a dropdown (no UUID typing)', async () => {
    mocks.list.mockResolvedValue([device, { ...device, id: 'd-sim', name: 'Sim PC', robotId: null }, { ...device, id: 'd-rev', name: 'Gone', status: 'revoked' }]);
    await act(async () => { root.unmount(); }); root = createRoot(container); await act(async () => { root.render(<EdgeDevices />); }); await flush();
    expect(container.querySelectorAll('button').length).toBeGreaterThan(0);
    expect(Array.from(container.querySelectorAll('button')).filter((b) => b.textContent?.trim() === 'Change robot')).toHaveLength(1);
    await act(async () => { button('Change robot')!.click(); });
    const select = field<HTMLSelectElement>('New robot');
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['r3']);
    expect((field<HTMLInputElement>('Name of the new device')).value).toBe('Second Rig station');
  });

  it('sends one request even on a double click, then hands over the new code and refreshes the list', async () => {
    mocks.list.mockResolvedValue([device]);
    let finish!: (value: unknown) => void;
    mocks.replaceRobot.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await act(async () => { root.unmount(); }); root = createRoot(container); await act(async () => { root.render(<EdgeDevices />); }); await flush();
    await act(async () => { button('Change robot')!.click(); });
    const confirm = () => button('Change robot and generate code')!;
    await act(async () => { confirm().click(); confirm().click(); });
    expect(mocks.replaceRobot).toHaveBeenCalledTimes(1);
    expect(mocks.replaceRobot).toHaveBeenCalledWith('tok', 'org-1', 'd-old', 'r3', 'Second Rig station');
    expect(container.querySelector('[data-testid="change-progress"]')?.textContent).toContain('please wait');
    expect(container.textContent).not.toContain('Enrollment code for');
    await act(async () => { finish({ device: { id: 'd-new', name: 'Second Rig station', robotId: 'r3' }, replaced: device, enrollmentCode: 'vd_new_code_1234567890', enrollmentExpiresAt: new Date(Date.now() + 600_000).toISOString() }); });
    await flush();
    expect(container.querySelector('[data-testid="change-done"]')?.textContent).toContain('Done. The robot was changed');
    expect(container.querySelector('[data-testid="enroll-command"]')?.textContent).toBe('vd_new_code_1234567890');
    expect(container.textContent).toContain('open VISTA Lab Station → Robot Setup');
    expect(mocks.list.mock.calls.length).toBeGreaterThan(1);
  });

  it('shows the server reason, keeps the form and changes nothing when the change is refused; a retry can succeed', async () => {
    mocks.list.mockResolvedValue([device]);
    const { ApiError } = await import('../../lib/api');
    mocks.replaceRobot.mockRejectedValueOnce(new ApiError(409, 'The current robot has an open Lab Session. End it first; nothing was changed.'));
    await act(async () => { root.unmount(); }); root = createRoot(container); await act(async () => { root.render(<EdgeDevices />); }); await flush();
    await act(async () => { button('Change robot')!.click(); });
    await act(async () => { button('Change robot and generate code')!.click(); }); await flush();
    expect(container.querySelector('[role="group"] [role="alert"]')?.textContent).toContain('open Lab Session');
    expect(container.querySelector('[data-testid="enroll-command"]')).toBeNull();
    let during: string | null | undefined;
    mocks.replaceRobot.mockImplementationOnce(async () => { await new Promise((r) => setTimeout(r, 0)); during = container.querySelector('[role="group"] [role="alert"]')?.textContent; return { device: { id: 'd-new', name: 'Second Rig station', robotId: 'r3' }, replaced: device, enrollmentCode: 'vd_retry_code_1234567890', enrollmentExpiresAt: new Date(Date.now() + 600_000).toISOString() }; });
    await act(async () => { button('Change robot and generate code')!.click(); }); await flush();
    expect(during).toBeUndefined();   // the old error is gone while the retry is running
    expect(mocks.replaceRobot).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[data-testid="enroll-command"]')?.textContent).toBe('vd_retry_code_1234567890');
  });
});
