// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ submission: vi.fn(), attemptFiles: vi.fn() }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('../studio/BlocklyCanvas', () => ({ BlocklyCanvas: () => <div /> }));
vi.mock('../robot/RobotExecutionPanel', () => ({ RobotExecutionPanel: (props: { variant?: string }) => <section aria-label="Robot execution" data-variant={props.variant} /> }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual, instructorApi: { ...actual.instructorApi, submission: mocks.submission, attemptFiles: mocks.attemptFiles } };
});
import { SubmissionReviewDetail } from './SubmissionReviewDetail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
const detail = (workspaceJson: unknown) => ({
  id: 'sub-1', assignment_id: 'a1', learner_user_id: 'u1', status: 'submitted', submitted_at: '2026-11-13T01:00:00Z', origin: 'original', full_name: 'Demo Student', email: null, assignment_title: 'Pose',
  attempt: { id: 'att-1', attemptNumber: 1, gradingReleasedAt: null },
  program_version: { id: 'pv-1', versionNumber: 1, snapshotSource: 'submission', workspaceJson, robotProgram: { steps: [{ op: 'home' }] }, validationResult: null, createdAt: '2026-11-13T00:50:00Z' },
  experiment: null, experiments: [], symbolic_evaluation: null, assessment: null, feedback: [], rubric_criteria: [{ id: 'c1', title: 'Sequence', description: null, maxPoints: '10.00', ordinal: 1 }],
});
let container: HTMLDivElement; let root: Root;
const mount = async () => { await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><SubmissionReviewDetail submissionId="sub-1" token="tok" classroomId="c1" allSubmissions={[]} onSelect={() => undefined} /></MemoryRouter></QueryClientProvider>); }); await flush(); };
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); mocks.attemptFiles.mockResolvedValue([]); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllMocks(); });

describe('Submission review layout: grading and physical approval are separate', () => {
  it.each(['python', 'blockly'])('puts the %s physical approval in its own card, outside the program card and the grading panel', async (language) => {
    mocks.submission.mockResolvedValue(detail({ language, jobId: 'j1', source: 'robot.home()\n', blocklyWorkspace: language === 'blockly' ? { blocks: { blocks: [] } } : undefined }));
    await mount();
    const panel = container.querySelector('section[aria-label="Robot execution"]')!;
    expect(panel).not.toBeNull();
    expect(panel.getAttribute('data-variant')).toBe('card');
    expect(container.querySelector('[data-testid="python-submission"]')!.contains(panel)).toBe(false);
    expect(container.querySelector('aside[aria-label="Grading panel"]')!.contains(panel)).toBe(false);
    expect(container.querySelectorAll('section[aria-label="Robot execution"]')).toHaveLength(1);
  });

  it('shows no physical approval for a classic Blockly submission', async () => {
    mocks.submission.mockResolvedValue(detail({ blocks: { marker: 'SUBMITTED' } }));
    await mount();
    expect(container.querySelector('section[aria-label="Robot execution"]')).toBeNull();
  });
});
