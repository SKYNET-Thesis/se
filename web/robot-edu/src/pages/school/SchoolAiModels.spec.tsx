// @vitest-environment jsdom
import type React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSchoolAiModel } from '../../lib/api';
import { SchoolAiModels } from './SchoolAiModels';

const mocks = vi.hoisted(() => ({ capability: vi.fn(), catalog: vi.fn(), list: vi.fn(), register: vi.fn(), validate: vi.fn(), activate: vi.fn(), disable: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/api')>()), schoolAiModelApi: mocks }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ roleCode: 'school_admin', status: 'active', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('framer-motion', async (importOriginal) => ({ ...(await importOriginal<typeof import('framer-motion')>()), AnimatePresence: ({ children }: { children: React.ReactNode }) => children }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const catalog = [{ key: 'evo1-so101', name: 'Evo-1 SO-101', version: 'final-40k', source: 'huggingface:x/y', license: 'NOT VERIFIED', robotType: 'SO-101', runtime: 'lerobot', description: 'External policy.' }];
const model = (over: Partial<ApiSchoolAiModel> = {}): ApiSchoolAiModel => ({ id: 'm1', catalogKey: 'evo1-so101', name: 'Evo-1 SO-101', version: 'final-40k', source: 'huggingface:x/y', license: 'NOT VERIFIED', robotType: 'SO-101', runtime: 'lerobot', status: 'REGISTERED', active: false, validation: {}, createdAt: '2026-12-10', ...over });
let container: HTMLDivElement; let root: Root;
const flush = async () => { for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const find = (name: string, scope: ParentNode = document.body) => Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === name);
const click = async (name: string, scope?: ParentNode) => { const t = find(name, scope); if (!t) throw new Error(`Button ${name} not found`); await act(async () => { t.click(); }); await flush(); };
async function render(rows: ApiSchoolAiModel[], available = true) {
  mocks.capability.mockResolvedValue({ available }); mocks.list.mockResolvedValue(rows); mocks.catalog.mockResolvedValue(catalog);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><SchoolAiModels /></QueryClientProvider>); });
  await flush();
}

describe('SchoolAiModels', () => {
  it('explains that the feature is not available yet and calls nothing else while the database release is pending', async () => {
    await render([model()], false);
    expect(container.textContent).toContain('AI Models are not available yet');
    expect(mocks.list).not.toHaveBeenCalled(); expect(mocks.catalog).not.toHaveBeenCalled();
    expect(find('Import model')).toBeUndefined();
  });

  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); Object.values(mocks).forEach((m) => m.mockReset().mockResolvedValue({})); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('only offers Activate for a READY model and never claims inference was verified', async () => {
    await render([model(), model({ id: 'm2', status: 'READY', validation: { checksumMatches: true } })]);
    expect(find('Validate')).toBeDefined();
    expect(find('Activate')).toBeDefined();
    expect(container.querySelectorAll('button').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('no inference was verified');
    expect(Array.from(container.querySelectorAll('li')).find((li) => li.textContent?.includes('Registered'))?.textContent).not.toContain('Activate');
  });

  it('imports only a catalogue model after the administrator reviews its information', async () => {
    await render([]);
    expect(container.textContent).toContain('No models yet');
    await click('Import model');
    expect((find('Confirm import') as HTMLButtonElement).disabled).toBe(true);
    const select = document.body.querySelector<HTMLSelectElement>('select')!;
    await act(async () => { select.value = 'evo1-so101'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(document.body.textContent).toContain('NOT VERIFIED');
    await click('Confirm import');
    expect(mocks.register).toHaveBeenCalledWith('org-1', 'tok', { catalogKey: 'evo1-so101', version: 'final-40k' });
  });

  it('keeps Validate disabled until a 64-hex checksum is entered, then sends it lower-cased', async () => {
    await render([model()]);
    await click('Validate');
    const input = document.body.querySelector<HTMLInputElement>('input')!;
    const validate = Array.from(document.body.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Validate') as HTMLButtonElement;
    expect(validate.disabled).toBe(true);
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { set.call(input, 'A'.repeat(64)); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await click('Validate', document.querySelector('[role="dialog"]')!);
    expect(mocks.validate).toHaveBeenCalledWith('org-1', 'm1', 'tok', 'a'.repeat(64));
  });

  it('disables a model through the API', async () => {
    await render([model({ status: 'READY', active: true })]);
    await click('Disable');
    expect(mocks.disable).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('cannot be activated or registered again');
    await click('Disable model');
    expect(mocks.disable).toHaveBeenCalledWith('org-1', 'm1', 'tok');
  });

  it('shows the details the registry has, and says inference is not connected', async () => {
    await render([model({ status: 'READY', validation: { checksumMatches: true } })]);
    await click('Details');
    const details = document.body.querySelector('dl[aria-label="Registered model"]')!.textContent!;
    for (const text of ['evo1-so101', 'final-40k', 'External policy.', 'SO-101', 'NOT VERIFIED', 'Not connected']) expect(details).toContain(text);
  });

  it('does not offer to register the same version twice', async () => {
    await render([model()]);
    await click('Import model');
    const select = document.body.querySelector<HTMLSelectElement>('select')!;
    expect(select.options[1].textContent).toContain('already registered');
    await act(async () => { select.value = 'evo1-so101'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect((find('Confirm import') as HTMLButtonElement).disabled).toBe(true);
  });

  it('says what to do when the server refuses the import', async () => {
    await render([]);
    mocks.register.mockRejectedValue(new Error('NO_COMPATIBLE_ROBOT'));
    await click('Import model');
    const select = document.body.querySelector<HTMLSelectElement>('select')!;
    await act(async () => { select.value = 'evo1-so101'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await click('Confirm import');
    expect(document.body.textContent).toContain('Register a compatible robot first');
  });

  it('an empty catalogue is explained instead of offering an import', async () => {
    await render([]);
    mocks.catalog.mockResolvedValue([]);
    act(() => root.unmount()); root = createRoot(container);
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SchoolAiModels /></QueryClientProvider>); });
    await flush();
    await click('Import model');
    expect(document.body.textContent).toContain('catalogue has no models yet');
    expect(document.body.querySelector('select')).toBeNull();
    expect((find('Confirm import') as HTMLButtonElement).disabled).toBe(true);
  });

  it('a failed load can be retried', async () => {
    await render([]);
    mocks.list.mockRejectedValueOnce(new Error('Unable to reach VISTA.'));
    act(() => root.unmount()); root = createRoot(container);
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SchoolAiModels /></QueryClientProvider>); });
    await flush();
    expect(container.textContent).toContain('Unable to reach VISTA.');
    await click('Retry');
    expect(container.textContent).toContain('No models yet');
  });
});
