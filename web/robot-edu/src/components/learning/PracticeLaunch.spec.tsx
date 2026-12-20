// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PracticeLaunch } from './PracticeLaunch';

const mocks = vi.hoisted(() => ({ practice: vi.fn() }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't', user: { id: 'u' } }, sessionRevision: 0 }) }));
vi.mock('../../lib/api', async (orig) => ({ ...(await orig<typeof import('../../lib/api')>()), progressionApi: { activityPractice: mocks.practice } }));

const base = (language: 'blockly' | 'python', over: Record<string, unknown> = {}) => ({
  activityId: 'a1', activityType: 'guided_practice', activityTitle: 'T', required: true, courseId: 'c', courseTitle: 'C', lessonId: 'l', lessonTitle: 'L', lessonRef: 'C / L', organizationId: 'o', classroomId: 'r',
  assignment: { id: 'x', title: 'Mission', instructions: 'Do the thing.', difficulty: null, passScore: 60, gradingMethod: 'automatic', learningObjectives: ['Be safe'] },
  template: { language, hints: ['Try wait'], hintsEnabled: true }, objectives: [], rubric: [], mode: 'lesson_practice', completesActivity: true, graded: false,
  delivery: { delivered: false, classroomAssignmentId: null }, notice: { code: 'LESSON_PRACTICE', message: 'Guided practice: a passing simulation completes this activity.' }, ...over });

describe('PracticeLaunch', () => {
  let root: Root; let box: HTMLDivElement;
  beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); mocks.practice.mockReset(); });
  afterEach(() => { act(() => root.unmount()); box.remove(); });
  const show = async () => { await act(async () => { root.render(<MemoryRouter><PracticeLaunch activityId="a1" delivered={false} openDelivered={() => undefined} /></MemoryRouter>); await Promise.resolve(); await Promise.resolve(); }); };

  it('opens the Blockly Lab for a blockly template, with its mission and no assignment needed', async () => {
    mocks.practice.mockResolvedValue(base('blockly')); await show();
    expect(box.querySelector('a')?.getAttribute('href')).toBe('/blockly-lab?activity=a1');
    expect(box.textContent).toContain('Do the thing.'); expect(box.textContent).toContain('Be safe');
  });
  it('opens the Python Lab for a python template', async () => {
    mocks.practice.mockResolvedValue(base('python')); await show();
    expect(box.querySelector('a')?.getAttribute('href')).toBe('/python-lab?activity=a1');
  });
  it('says what is missing for an activity that needs an Instructor delivery, and still lets the student try', async () => {
    mocks.practice.mockResolvedValue(base('python', { mode: 'classroom_assignment', completesActivity: false, notice: { code: 'ASSIGNMENT_NOT_DELIVERED', message: 'Your Instructor has not assigned this practical to your class yet.' } })); await show();
    expect(box.querySelector('[data-testid="practice-notice"]')?.textContent).toContain('has not assigned');
  });
  it('shows the reason instead of a dead button when the practice is locked', async () => {
    mocks.practice.mockRejectedValue(new Error('Complete the previous module.')); await show();
    expect(box.querySelector('[data-testid="practice-unavailable"]')).not.toBeNull(); expect(box.querySelector('a')).toBeNull();
  });
});
