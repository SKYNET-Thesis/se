// @vitest-environment jsdom
import type React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import { ClassroomRobotAllocation } from './ClassroomRobotAllocation';

const mocks = vi.hoisted(() => ({ remove: vi.fn(), eligible: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/api')>()), educationAdminApi: { removeRobotAllocation: mocks.remove, eligibleRobots: mocks.eligible } }));
vi.mock('framer-motion', async (importOriginal) => ({ ...(await importOriginal<typeof import('framer-motion')>()), AnimatePresence: ({ children }: { children: React.ReactNode }) => children }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const robot = { id: 'robot-1', name: 'Lab arm A', modelName: 'SO-101', serialNo: 'SN-1' };
let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const button = (name: string, scope: ParentNode = document.body) => { const found = Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === name); if (!found) throw new Error(`Button ${name} not found`); return found; };
const popup = () => Array.from(document.body.querySelectorAll<HTMLElement>('[role="dialog"]')).find((d) => d.querySelector('h2')?.textContent === 'Remove Lab arm A from this classroom?') ?? null;
const click = async (target: HTMLElement) => { await act(async () => { target.click(); }); await flush(); };

describe('ClassroomRobotAllocation remove confirmation', () => {
  beforeEach(async () => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    mocks.remove.mockReset(); mocks.eligible.mockReset().mockResolvedValue([]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    await act(async () => { root.render(<QueryClientProvider client={client}><ClassroomRobotAllocation organizationId="org-1" classroomId="class-1" token="tok" currentRobots={[robot as never]} /></QueryClientProvider>); });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('sends nothing on Cancel', async () => {
    await click(button('Remove', container));
    const dialog = popup();
    expect(dialog).not.toBeNull();
    if (dialog) await click(button('Cancel', dialog));
    expect(popup()).toBeNull();
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('keeps the dialog open with the reason on failure, then a retry succeeds and closes it', async () => {
    mocks.remove.mockRejectedValueOnce(new ApiError(409, 'This robot has an open Lab Session.')).mockResolvedValueOnce({});
    await click(button('Remove', container));
    const first = popup();
    if (!first) throw new Error('dialog missing');
    await click(button('Remove robot', first));
    expect(popup()?.querySelector('[role="alert"]')?.textContent).toBe('This robot has an open Lab Session.');
    expect(container.querySelector('[role="alert"]')).toBeNull();   // not duplicated in the panel
    const again = popup();
    if (!again) throw new Error('dialog missing');
    await click(button('Remove robot', again));
    expect(mocks.remove).toHaveBeenCalledTimes(2);
    expect(mocks.remove).toHaveBeenLastCalledWith('class-1', 'tok', 'robot-1');
    expect(popup()).toBeNull();
  });
});
