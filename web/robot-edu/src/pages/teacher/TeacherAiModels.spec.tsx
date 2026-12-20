// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { TeacherAiModels } from './TeacherAiModels';

const api = vi.hoisted(() => ({ list: vi.fn(), catalog: vi.fn() }));
vi.mock('../../lib/api', () => ({ schoolAiModelApi: api }));
vi.mock('../../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ status: 'active', roleCode: 'instructor', organizationId: 'org-1' }] }) }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't' } }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const model = (patch: Record<string, unknown>) => ({ id: 'm1', catalogKey: 'k', name: 'Block picker', version: '1', source: 's', license: 'apache-2.0', robotType: 'so101', runtime: 'lerobot', status: 'READY', active: true, createdAt: '2026-12-01',
  validation: { registry: { type: 'act', huggingFaceId: 'a/b', revision: 'a'.repeat(40), cameras: ['front'], supportedTasks: [{ task: 'pick_place', objects: ['red'], destinations: ['tray'] }] } }, ...patch });

async function show() {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><TeacherAiModels /></QueryClientProvider>); });
  const settle = (check: () => void) => vi.waitFor(async () => { await act(() => Promise.resolve()); check(); });
  return { host, settle, close: () => { act(() => root.unmount()); host.remove(); } };
}

it('lists only activated models of the school, with no management control and no hash', async () => {
  api.list.mockResolvedValue([model({}), model({ id: 'm2', name: 'Not activated', active: false })]);
  api.catalog.mockRejectedValue(new Error('not allowed'));
  const page = await show();
  await page.settle(() => expect(page.host.textContent).toContain('Block picker'));
  expect(api.list).toHaveBeenCalledWith('org-1', 't');
  expect(page.host.textContent).not.toContain('Not activated');
  expect(page.host.textContent).toContain('aaaaaaaaaaaa');
  expect(page.host.querySelectorAll('button, input, select, form')).toHaveLength(0);
  expect(page.host.textContent).not.toMatch(/sha-?256|checksum|dataset|training/i);
  page.close();
});

it('says so when nothing is activated', async () => {
  api.list.mockResolvedValue([]);
  api.catalog.mockResolvedValue([]);
  const page = await show();
  await page.settle(() => expect(page.host.textContent).toContain('No model is activated yet'));
  page.close();
});
