// @vitest-environment jsdom
import type React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ApiSchoolRobot } from '../../lib/api';
import { SchoolRobots } from './SchoolRobots';

const mocks = vi.hoisted(() => ({ list: vi.fn(), disable: vi.fn(), reactivate: vi.fn(), retire: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/api')>()), schoolRobotApi: mocks }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ roleCode: 'school_admin', status: 'active', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('framer-motion', async (importOriginal) => ({ ...(await importOriginal<typeof import('framer-motion')>()), AnimatePresence: ({ children }: { children: React.ReactNode }) => children }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const robot = (over: Partial<ApiSchoolRobot> = {}): ApiSchoolRobot => ({ id: 'r1', serialNo: 'SN-1', name: 'Arm A', modelName: 'SO-101', firmwareVersion: null, school: { id: 'org-1', name: 'School' }, ownership: 'assigned', manageable: true, adminState: 'available', connectivity: 'unknown', usage: 'idle', edgeDevices: [], allocations: [], labSession: null, ...over });
let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const find = (name: string, scope: ParentNode = document.body) => Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === name);
const click = async (name: string, scope?: ParentNode) => { const target = find(name, scope); if (!target) throw new Error(`Button ${name} not found`); await act(async () => { target.click(); }); await flush(); };
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
async function render(rows: ApiSchoolRobot[]) {
  mocks.list.mockResolvedValue(rows);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter><SchoolRobots /></MemoryRouter></QueryClientProvider>); });
  await flush();
}

describe('SchoolRobots', () => {
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); Object.values(mocks).forEach((m) => m.mockReset().mockResolvedValue({})); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('shows administrative status, connectivity and usage separately without claiming the robot is online', async () => {
    await render([robot({ adminState: 'disabled', usage: 'allocated' })]);
    const text = container.textContent ?? '';
    expect(text).toContain('Disabled');
    expect(text).toContain('Unknown');
    expect(text).toContain('Allocated');
    expect(text).not.toContain('Online');
    expect(find('Reactivate')).toBeDefined();
    expect(find('Disable')).toBeUndefined();
  });

  it('offers no status change when ownership is not recorded or conflicting, or the robot is retired', async () => {
    await render([robot({ ownership: 'conflict', manageable: false }), robot({ id: 'r2', serialNo: 'SN-2', adminState: 'retired' })]);
    expect(find('Disable')).toBeUndefined();
    expect(find('Retire')).toBeUndefined();
    expect(find('Reactivate')).toBeUndefined();
    expect(container.textContent).toContain('Ownership conflict');
  });

  it('keeps the confirmation open with the server reason when the robot is in use', async () => {
    mocks.disable.mockRejectedValue(new ApiError(409, 'A Lab Session is open for this robot.'));
    await render([robot()]);
    await click('Disable');
    expect(dialog()?.textContent).toContain('not an emergency stop');
    await click('Disable robot', dialog()!);
    expect(mocks.disable).toHaveBeenCalledWith('org-1', 'r1', 'tok');
    expect(dialog()?.textContent).toContain('A Lab Session is open');
  });

  it('retires only after the serial number is typed', async () => {
    await render([robot()]);
    await click('Retire');
    await click('Retire robot', dialog()!);
    expect(mocks.retire).not.toHaveBeenCalled();
    const input = dialog()!.querySelector('input')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'SN-1'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await click('Retire robot', dialog()!);
    expect(mocks.retire).toHaveBeenCalledWith('org-1', 'r1', 'tok', 'SN-1');
  });
});
