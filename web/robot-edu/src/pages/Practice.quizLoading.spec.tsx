// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { Practice } from './Practice';

const mocks = vi.hoisted(() => ({ session: { access_token: 'token', user: { id: 'student' } }, attempt: vi.fn(), program: vi.fn() }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: mocks.session }) }));
vi.mock('../components/studio/BlocklyCanvas', () => ({ BlocklyCanvas: () => null }));
vi.mock('../components/studio/So101Viewer3D', () => ({ So101Viewer3D: () => null }));
vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return { ...actual, learnerApi: { ...actual.learnerApi, attempt: mocks.attempt, program: mocks.program } };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('loading a quiz attempt', () => {
  it('does not look like the Blockly workspace and requests no program', async () => {
    mocks.attempt.mockReturnValue(new Promise(() => undefined));
    const host = document.createElement('div'); const root = createRoot(host);
    await act(async () => {
      root.render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[{ pathname: '/practice/a1', state: { kind: 'quiz' } }]}>
        <Routes><Route path="/practice/:attemptId" element={<Practice />} /></Routes></MemoryRouter></QueryClientProvider>);
    });
    expect(host.textContent).toContain('Opening your quiz');
    expect(host.textContent).not.toContain('Restoring your saved program');
    expect(host.textContent).not.toContain('Practice workspace');
    expect(mocks.program).not.toHaveBeenCalled();
    act(() => root.unmount());
  });
});
