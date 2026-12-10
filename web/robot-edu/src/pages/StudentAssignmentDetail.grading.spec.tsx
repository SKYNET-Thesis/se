// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 'u1' } }, loading: false, sessionRevision: 0 }) }));
vi.mock('../lib/routePrefetch', () => ({ prefetchPracticeWorkspace: () => undefined }));

import { StudentAssignmentDetail } from './StudentAssignmentDetail';

const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
let root: Root; let container: HTMLDivElement;
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(async () => { await act(async () => { root.unmount(); }); container.remove(); vi.unstubAllGlobals(); });

const render = async (over: Record<string, unknown>) => {
  vi.stubGlobal('fetch', vi.fn((url: string) => String(url).includes('/attempts') ? json([]) : json({ id: 'ca1', title: 'Reach the target', lesson_title: 'M1', constraints: { kind: 'symbolic_program' }, challenge_id: null, status: 'published', ...over })));
  await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/my-learning/ca1']}><Routes><Route path="/my-learning/:classroomAssignmentId" element={<StudentAssignmentDetail />} /></Routes></MemoryRouter></QueryClientProvider>); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
};
const grading = () => /Grading: (automatic \+ instructor|automatic|by your instructor)/.exec(container.textContent ?? '')?.[0] ?? null;
const details = () => container.querySelector('[aria-label="Assignment details"]');

describe('StudentAssignmentDetail grading line (F10)', () => {
  it.each([
    ['automatic with a challenge', { grading_method: 'automatic', challenge_id: 'ch-1' }, 'Grading: automatic'],
    ['automatic on a quiz', { grading_method: 'automatic', constraints: { kind: 'knowledge_check' } }, 'Grading: automatic'],
    ['automatic on a physical lab', { grading_method: 'automatic', constraints: { kind: 'physical_lab' } }, 'Grading: automatic'],
    ['automatic without a challenge', { grading_method: 'automatic' }, null],
    ['manual without a challenge', { grading_method: 'manual' }, 'Grading: by your instructor'],
    ['manual with a challenge', { grading_method: 'manual', challenge_id: 'ch-1' }, 'Grading: by your instructor'],
    ['mixed without a challenge', { grading_method: 'mixed' }, 'Grading: by your instructor'],
    ['mixed with a challenge', { grading_method: 'mixed', challenge_id: 'ch-1' }, 'Grading: automatic + instructor'],
    ['not set', {}, null],
  ])('%s', async (_name, over, expected) => {
    await render(over);
    expect(container.textContent).toContain('Reach the target');
    expect(grading()).toBe(expected);
  });

  it('shows no empty details box when the hidden grading method was the only setting', async () => {
    await render({ grading_method: 'automatic' });
    expect(details()).toBeNull();
  });

  it('keeps the other settings when the grading line is hidden', async () => {
    await render({ grading_method: 'automatic', assignment_type: 'knowledge', pass_score: 5 });
    expect(details()?.textContent).toContain('Type: Knowledge-based');
    expect(details()?.textContent).toContain('Pass score: 5');
    expect(grading()).toBeNull();
  });

  it.each(['draft', 'published'])('applies the same rule to a %s delivery', async (status) => {
    await render({ status, grading_method: 'manual' });
    expect(grading()).toBe('Grading: by your instructor');
  });
});
