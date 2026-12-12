// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 'u1' } }, loading: false, sessionRevision: 0 }) }));
vi.mock('../lib/routePrefetch', () => ({ prefetchPracticeWorkspace: () => undefined }));
import { StudentAssignmentDetail } from './StudentAssignmentDetail';

// PR-S2: Student = Web only. Every practical opens in a Web lab (or says what it is); nothing sends the student to VISTA Desktop.
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
const Where = () => { const l = useLocation(); return <p data-testid="where">{l.pathname}{l.search}</p>; };
let root: Root; let container: HTMLDivElement;
const assignment = (over: Record<string, unknown>) => ({ id: 'ca1', title: 'Wave', lesson_title: 'Module 2', available_from: null, close_at: null, due_at: null, max_attempts: 3, status: 'published', ...over });
const open = async (body: Record<string, unknown>) => {
  vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('/attempts') ? json([]) : json(assignment(body))));
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/my-learning/ca1']}><Routes>
      <Route path="/my-learning/:classroomAssignmentId" element={<StudentAssignmentDetail />} /><Route path="*" element={<Where />} /></Routes></MemoryRouter></QueryClientProvider>);
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
};
const button = (label: string) => Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const where = () => container.querySelector('[data-testid="where"]')?.textContent;

beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); vi.unstubAllGlobals(); });

describe('StudentAssignmentDetail: practicals open on the Web', () => {
  it('a Blockly assignment opens the Blockly Lab', async () => {
    await open({ constraints: { language: 'blockly' } });
    expect(button('Open Coding Studio')).toBeDefined();
    await act(async () => { button('Open Coding Studio')!.click(); });
    expect(where()).toBe('/blockly-lab?assignment=ca1');
  });

  it('a Python assignment opens the Python Lab', async () => {
    await open({ constraints: { language: 'python' } });
    await act(async () => { button('Open Coding Studio')!.click(); });
    expect(where()).toBe('/python-lab?assignment=ca1');
  });

  it('an old assignment flagged requiresDesktop shows no Desktop launcher, link or text, and still opens its Web lab', async () => {
    await open({ constraints: { language: 'python', requiresDesktop: true } });
    expect(container.textContent).not.toMatch(/Desktop|vista-lab|Lab Station/i);
    expect(container.querySelector('a[href^="vista-lab:"]')).toBeNull();
    expect(container.querySelector('a[href="/download"]')).toBeNull();
    await act(async () => { button('Open Coding Studio')!.click(); });
    expect(where()).toBe('/python-lab?assignment=ca1');
  });

  it('a robot-lab assignment says the instructor demonstrates the robot and sends the student nowhere near Desktop', async () => {
    await open({ constraints: { kind: 'physical_lab' }, assignment_type: 'robot_lab' });
    const note = container.querySelector('[data-testid="robot-demo-note"]')?.textContent ?? '';
    expect(note).toMatch(/instructor/i);
    expect(note).toMatch(/do not need to install/i);
    expect(container.textContent).not.toMatch(/VISTA Desktop|vista-lab/i);
    expect(container.querySelector('a[href^="vista-lab:"]')).toBeNull();
  });

  it('a quiz has no robot note', async () => {
    await open({ constraints: { kind: 'knowledge_check' } });
    expect(container.querySelector('[data-testid="robot-demo-note"]')).toBeNull();
  });
});
