// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherVlaPrompt } from './TeacherVlaPrompt';

const mocks = vi.hoisted(() => ({ list: vi.fn(), propose: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/api')>()), schoolAiModelApi: mocks }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ roleCode: 'instructor', status: 'active', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (over = {}) => ({ id: 'm1', name: 'Evo-1 SO-101', version: 'final-40k', status: 'READY', active: true, ...over });
let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function render(rows: unknown[]) {
  mocks.list.mockResolvedValue(rows);
  await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><TeacherVlaPrompt /></QueryClientProvider>); });
  await flush();
}
describe('TeacherVlaPrompt', () => {
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); mocks.list.mockReset(); mocks.propose.mockReset(); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('lists only active READY models and says plainly when there is none', async () => {
    await render([row({ id: 'm2', active: false }), row({ id: 'm3', status: 'DISABLED' })]);
    expect(container.textContent).toContain('No active model');
    expect(container.querySelector('form')).toBeNull();
  });

  it('shows the server UNAVAILABLE / BLOCKED state and no action when a proposal is requested', async () => {
    mocks.propose.mockResolvedValue({ state: 'UNAVAILABLE', code: 'INFERENCE_RUNTIME_NOT_CONFIGURED', actionDecoding: 'BLOCKED', message: 'No inference runtime is connected.', proposal: null });
    await render([row()]);
    const select = container.querySelector('select')!; const area = container.querySelector('textarea')!;
    const setSel = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!; const setArea = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => { setSel.call(select, 'm1'); select.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { setArea.call(area, 'pick up the cube'); area.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { (container.querySelector('button[type="submit"]') as HTMLButtonElement).click(); });
    await flush();
    expect(mocks.propose).toHaveBeenCalledWith('org-1', 'm1', 'tok', 'pick up the cube');
    const result = container.querySelector('[aria-label="Proposal result"]')!.textContent!;
    expect(result).toContain('UNAVAILABLE'); expect(result).toContain('BLOCKED'); expect(result).toContain('Validation: not run');
  });
});
