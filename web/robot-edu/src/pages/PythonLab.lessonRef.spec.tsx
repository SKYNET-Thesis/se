// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PythonLab } from './PythonLab';

const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 's' } } }) }));
vi.mock('../contexts/RoleContext', () => ({ useRole: () => ({ memberships: [{ organizationId: 'org-1', status: 'active', roleCode: 'student' }] }) }));
vi.mock('../components/learning/PythonEditor', () => ({ PythonEditor: () => <div /> }));
vi.mock('../lib/pythonLabApi', () => ({ pythonLabApi: { list: vi.fn().mockResolvedValue([]), assignments: vi.fn().mockResolvedValue([]), create: mocks.create, submit: vi.fn(), cancel: vi.fn() } }));

describe('PythonLab lesson reference', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); mocks.create.mockResolvedValue({ id: 'j1', state: 'QUEUED' }); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks(); });
  const open = async (url: string) => { await act(async () => { root.render(<MemoryRouter initialEntries={[url]}><PythonLab /></MemoryRouter>); }); await act(async () => { await Promise.resolve(); }); };
  const runButton = () => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Run & Evaluate')) as HTMLButtonElement;

  it('sends the lesson reference from the link with the job and shows it', async () => {
    await open('/python-lab?lessonRef=' + encodeURIComponent('Advanced Robotics / Plan a pick'));
    expect(container.querySelector('[data-testid="python-lab-lesson"]')?.textContent).toContain('Advanced Robotics / Plan a pick');
    await act(async () => { runButton().click(); });
    expect(mocks.create).toHaveBeenCalledWith('t', expect.objectContaining({ organizationId: 'org-1', lessonRef: 'Advanced Robotics / Plan a pick' }));
  });
  it('sends no lesson reference when opened directly', async () => {
    await open('/python-lab');
    expect(container.querySelector('[data-testid="python-lab-lesson"]')).toBeNull();
    await act(async () => { runButton().click(); });
    expect(mocks.create.mock.calls[0][1].lessonRef).toBeUndefined();
  });
});
