// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LessonViewer } from './LessonViewer';
import { ApiError, type LessonDetailResponse } from '../lib/api';

const mocks = vi.hoisted(() => ({ session: { access_token: 'token', user: { id: 'student' } }, lessonDetail: vi.fn(), coursePath: vi.fn(), myLearning: vi.fn() }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: mocks.session, loading: false, sessionRevision: 0 }) }));
vi.mock('../lib/api', async (original) => { const actual = await original<typeof import('../lib/api')>(); return { ...actual, catalogApi: { ...actual.catalogApi, lessonDetail: (...args: unknown[]) => mocks.lessonDetail(...args) }, progressionApi: { ...actual.progressionApi, coursePath: (...args: unknown[]) => mocks.coursePath(...args) }, learnerApi: { ...actual.learnerApi, myLearning: (...args: unknown[]) => mocks.myLearning(...args) } }; });

const lesson: LessonDetailResponse = { id: 'lesson-2', course_id: 'course-1', course_title: 'Robotics Fundamentals', sectionSource: 'legacy', title: 'Move the Robot', ordinal: 2, status: 'current', progressPercent: 0, lockReason: null, prerequisites: [], objectives: [], created_at: '', activeAttempt: null, priorAttempt: null, qualification: null, content: { version: 1, summary: 'Learn deterministic motion sequencing.', learningObjectives: [], conceptSections: [{ title: 'Deterministic Sequencing', content: 'Robots execute one step at a time.' }], robotConcept: 'The robot interprets a target in its workspace.', taskPreview: 'Program the left arm to home, move to Target A, and wait.', estimatedMinutes: 20, safetyNotes: ['Keep the workspace clear.'], completionCriteria: 'Complete the target-position simulation.' }, assignment: { id: 'a2', classroomAssignmentId: 'ca2', title: 'Reach Target A', instructions: 'Build a safe sequence.', allowedBlocks: ['arm.select', 'home', 'preview.move_xyz', 'wait'], constraints: { kind: 'symbolic_program' } } };

