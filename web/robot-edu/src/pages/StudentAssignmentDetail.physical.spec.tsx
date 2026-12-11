// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const had = 'IS_REACT_ACT_ENVIRONMENT' in g; const prior = g.IS_REACT_ACT_ENVIRONMENT; g.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => { if (had) g.IS_REACT_ACT_ENVIRONMENT = prior; else delete g.IS_REACT_ACT_ENVIRONMENT; });
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 'u1' } }, loading: false, sessionRevision: 0 }) }));
vi.mock('../lib/routePrefetch', () => ({ prefetchPracticeWorkspace: () => undefined }));
import { StudentAssignmentDetail } from './StudentAssignmentDetail';

// W3: the physical demonstration of a submitted practical is visible to its student, read only, and nowhere else.
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const attempt = (over: Record<string, unknown> = {}) => ({ id: 'a1', classroom_assignment_id: 'ca1', attempt_number: 1, status: 'submitted', started_at: '2026-12-09T09:00:00Z', submitted_at: '2026-12-09T09:30:00Z', score: null, passed: null, has_draft: false, draft_saved_at: null, grading_released: false, grading_released_at: null, submission_id: 'sub-1', submission_origin: 'original', file_count: 0, ...over });
const exec = { id: 'e1', submissionId: 'sub-1', state: 'RUNNING', engine: 'so101-follower', physical: true, startBefore: '2026-12-09T10:10:00Z', stepsDone: null, createdAt: '2026-12-09T10:00:00Z', finishedAt: null, note: null };
let root: Root; let container: HTMLDivElement; let calls: string[];
const open = async (constraints: Record<string, unknown>, attempts: unknown[], executions: unknown[] | number | ((url: string) => unknown[]) = [exec]) => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const u = String(url); calls.push(`${init?.method ?? 'GET'} ${u}`);
    if (u.includes('/robot-executions')) return typeof executions === 'number' ? json({ message: 'x' }, executions) : json(typeof executions === 'function' ? executions(u) : executions);
    if (u.includes('/attempts')) return json(attempts);
    return json({ id: 'ca1', title: 'Wave', lesson_title: 'Module 2', available_from: null, close_at: null, due_at: null, max_attempts: 3, status: 'published', constraints });
  }));
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/my-learning/ca1']}><Routes>
      <Route path="/my-learning/:classroomAssignmentId" element={<StudentAssignmentDetail />} /></Routes></MemoryRouter></QueryClientProvider>);
  });
  for (let i = 0; i < 20; i++) { await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); if (!container.textContent?.includes('Checking the demonstration') && !container.textContent?.includes('Loading assignment')) break; }
};
const section = () => container.querySelector('[data-testid="physical-demonstration"]');

beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); vi.unstubAllGlobals(); });

describe('StudentAssignmentDetail: Physical demonstration', () => {
  it('a submitted Python practical shows the state of its demonstration, read from its own submission only', async () => {
    await open({ language: 'python' }, [attempt()]);
    expect(section()?.textContent).toContain('Running');
    expect(calls.some((c) => c === 'GET http://localhost:3001/api/v1/submissions/sub-1/robot-executions' || /GET .*\/submissions\/sub-1\/robot-executions$/.test(c))).toBe(true);
    expect(calls.every((c) => c.startsWith('GET'))).toBe(true); // nothing is ever sent from this page
  });
  it('a submitted Blockly practical with no approved demonstration says "Not requested"', async () => {
    await open({ language: 'blockly' }, [attempt()], []);
    expect(section()?.textContent).toContain('Not requested');
  });
  it('shows a demonstration approved on an earlier submitted attempt, even after a newer one was handed in', async () => {
    await open({ language: 'python' }, [attempt({ id: 'a1', attempt_number: 1, submission_id: 'sub-1' }), attempt({ id: 'a2', attempt_number: 2, submission_id: 'sub-2' })],
      (url: string) => (url.includes('/sub-1/') ? [{ ...exec, state: 'COMPLETED' }] : []));
    expect(section()?.textContent).toContain('Completed');
    expect(section()?.textContent).not.toContain('Not requested');
  });
  it('not shown before anything is handed in, nor for quizzes', async () => {
    await open({ language: 'python' }, [attempt({ status: 'in_progress', submission_id: null, submitted_at: null })]);
    expect(section()).toBeNull(); expect(calls.some((c) => c.includes('robot-executions'))).toBe(false);
    act(() => root.unmount()); container.remove(); container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    await open({ kind: 'knowledge_check' }, [attempt()]);
    expect(section()).toBeNull();
  });
  it('an error or missing permission does not break the assignment page', async () => {
    await open({ language: 'python' }, [attempt()], 403);
    expect(section()?.textContent).toContain('cannot see a robot demonstration');
    expect(container.textContent).toContain('Your attempts');
  });
  it('Student Web Only: no Desktop wording and no robot control on the page', async () => {
    await open({ language: 'python' }, [attempt()]);
    expect(container.textContent).not.toMatch(/VISTA Desktop|vista-lab/i);
    const names = Array.from(section()?.querySelectorAll('button,a') ?? []).map((e) => e.textContent).join('|');
    expect(names).not.toMatch(/start|arm|connect|approve|retry|stop/i);
  });
});
