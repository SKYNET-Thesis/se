// @vitest-environment jsdom
import type React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSchoolAiModel } from '../../lib/api';
import { SchoolAiModels } from './SchoolAiModels';

const hashing = vi.hoisted(() => ({ start: vi.fn() }));
vi.mock('../../lib/file-sha256', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../lib/file-sha256')>()), hashFile: hashing.start }));
const mocks = vi.hoisted(() => ({ capability: vi.fn(), catalog: vi.fn(), list: vi.fn(), register: vi.fn(), validate: vi.fn(), activate: vi.fn(), disable: vi.fn(), declareTasks: vi.fn(), resolveHuggingFace: vi.fn(), registerHuggingFace: vi.fn() }));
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

  beforeEach(() => { hashing.start.mockReset(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); Object.values(mocks).forEach((m) => m.mockReset().mockResolvedValue({})); });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('only offers Activate for a READY model and never claims inference was verified', async () => {
    await render([model(), model({ id: 'm2', status: 'READY', validation: { checksumMatches: true } })]);
    expect(find('Validate file (advanced)')).toBeDefined();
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

  it('imports from Hugging Face with three fields: checks first, shows what the server pinned, and only then registers', async () => {
    await render([]);
    await click('Import model');
    await click('From Hugging Face');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const type = async (label: string, value: string) => { const el = Array.from(document.body.querySelectorAll<HTMLInputElement>('input')).find((i) => i.closest('div')?.textContent?.includes(label))!; await act(async () => { set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); }); };
    expect(find('Check model')).toBeDefined();
    expect((find('Check model') as HTMLButtonElement).disabled).toBe(true);                       // nothing entered yet
    await type('Model name', 'My ACT'); await type('Hugging Face model ID', 'team/my-act');
    mocks.resolveHuggingFace.mockResolvedValue({ key: 'hf:team/my-act', name: 'My ACT', version: 'aaaaaaaa', source: 'huggingface:team/my-act@' + 'a'.repeat(40), license: 'apache-2.0 (Hugging Face model card, read by the server)', robotType: 'SO-101', runtime: 'lerobot>=0.6,act', description: 'ACT policy read from Hugging Face.',
      checksumSha256: 'b'.repeat(64), registry: { type: 'act', huggingFaceId: 'team/my-act', revision: 'a'.repeat(40), files: ['model.safetensors'], cameras: ['front', 'wrist'], stateDim: 6, actionDim: 6, physicalAcceptance: 'NOT_ACCEPTED', origin: 'huggingface' } });
    await click('Check model');
    expect(mocks.resolveHuggingFace).toHaveBeenCalledWith('org-1', 'tok', { name: 'My ACT', type: 'act', huggingFaceId: 'team/my-act' });
    expect(mocks.registerHuggingFace).not.toHaveBeenCalled();                                     // reviewing is not registering
    expect(document.body.textContent).toContain('b'.repeat(64));
    expect(document.body.textContent).toContain('front, wrist');
    expect(document.body.textContent).toContain('Not accepted yet');
    await click('Confirm import');
    expect(mocks.registerHuggingFace).toHaveBeenCalledWith('org-1', 'tok', { name: 'My ACT', type: 'act', huggingFaceId: 'team/my-act' });
  });

  it('explains a refusal from the server in plain words (for example a YOLO .pt file)', async () => {
    await render([]);
    await click('Import model'); await click('From Hugging Face');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const inputs = Array.from(document.body.querySelectorAll<HTMLInputElement>('input'));
    await act(async () => { set.call(inputs[0]!, 'My YOLO'); inputs[0]!.dispatchEvent(new Event('input', { bubbles: true })); set.call(inputs[1]!, 'team/yolo'); inputs[1]!.dispatchEvent(new Event('input', { bubbles: true })); });
    const select = Array.from(document.body.querySelectorAll<HTMLSelectElement>('select')).find((x) => x.value === 'act')!;
    await act(async () => { select.value = 'yolo'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    mocks.resolveHuggingFace.mockRejectedValue(new Error('YOLO_FORMAT_NOT_SUPPORTED'));
    await click('Check model');
    expect(document.body.textContent).toContain('can run code when loaded');
    expect(mocks.registerHuggingFace).not.toHaveBeenCalled();
  });

  it('keeps Validate disabled until a 64-hex checksum is entered, then sends it lower-cased', async () => {
    await render([model()]);
    await click('Validate file (advanced)');
    const input = document.body.querySelector<HTMLInputElement>('input:not([type="file"])')!;
    const validate = Array.from(document.body.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Validate') as HTMLButtonElement;
    expect(validate.disabled).toBe(true);
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { set.call(input, 'A'.repeat(64)); input.dispatchEvent(new Event('input', { bubbles: true })); });
    await click('Validate', document.querySelector('[role="dialog"]')!);
    expect(mocks.validate).toHaveBeenCalledWith('org-1', 'm1', 'tok', 'a'.repeat(64), { method: 'manual-sha256' });
  });

  const REF = 'c'.repeat(64);
  const withReference = () => model({ validation: { registry: { type: 'act', huggingFaceId: 'a/b', revision: 'a'.repeat(40), files: [], cameras: ['top'], stateDim: 6, actionDim: 6, physicalAcceptance: 'NOT_ACCEPTED', origin: 'huggingface',
    reference: { commitSha: 'a'.repeat(40), gitBlobId: 'd'.repeat(40), artifactSha256: REF, artifactSha256Source: 'huggingface-lfs', sizeBytes: 4096 } } } });
  const pickFile = async (name = 'model.safetensors') => {
    const input = document.body.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([new Uint8Array(8)], name);
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await flush();
  };
  const shaInput = () => document.body.querySelector<HTMLInputElement>('input:not([type="file"])')!;

  it('computes the SHA-256 of the chosen file in the browser, fills the field, shows progress and compares with the reference', async () => {
    let finish!: (v: string) => void;
    hashing.start.mockImplementation((_f: Blob, onProgress: (b: number, t: number) => void) => { onProgress(4, 8); return { promise: new Promise<string>((r) => { finish = r; }), cancel: vi.fn() }; });
    await render([withReference()]);
    await click('Validate file (advanced)');
    await pickFile();
    expect(document.body.textContent).toContain('Computing SHA-256 of model.safetensors: 50%');
    expect(document.body.querySelector('progress')).not.toBeNull();
    const validate = () => Array.from(document.body.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === 'Validate') as HTMLButtonElement;
    expect(validate().disabled).toBe(true);                                   // not while hashing
    await act(async () => { finish(REF); }); await flush();
    expect(shaInput().value).toBe(REF);
    expect(document.body.textContent).toContain('Matches the Hugging Face reference SHA-256');
    await click('Validate', document.querySelector('[role="dialog"]')!);
    expect(mocks.validate).toHaveBeenCalledWith('org-1', 'm1', 'tok', REF, { method: 'browser-file-sha256', fileName: 'model.safetensors', sizeBytes: 8 });
  });

  it('warns when the file hash differs from the reference, and an edited hash is sent as manual', async () => {
    hashing.start.mockImplementation(() => ({ promise: Promise.resolve('e'.repeat(64)), cancel: vi.fn() }));
    await render([withReference()]);
    await click('Validate file (advanced)');
    await pickFile();
    expect(document.body.textContent).toContain('Does not match the Hugging Face reference SHA-256');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { set.call(shaInput(), REF); shaInput().dispatchEvent(new Event('input', { bubbles: true })); });
    await click('Validate', document.querySelector('[role="dialog"]')!);
    expect(mocks.validate).toHaveBeenCalledWith('org-1', 'm1', 'tok', REF, { method: 'manual-sha256' });
  });

  it('refuses a file that is not a safetensors checkpoint without hashing it', async () => {
    await render([withReference()]);
    await click('Validate file (advanced)');
    await pickFile('model.bin');
    expect(hashing.start).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Choose the model.safetensors checkpoint file.');
  });

  it('shows the three identifiers apart and what each Desktop station verified, never as physical acceptance', async () => {
    const m = withReference();
    m.validation.desktopVerifications = { r1: { robotId: 'r1', checksum: 'VERIFIED', revision: 'a'.repeat(40), registeredRevision: 'a'.repeat(40), runtime: 'NOT_TESTED', runtimeVersion: null, physical: 'NOT_VERIFIED', reportedAt: '2026-12-18T01:00:00Z' } };
    await render([m]);
    await click('Details');
    const text = document.body.textContent!;
    expect(text).toContain('Git blob id (not a file hash)'); expect(text).toContain(REF);
    expect(text).toContain('Checksum verified on the station'); expect(text).toContain('Runtime not tested'); expect(text).toContain('Physical task: not verified');
  });

  it('offers Approve & activate only with a complete reference, needs no file or checksum, and keeps the five facts apart', async () => {
    mocks.activate.mockResolvedValue({ status: 'READY', active: true });
    await render([withReference(), model({ id: 'm9', name: 'No reference' })]);
    const cards = Array.from(container.querySelectorAll('li'));
    expect(find('Approve & activate', cards[0])).toBeDefined();
    expect(find('Approve & activate', cards[1])).toBeUndefined();
    expect(cards[1]!.textContent).toContain('cannot be approved without verification');
    const status = cards[0]!.querySelector('[aria-label="Model status"]')!.textContent!;
    for (const label of ['1 · Metadata', '2 · Distribution', '3 · Station checksum', '4 · Runtime', '5 · Physical acceptance']) expect(status).toContain(label);
    expect(status).toContain('Not verified: no station has downloaded and reported it yet');
    await click('Approve & activate', cards[0]);
    expect(mocks.activate).toHaveBeenCalledWith('org-1', 'm1', 'tok');
    expect(mocks.validate).not.toHaveBeenCalled();
  });

  it('shows an approved active model as distributed but not checksum verified until a station reports, and never as physically accepted', async () => {
    const m = withReference();
    Object.assign(m, { status: 'READY', active: true }); m.validation.approval = { method: 'reference-checksum', approvedAt: '2026-12-20T00:00:00Z', revision: 'a'.repeat(40), artifactVerifiedByServer: false };
    await render([m]);
    const text = container.textContent!;
    expect(text).toContain('Active, approved for distribution on the reference checksum');
    expect(text).toContain('Not verified: no station has downloaded and reported it yet');
    expect(text).toContain('Active does not mean it can run a robot');
    expect(text).not.toContain('Checksum matched');
    expect(find('Validate file (advanced)')).toBeDefined();         // the file check stays available
    m.validation.desktopVerifications = { r1: { robotId: 'r1', checksum: 'CHECKSUM_MISMATCH', revision: 'a'.repeat(40), registeredRevision: 'a'.repeat(40), runtime: 'NOT_TESTED', runtimeVersion: null, physical: 'NOT_VERIFIED', reportedAt: '2026-12-18T01:00:00Z' } };
    await render([m]);
    expect(container.textContent).toContain('1 refused it (wrong checksum or revision)');
  });

  it('says plainly that metadata alone verifies nothing when no station has reported', async () => {
    await render([withReference()]);
    await click('Details');
    expect(document.body.textContent).toContain('No station has reported yet. Metadata alone does not verify a checkpoint.');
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

  it('shows the compatibility checks, never presents the joint order as verified, and declares tasks without a JSON file', async () => {
    const registry = { type: 'act', huggingFaceId: 'a/b', revision: 'a'.repeat(40), files: [], cameras: ['front'], stateDim: 6, actionDim: 6, physicalAcceptance: 'NOT_ACCEPTED', origin: 'huggingface',
      compatibility: [{ check: 'robotType', status: 'OK', detail: 'SO-101 layout.' }, { check: 'jointOrder', status: 'UNVERIFIED', detail: 'Assumed.' }] } as never;
    await render([model({ id: 'm3', status: 'READY', validation: { registry } })]);
    await click('Details');
    expect(document.body.textContent).toContain('Joint order');
    expect(document.body.textContent).toContain('Not verified. Assumed.');
    expect(document.body.textContent).toContain('None declared');
    await click('Close');
    await click('Tasks');
    const [task, colours] = Array.from(document.body.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])'));
    await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(task, 'Pick a block into the tray'); task.dispatchEvent(new Event('input', { bubbles: true })); set.call(colours, 'Red, blue'); colours.dispatchEvent(new Event('input', { bubbles: true })); });
    expect((find('Save') as HTMLButtonElement).disabled).toBe(true);      // a task needs a destination
    await act(async () => { document.body.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
    await click('Save');
    expect(mocks.declareTasks).toHaveBeenCalledWith('org-1', 'm3', 'tok', [{ task: 'Pick a block into the tray', objects: ['red', 'blue'], destinations: ['tray'] }]);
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
