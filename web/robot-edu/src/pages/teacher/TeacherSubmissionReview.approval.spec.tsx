// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeacherSubmissionReview } from './TeacherSubmissionReview';

// PR-W1: the review page opened from a class carries the same physical-approval panel as the Submissions menu, separate from grading.
const mocks = vi.hoisted(() => ({
  submission: vi.fn(), forSubmission: vi.fn(), eligibility: vi.fn(), approve: vi.fn(), capabilities: vi.fn(), robots: vi.fn(), assess: vi.fn(), release: vi.fn(),
}));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('../../components/submission/TeacherAttemptPanel', () => ({ TeacherAttemptPanel: () => null }));
vi.mock('../../components/learning/PythonSourceViewer', () => ({ PythonSourceViewer: ({ source }: { source: string }) => <pre data-testid="source">{source}</pre> }));
vi.mock('../../lib/robotExecutionApi', () => ({ robotExecutionApi: { forSubmission: mocks.forSubmission, eligibility: mocks.eligibility, approve: mocks.approve, capabilities: mocks.capabilities, stop: vi.fn() } }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual, instructorApi: { ...actual.instructorApi, submission: mocks.submission, assess: mocks.assess, releaseGrading: mocks.release }, labSessionApi: { robots: mocks.robots } };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const python = (language: 'python' | 'blockly') => ({ id: 'pv1', versionNumber: 1, robotProgram: { kind: 'so101_plan', steps: [] }, workspaceJson: { language, source: 'robot.home()' } });
const detail = (over: Record<string, unknown> = {}) => ({
  id: 'sub-1', assignment_id: 'a1', learner_user_id: 'u1', status: 'submitted', submitted_at: '2026-11-13T01:00:00Z', full_name: 'Ada', assignment_title: 'Wave',
  attempt: null, program_version: python('python'), symbolic_evaluation: null, experiments: [], assessment: null, feedback: [], rubric_criteria: [], ...over,
});

describe('TeacherSubmissionReview: physical demonstration approval', () => {
  let container: HTMLDivElement; let root: Root;
  const text = () => container.textContent ?? '';
  const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); vi.clearAllMocks();
    mocks.forSubmission.mockResolvedValue([]); mocks.capabilities.mockResolvedValue({ physicalEnabled: false });
    mocks.robots.mockResolvedValue([{ robotId: 'r1', name: 'Rig', serialNo: 'X', reservation: 'this_classroom' }]);
    mocks.eligibility.mockResolvedValue({ eligible: true, problems: [], simulation: { engine: 'mujoco', state: 'COMPLETED', verdict: 'NOT_EVALUATED' } });
    mocks.approve.mockResolvedValue({});
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const open = async (over: Record<string, unknown> = {}) => {
    mocks.submission.mockResolvedValue(detail(over));
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/teacher/classes/c1/submissions/sub-1']}><Routes><Route path="/teacher/classes/:classroomId/submissions/:submissionId" element={<TeacherSubmissionReview />} /></Routes></MemoryRouter></QueryClientProvider>); });
    for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  it('a Python submission opened from the class shows the program and the Approve panel, apart from the grade', async () => {
    await open();
    expect(container.querySelector('[data-testid="source"]')!.textContent).toBe('robot.home()');
    const section = container.querySelector('section[aria-label="Physical demonstration"]')!;
    expect(section.textContent).toContain('separate from grading');
    expect(section.querySelector('[data-testid="approval-eligibility"]')!.getAttribute('data-eligible')).toBe('true');
    expect(text()).toContain('Ready for approval');
    expect(text()).toContain('Simulation: mujoco');
  });

  it('a Blockly submission gets the same panel', async () => {
    await open({ program_version: python('blockly') });
    expect(container.querySelector('section[aria-label="Physical demonstration"]')).not.toBeNull();
  });

  it('Approve sends the chosen robot for this submission, and never touches grading', async () => {
    await open();
    await act(async () => { button('Approve')!.click(); });
    expect(mocks.approve).toHaveBeenCalledWith('tok', 'sub-1', 'r1', false);
    expect(mocks.assess).not.toHaveBeenCalled(); expect(mocks.release).not.toHaveBeenCalled();
  });

  it('a run that was not MuJoCo, or a student who left, disables Approve and says why; grading stays usable', async () => {
    mocks.eligibility.mockResolvedValue({ eligible: false, problems: [{ code: 'SIMULATION_NOT_MUJOCO', message: 'Only a program that was simulated with MuJoCo can be sent to a robot (this run used a different engine).' }, { code: 'STUDENT_NOT_IN_CLASS', message: 'The student is no longer an active member of this classroom.' }], simulation: { engine: 'mock', state: 'COMPLETED', verdict: 'NOT_EVALUATED' } });
    await open();
    expect(text()).toContain('Not ready for approval');
    expect(text()).toContain('simulated with MuJoCo');
    expect(text()).toContain('no longer an active member');
    expect(button('Approve')!.disabled).toBe(true);
    expect(container.querySelector('section[aria-label="Submitted answers"]')).not.toBeNull();
  });

  it('with no Lab Session it says to start one, and offers no Approve', async () => {
    mocks.robots.mockResolvedValue([{ robotId: 'r1', name: 'Rig', serialNo: 'X', reservation: 'none' }]);
    await open();
    expect(text()).toContain('Start a Lab Session');
    expect(button('Approve')).toBeUndefined();
  });

  it('a submission that is not a Python/Blockly program has no robot panel', async () => {
    await open({ program_version: { id: 'pv2', versionNumber: 1, robotProgram: { steps: [] }, workspaceJson: { blocks: {} } } });
    expect(container.querySelector('section[aria-label="Physical demonstration"]')).toBeNull();
    expect(mocks.forSubmission).not.toHaveBeenCalled();
  });

  it('when the server has robot execution off, the panel stays hidden and the review still works', async () => {
    mocks.forSubmission.mockRejectedValue(new Error('503'));
    await open();
    expect(container.querySelector('section[aria-label="Robot execution"]')).toBeNull();
    expect(container.querySelector('section[aria-label="Submitted answers"]')).not.toBeNull();
  });
});
