// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EdgeDevices } from './EdgeDevices';

const mocks = vi.hoisted(() => ({ list: vi.fn(), robots: vi.fn(), register: vi.fn() }));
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
    mocks.robots.mockResolvedValue([{ id: 'r1', name: 'SO-101 Dev Rig', serialNo: 'SN-1', adminState: 'available' }, { id: 'r2', name: 'Old arm', serialNo: 'SN-2', adminState: 'retired' }]);
    mocks.register.mockResolvedValue({ device: { id: 'd1', name: 'Station', robotId: null }, enrollmentCode: 'vd_code_1234567890', enrollmentExpiresAt: new Date(Date.now() + 600_000).toISOString() });
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await act(async () => { root.render(<EdgeDevices />); });
    await flush();
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); vi.clearAllMocks(); });

  it('binds the device to the chosen robot and hands over the code for Robot Setup', async () => {
    const select = field<HTMLSelectElement>('Robot served by this device');
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['', 'r1']);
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
});