describe('LessonViewer activity-map boundary', () => {
  let root: Root; let container: HTMLDivElement;
  beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); mocks.lessonDetail.mockResolvedValue(lesson); mocks.coursePath.mockResolvedValue({ course: { level: 'BEGINNER' }, lessons: [] }); mocks.myLearning.mockResolvedValue([]); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks(); });
  async function render() { const client = new QueryClient({ defaultOptions: { queries: { retry: false } } }); await act(async () => { root.render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2']}><Routes><Route path="/courses/:courseId/lessons/:lessonId" element={<LessonViewer />} /></Routes></MemoryRouter></QueryClientProvider>); }); await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); }); }
  it('renders an activity map rather than the instructional article', async () => {
    await render();
    expect(container.textContent).toContain('Learning activities');
    expect(container.textContent).not.toContain('C1-L2');
    expect(container.textContent).toContain('Movement Fundamentals');
    expect(container.textContent).toContain('Understanding Robot Movement');
    expect(container.textContent).toContain('Reading • 4 min');
    expect(container.textContent).toContain('Robot Concept in Action');
    expect(container.textContent).toContain('Demonstration • 3 min');
    expect(container.textContent).toContain('Practice');
    expect(container.textContent).toContain('Build Your Move the Robot Sequence');
    expect(container.textContent).toContain('Reach Target A');
    expect(container.textContent).toContain('Simulation Feedback');

    // Instructional content must NOT be dumped into overview
    expect(container.textContent).not.toContain('Learn the Concepts');
    expect(container.textContent).not.toContain('Safety Protocols');
    expect(container.textContent).not.toContain('Your Practice Mission');
    expect(container.textContent).not.toContain('Deterministic Sequencing');
    expect(container.textContent).not.toContain('Target Positioning');

    // Activity links point to focused activity workspace
    const readingLink = container.querySelector('a[href*="/activities/lesson-2-reading-1"]');
    expect(readingLink).not.toBeNull();
  });

  it('does not render Practice Quiz questions on the module overview', async () => {
    mocks.lessonDetail.mockResolvedValueOnce({
      ...lesson,
      id: 'lesson-1',
      ordinal: 1,
      title: 'Meet Your Robot',
      assignment: {
        id: 'a1',
        classroomAssignmentId: 'ca1',
        title: 'Safety Knowledge Check',
        instructions: 'Check your knowledge before operating the robot.',
        allowedBlocks: [],
        constraints: {
          kind: 'knowledge_check',
          questions: [
            { id: 'q1', prompt: 'Which command homes the robot?', options: ['home', 'stop', 'power'] },
          ],
        },
      },
    });
    await render();
    expect(container.textContent).toContain('Safety Knowledge Check');
    expect(container.textContent).toContain('Practice Quiz • 8 min');
    // Quiz questions must not be rendered on the overview
    expect(container.textContent).not.toContain('Which command homes the robot?');
    expect(container.textContent).not.toContain('Question 1 of 1');
  });

  it('keeps locked lessons non-navigable with their server reason', async () => {
    mocks.lessonDetail.mockResolvedValueOnce({
      ...lesson,
      status: 'locked',
      lockReason: {
        code: 'PREREQUISITE_NOT_COMPLETED',
        prerequisiteLessonId: 'l1',
        prerequisiteLessonTitle: 'Meet Your Robot',
        message: 'Complete Meet Your Robot first.',
      },
    });
    await render();
    expect(container.textContent).toContain('Complete Meet Your Robot first.');
    expect(container.querySelectorAll('a').length).toBeGreaterThan(0);
  });

  it('explains a lesson locked by the progression rule instead of a generic unavailable state', async () => {
    mocks.lessonDetail.mockRejectedValueOnce(new ApiError(409, 'Complete Meet Your Robot to unlock this module.'));
    await render();
    expect(container.textContent).toContain('This module is locked');
    expect(container.textContent).toContain('Complete Meet Your Robot to unlock this module.');
    expect(container.textContent).toContain('Back to Course Path');
  });

  it('keeps the generic message for other failures', async () => {
    mocks.lessonDetail.mockRejectedValueOnce(new ApiError(500, 'Server error'));
    await render();
    expect(container.textContent).toContain('Module unavailable');
    expect(container.textContent).not.toContain('This module is locked');
  });
  it('offers the Python Lab link with the lesson reference only when the course level is ADVANCED (not by title), and not when locked', async () => {
    mocks.lessonDetail.mockResolvedValue({ ...lesson, course_title: 'Renamed course', title: 'Plan a pick' });
    mocks.coursePath.mockResolvedValue({ course: { level: 'ADVANCED' }, lessons: [] });
    await render();
    const link = Array.from(container.querySelectorAll('a')).find((a) => a.textContent?.includes('Practice in Coding Studio'));
    expect(link?.getAttribute('href')).toBe('/python-lab?lessonRef=' + encodeURIComponent('Renamed course / Plan a pick'));
  });
  it('does not show the Python Lab link for a BEGINNER course even if its title says Advanced', async () => {
    mocks.lessonDetail.mockResolvedValue({ ...lesson, course_title: 'Advanced-sounding title' });
    await render();
    expect(container.textContent).not.toContain('Practice in Coding Studio');
  });
  const row = (over: Record<string, unknown>) => ({ classroom_assignment_id: '11111111-1111-4111-8111-111111111111', lesson_id: 'lesson-2', title: 'Python practical', classroom_name: 'Class A', constraints: { language: 'python', requiresDesktop: true }, status: 'submitted', ...over });
  it('lists the practical assignments of this module with their status, and never a Desktop button', async () => {
    mocks.myLearning.mockResolvedValue([row({}), row({ classroom_assignment_id: '22222222-2222-4222-8222-222222222222', title: 'Web practical', constraints: { language: 'python' }, status: 'evaluated' }), row({ classroom_assignment_id: 'q', title: 'A quiz', constraints: { kind: 'knowledge_check' } }), row({ classroom_assignment_id: 'o', title: 'Other module', lesson_id: 'lesson-9' })]);
    await render();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    const section = container.querySelector('section[aria-labelledby="practicals-heading"]')!;
    expect(section.textContent).toContain('Awaiting Evaluation');
    expect(section.textContent).toContain('Evaluated');
    expect(section.textContent).not.toContain('A quiz');
    expect(section.textContent).not.toContain('Other module');
    expect(section.querySelectorAll('section[aria-label="VISTA Lab Station"]')).toHaveLength(0);
    expect(section.textContent).not.toMatch(/Desktop|vista-lab/i);
    expect(section.querySelector('a[href^="vista-lab:"]')).toBeNull();
  });
  it('shows no practical section for a locked module', async () => {
    mocks.lessonDetail.mockResolvedValueOnce({ ...lesson, status: 'locked', lockReason: { code: 'PREREQUISITE_NOT_COMPLETED', message: 'Complete Meet Your Robot first.' } });
    mocks.myLearning.mockResolvedValue([row({})]);
    await render();
    expect(container.textContent).not.toContain('Python practical');
  });
});
