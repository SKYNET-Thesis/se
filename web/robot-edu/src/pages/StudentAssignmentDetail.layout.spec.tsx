// @vitest-environment jsdom
// UI-01: a long module title with no spaces (VISTA_ACCEPTANCE_20261202_M1) must stay inside its own cell and never run over the "Available" column.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 'u1' } }, loading: false, sessionRevision: 0 }) }));
vi.mock('../lib/routePrefetch', () => ({ prefetchPracticeWorkspace: () => undefined }));

import { StudentAssignmentDetail } from './StudentAssignmentDetail';

const LONG = 'VISTA_ACCEPTANCE_20261202_MODULE_WITH_A_VERY_LONG_UNBROKEN_TITLE_M1';
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
let root: Root; let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('/attempts') ? json([]) : json({
    id: 'ca1', title: 'Quiz', lesson_title: LONG, constraints: { kind: 'knowledge_check' }, available_from: null, close_at: null, due_at: null, max_attempts: 3, status: 'published' })));
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); vi.unstubAllGlobals(); });

describe('StudentAssignmentDetail facts grid', () => {
  it('lets a long unbroken module title wrap inside its own cell and collapses columns on narrow screens', async () => {
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/my-learning/ca1']}><Routes><Route path="/my-learning/:classroomAssignmentId" element={<StudentAssignmentDetail />} /></Routes></MemoryRouter></QueryClientProvider>); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    const module = container.querySelector('[data-testid="fact-module"]') as HTMLElement;
    expect(module.textContent).toBe(LONG);
    expect(module.className).toMatch(/\bbreak-words\b/);
    expect(module.className).toMatch(/\bmin-w-0\b/);
    const grid = container.querySelector('[data-testid="assignment-facts"]') as HTMLElement;
    expect(grid.className).toMatch(/\bsm:grid-cols-2\b/);           // tablet: two columns, so a long title has room
    expect(grid.className).toMatch(/\blg:grid-cols-4\b/);           // wide: four columns
    expect(grid.className).not.toMatch(/(^|\s)sm:grid-cols-4\b/);   // the old fixed four columns from 640 px is what caused the overlap
    for (const cell of Array.from(grid.children)) expect((cell as HTMLElement).className).toMatch(/\bmin-w-0\b/);
  });
});

describe('StudentAssignmentDetail of a locked module', () => {
  it('shows the server reason and offers no way to start the work', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('/attempts') ? json([]) : json({
      id: 'ca1', title: 'Arm moves', lesson_title: 'Module 2', constraints: { language: 'python' }, available_from: null, close_at: null, due_at: null, max_attempts: 3, status: 'published',
      lock_reason: 'Complete Module 1 before starting this lesson.' })));
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/my-learning/ca1']}><Routes><Route path="/my-learning/:classroomAssignmentId" element={<StudentAssignmentDetail />} /></Routes></MemoryRouter></QueryClientProvider>); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(container.textContent).toContain('Complete Module 1 before starting this lesson.');
    expect(container.textContent).not.toContain('Open Coding Studio');
    const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Module locked');
    expect(button?.disabled).toBe(true);
  });
});
