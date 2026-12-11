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
const grading = () => /Grading: (simulation check, then your instructor|automatic \+ instructor|automatic|by your instructor)/.exec(container.textContent ?? '')?.[0] ?? null;

describe('StudentAssignmentDetail grading line for practical labs (#345 x V2)', () => {
  it.each([
    ['Blockly Lab with simulationCriteria', { grading_method: 'automatic', constraints: { language: 'blockly', simulationCriteria: { version: 1 } } }, 'Grading: simulation check, then your instructor'],
    ['Python Practical with simulationCriteria', { grading_method: 'mixed', constraints: { language: 'python', simulationCriteria: { version: 1 } } }, 'Grading: simulation check, then your instructor'],
    ['Python Practical without criteria', { grading_method: 'automatic', constraints: { language: 'python' } }, 'Grading: by your instructor'],
    ['Python Practical, manual', { grading_method: 'manual', constraints: { language: 'python', simulationCriteria: { version: 1 } } }, 'Grading: simulation check, then your instructor'],
  ])('%s is never presented as automatic', async (_name, over, expected) => {
    await render(over);
    expect(grading()).toBe(expected);
    expect(container.textContent).not.toMatch(/Grading: automatic/);
  });
  it('keeps the Assignment details block in place, once, with its type and pass score (UI5 layout unchanged)', async () => {
    await render({ grading_method: 'manual', assignment_type: 'blockly', pass_score: 60, constraints: { language: 'blockly' } });
    expect(container.querySelectorAll('[aria-label="Assignment details"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="assignment-type"]')?.textContent).toContain('Type:');
    expect(container.textContent).toContain('Pass score: 60');
    expect(container.querySelectorAll('[data-testid="academic-warning"], [data-testid="rubric-warning"]')).toHaveLength(0); // instructor advice never reaches the student
  });
});
