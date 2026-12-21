// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KnowledgeCheckAttempt } from './KnowledgeCheckAttempt';
import { QuizCourseNextSteps } from './QuizCourseNextSteps';

const api = vi.hoisted(() => ({ coursePath: vi.fn(), lessonDetail: vi.fn(), createAttempt: vi.fn(), attemptHistory: vi.fn(), detail: vi.fn() }));
vi.mock('../../lib/api', () => ({
  progressionApi: { coursePath: api.coursePath }, catalogApi: { lessonDetail: api.lessonDetail },
  learnerApi: { createAttempt: api.createAttempt, attemptHistory: api.attemptHistory }, assignmentApi: { detail: api.detail },
}));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok', user: { id: 'u1' } }, sessionRevision: 1 }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const activity = (id: string, type: string, assignment?: string) => ({ id, title: id, type, ordinal: 1, required: true, content_ref: assignment ? { kind: 'assignment', id: assignment } : { kind: 'none' } });
const module_ = (id: string, activities: unknown[]) => ({
  id, course_id: 'c1', course_title: 'Course', title: id, ordinal: 1, sectionSource: 'database', status: 'current', content: null, assignment: null, assignments: [],
  databaseSections: [{ id: 's', title: 'Section', ordinal: 1, activities }],
});
const lesson = module_('m1', [activity('read', 'reading'), activity('quiz', 'knowledge_check', 'template-1')]) as never;
const path = (...statuses: string[]) => ({ lessons: statuses.map((status, i) => ({ id: `m${i + 1}`, status })) });
const attempts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `at-${i}`, status: 'submitted' }));

let where = '';
function Probe() { where = useLocation().pathname; return null; }

describe('QuizCourseNextSteps', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); vi.clearAllMocks();
    api.detail.mockResolvedValue({ status: 'published', max_attempts: 2 }); api.attemptHistory.mockResolvedValue(attempts(1));
    api.coursePath.mockResolvedValue(path('completed', 'current'));
    api.lessonDetail.mockResolvedValue(module_('m2', [activity('next-first', 'reading'), activity('next-second', 'reading')]));
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const mount = async (node: React.ReactNode) => {
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/practice/at-0']}>{node}<Probe /></MemoryRouter></QueryClientProvider>); });
    await settle();
  };
  const steps = (passed: boolean | null) => <QuizCourseNextSteps lesson={lesson} classroomAssignmentId="ca-1" assignmentId="template-1" passed={passed} token="tok" />;
  const find = (label: string) => Array.from(container.querySelectorAll('a, button')).find((el) => el.textContent === label) as HTMLButtonElement | undefined;
  const click = async (label: string) => { await act(async () => { find(label)!.click(); }); await settle(); };

  it('passed: continues to the first activity of the next module', async () => {
    await mount(steps(true));
    expect(find('Retake quiz')).toBeUndefined();
    await click('Continue to next module →');
    expect(where).toBe('/courses/c1/lessons/m2/activities/next-first');
  });

  it('passed the last module: back to the course', async () => {
    api.coursePath.mockResolvedValue(path('completed'));
    await mount(steps(true));
    expect(find('Continue to next module →')).toBeUndefined();
    expect(find('Back to course')!.getAttribute('href')).toBe('/courses/c1');
  });

  it('passed while the module still has other work: the next one stays closed, with the reason', async () => {
    api.coursePath.mockResolvedValue(path('current', 'locked'));
    await mount(steps(true));
    expect(find('Continue to next module →')!.disabled).toBe(true);
    expect(container.textContent).toContain('Complete the remaining activities in this module');
  });

  it('back to lesson points at the quiz activity, and history stays as a secondary link', async () => {
    await mount(steps(true));
    expect(find('Back to lesson')!.getAttribute('href')).toBe('/courses/c1/lessons/m1/activities/quiz');
    expect(find('View attempt history')!.getAttribute('href')).toBe('/my-learning/ca-1');
  });

  it('failed with attempts left: retake starts a new attempt in place', async () => {
    api.createAttempt.mockResolvedValue({ id: 'at-new' });
    await mount(steps(false));
    expect(find('Continue to next module →')).toBeUndefined();
    expect(find('Back to lesson')).toBeDefined();
    await click('Retake quiz');
    expect(api.createAttempt).toHaveBeenCalledWith('ca-1', 'tok');
    expect(where).toBe('/practice/at-new');
  });

  it('failed with no attempt left: only the way back to the lesson', async () => {
    api.attemptHistory.mockResolvedValue(attempts(2));
    await mount(steps(false));
    expect(find('Retake quiz')).toBeUndefined();
    expect(find('Back to lesson')).toBeDefined();
  });

  it('after submitting, the quiz shows these steps instead of the old exit and the spent submit button', async () => {
    const snapshot = { kind: 'question_bank_quiz' as const, schemaVersion: 1 as const, passPercent: 50, questions: [{ questionVersionId: 'q1', stem: 'Q?', type: 'single_choice', options: [{ id: 'o1', text: 'A' }] }] };
    const onSubmit = vi.fn().mockResolvedValue({ passed: true, score: 100 });
    await mount(<KnowledgeCheckAttempt title="Quiz" snapshot={snapshot} onSubmit={onSubmit} backTo={{ to: '/my-learning/ca-1', label: 'Back to this quiz' }} nextSteps={(result) => steps(result ? result.passed : null)} />);
    expect(find('Back to lesson')).toBeUndefined();
    await act(async () => { container.querySelector<HTMLInputElement>('input[type="radio"]')!.click(); });
    await click('Submit quiz');
    expect(find('Continue to next module →')).toBeDefined();
    expect(find('Back to this quiz')).toBeUndefined();
    expect(find('Submitted')).toBeUndefined();
  });
});
