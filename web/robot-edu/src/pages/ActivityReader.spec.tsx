// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityReader } from './ActivityReader';

const mocks = vi.hoisted(() => ({ legacyStudentPhysicalUi: false, query: vi.fn(), complete: vi.fn(), invalidate: vi.fn(), setQueryData: vi.fn(), progressData: { courseId: 'course-1', activities: [] as Array<{ activityId: string; status: 'completed' | 'not_started'; completedAt: string | null }> } }));

// PR-S1: the student robot controls are hidden by default; one test turns the legacy UI back on to keep covering its safety checklist.
vi.mock('../lib/studentPhysical', async (original) => ({ ...(await original<typeof import('../lib/studentPhysical')>()), get STUDENT_PHYSICAL_RUN_UI() { return mocks.legacyStudentPhysicalUi; } }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => mocks.query(),
  useQueryClient: () => ({ invalidateQueries: mocks.invalidate, setQueryData: mocks.setQueryData }),
}));
vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return { ...actual, progressionApi: { ...actual.progressionApi, completeActivity: mocks.complete } };
});
vi.mock('../contexts/SupabaseSessionContext', () => ({
  useSupabaseSession: () => ({ session: { access_token: 'token', user: { id: 'student' } }, sessionRevision: 1 }),
}));
vi.mock('../components/learning/CourseLearningShell', () => ({
  CourseLearningShell: ({ children }: { children: React.ReactNode }) => <div data-testid="learning-shell">{children}</div>,
}));
vi.mock('../components/learning/useActivityProgress', () => ({ useActivityProgress: () => ({ data: mocks.progressData }) }));

describe('ActivityReader loading isolation', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mocks.progressData = { courseId: 'course-1', activities: [] };
    mocks.query.mockReturnValue({
      isLoading: false,
      data: {
        id: 'lesson-old',
        course_id: 'course-1',
        course_title: 'Robotics Fundamentals', sectionSource: 'legacy',
        title: 'Old lesson must not flash',
        ordinal: 1,
        status: 'current',
        progressPercent: 0,
        lockReason: null,
        prerequisites: [],
        content: { version: 1, summary: 'Old summary', learningObjectives: [], conceptSections: [], robotConcept: '', taskPreview: '', estimatedMinutes: 10, safetyNotes: [], completionCriteria: '' },
        assignment: null,
        activeAttempt: null,
        priorAttempt: null,
        created_at: '',
      },
    });
  });

  afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks(); mocks.legacyStudentPhysicalUi = false; });

  it('pressing the practice button before the class has the assignment says so and stays on the page', async () => {
    mocks.query.mockReturnValue({ isLoading: false, data: {
      id: 'lesson-2', course_id: 'course-1', course_title: 'Robotics Fundamentals', sectionSource: 'legacy', title: 'Move the Robot', ordinal: 2, status: 'current',
      progressPercent: 0, lockReason: null, prerequisites: [], content: { version: 1, summary: 's', learningObjectives: [], conceptSections: [], robotConcept: '', taskPreview: '', estimatedMinutes: 10, safetyNotes: [], completionCriteria: '' },
      assignment: null, activeAttempt: null, priorAttempt: null, created_at: '',
    } });
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-guided-practice']}><Routes><Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} /></Routes></MemoryRouter>);
    });
    expect(container.textContent).not.toContain('has not assigned this practice');
    const open = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Open practice workspace'))!;
    await act(async () => { open.click(); });
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Your instructor has not assigned this practice to your class yet.');
  });

  it('shows loading instead of rendering a previous lesson payload for a new activity route', async () => {
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-new/activities/lesson-new-reading-1']}><Routes><Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} /></Routes></MemoryRouter>);
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Loading activity');
    expect(container.textContent).not.toContain('Old lesson must not flash');
  });

  describe('C1-L2 activity content ownership', () => {
    const l2Data = {
      id: 'lesson-2',
      course_id: 'course-1',
      course_title: 'Robotics Fundamentals', sectionSource: 'legacy',
      title: 'Move the Robot',
      ordinal: 2,
      status: 'current',
      progressPercent: 0,
      lockReason: null,
      prerequisites: [],
      content: {
        version: 1,
        summary: 'Learn deterministic motion sequencing by homing the robot and commanding it to reach a defined target position.',
        learningObjectives: [],
        conceptSections: [
          { title: 'Deterministic Sequencing', content: 'Robots execute instructions one step at a time in sequence.' },
          { title: 'Target Positioning', content: 'Instead of manual joint angles, VISTA specifies target positions in 3D.' },
          { title: 'Pauses & Motion Timing', content: 'Wait commands allow motion to stabilize.' },
        ],
        robotConcept: 'The robot computes the required arm pose to place the gripper at the commanded 3D coordinates.',
        taskPreview: 'Program the left arm to home, move to Target A, and wait for motion stabilization.',
        estimatedMinutes: 20,
        safetyNotes: [
          'Confirm the target coordinates are within the safe reachable envelope.',
          'Always include a home step at the start of a program to reset joint state.',
        ],
        completionCriteria: 'Complete the target-position simulation successfully using the required action sequence.',
      },
      assignment: {
        id: 'a2',
        classroomAssignmentId: 'ca2',
        title: 'Reach Target A',
        instructions: 'Program the left arm to home, move to Target A, and wait.',
        allowedBlocks: ['arm.select', 'home', 'preview.move_xyz', 'wait'],
        constraints: { kind: 'symbolic_program' },
      },
      activeAttempt: null,
      priorAttempt: null,
      created_at: '',
    };

    it('renders Learn the Concepts and Safety Protocols in the Reading activity', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l2Data });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-reading-1']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain('Understanding Robot Movement');
      expect(container.textContent).not.toMatch(/C1-L[1-5]/);
      expect(container.textContent).toContain('Mark as Completed');
      expect(container.textContent).toContain('Reading');
      expect(container.textContent).toContain('4 min');
      expect(container.textContent).toContain('Learn the Concepts');
      expect(container.textContent).toContain('Deterministic Sequencing');
      expect(container.textContent).toContain('Target Positioning');
      expect(container.textContent).toContain('Pauses & Motion Timing');
      expect(container.textContent).toContain('Safety Protocols');
      expect(container.textContent).toContain('Confirm the target coordinates are within the safe reachable envelope.');
    });

    it('shows where the learner is: course, module and activity breadcrumb, and the position in the module', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l2Data });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-reading-1']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });
      const crumbs = container.querySelector('nav[aria-label="Breadcrumb"]');
      expect(crumbs?.textContent).toContain('My learning');
      expect(crumbs?.textContent).toContain('Robotics Fundamentals');
      expect(crumbs?.textContent).toContain('Move the Robot');
      expect(crumbs?.querySelector('[aria-current="page"]')?.textContent).toContain('Understanding Robot Movement');
      expect(crumbs?.querySelector('a[href="/my-learning"]')).not.toBeNull();
      expect(crumbs?.querySelector('a[href="/courses/course-1"]')).not.toBeNull();
      expect(crumbs?.querySelector('a[href="/courses/course-1/lessons/lesson-2"]')).not.toBeNull();   // the module crumb is the way back to the module overview
      expect(container.querySelector('[data-testid="activity-position"]')?.textContent).toMatch(/^Activity 1 of \d+$/);
    });

    it('marks Reading only after a server-confirmed completion response', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l2Data });
      mocks.complete.mockResolvedValue({ activityId: 'lesson-2-reading-1', status: 'completed', completedAt: '2026-11-03T10:00:00Z' });
      await act(async () => {
        root.render(<MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-reading-1']}><Routes><Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} /></Routes></MemoryRouter>);
        await Promise.resolve();
      });
      const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent === 'Mark as Completed');
      expect(mocks.complete).not.toHaveBeenCalled();
      await act(async () => { button?.click(); await Promise.resolve(); });
      expect(mocks.complete).toHaveBeenCalledWith('lesson-2-reading-1', 'token');
      expect(mocks.setQueryData).toHaveBeenCalled();
      expect(mocks.invalidate).toHaveBeenCalled();
      // The Course Path is read again, so a module unlocked by this completion opens without a reload.
      expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: ['course-learning-shell', 'course-1'] });
    });

    it('keeps Reading unconfirmed when completion request fails', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l2Data });
      mocks.complete.mockRejectedValue(new Error('Connection lost'));
      await act(async () => {
        root.render(<MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-reading-1']}><Routes><Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} /></Routes></MemoryRouter>);
        await Promise.resolve();
      });
      const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent === 'Mark as Completed');
      await act(async () => { button?.click(); await Promise.resolve(); });
      expect(container.textContent).toContain('Connection lost');
      expect(container.textContent).not.toContain('Activity completed');
      expect(mocks.setQueryData).not.toHaveBeenCalled();
      expect(container.textContent).toContain('Mark as Completed');
    });

    const openReading = async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l2Data });
      mocks.setQueryData.mockImplementation((_key, update) => { mocks.progressData = update(mocks.progressData); });
      await act(async () => {
        root.render(<MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-reading-1']}><Routes><Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} /></Routes></MemoryRouter>);
      });
    };
    const press = async (label: string) => {
      const target = Array.from(container.querySelectorAll('button')).find((item) => item.textContent === label)!;
      await act(async () => { target.click(); });
    };
    const has = (label: string) => Array.from(container.querySelectorAll('button')).some((item) => item.textContent === label);
    const occurrences = () => container.textContent!.split('Activity completed').length - 1;
    const done = { activityId: 'lesson-2-reading-1', status: 'completed' as const, completedAt: '2026-11-03T10:00:00Z' };

    it('a completed activity has one status line, announced, and the next one does not inherit it', async () => {
      let confirm!: (row: typeof done) => void;
      mocks.complete.mockReturnValue(new Promise((resolve) => { confirm = resolve; }));
      await openReading();
      const live = container.querySelector('[role="status"]')!;
      expect(live.textContent).toBe('');
      await press('Mark as Completed');
      await act(async () => { confirm(done); });
      expect(live.textContent).toBe('✓ Activity completed');   // same node, so the change is announced
      expect(occurrences()).toBe(1);

      await press('Next item →');
      expect(occurrences()).toBe(0);
      expect(has('Mark as Completed')).toBe(true);

      await press('← Previous');
      expect(occurrences()).toBe(1);
      expect(has('Mark as Completed')).toBe(false);
    });

    it('a save still running, then failing, stays with the activity it was started on', async () => {
      let fail!: (cause: Error) => void;
      mocks.complete.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
      await openReading();
      await press('Mark as Completed');
      expect(has('Saving…')).toBe(true);
      await press('Next item →');
      expect(has('Saving…')).toBe(false);
      expect(has('Mark as Completed')).toBe(true);
      await act(async () => { fail(new Error('Connection lost')); });
      expect(container.textContent).not.toContain('Connection lost');
      await press('← Previous');
      expect(container.textContent).toContain('Connection lost');
    });

    it('renders Robot Concept in Action in the Demonstration activity', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l2Data });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-demonstration']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain('Robot Concept in Action');
      expect(container.textContent).toContain('Demonstration');
      expect(container.textContent).toContain('3 min');
      expect(container.textContent).toContain('How the Robot Interprets the Target');
      expect(container.textContent).toContain('Deterministic Motion Sequencing');
      expect(container.textContent).toContain('Simulation Preview');
      expect(container.textContent).not.toContain('Safety Protocols');
    });

    it('owns Your Practice Mission and allowed commands in Guided Practice activity', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l2Data });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-guided-practice']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain('Build Your Move the Robot Sequence');
      expect(container.textContent).toContain('Guided Practice');
      expect(container.textContent).toContain('Your Practice Mission');
      expect(container.textContent).toContain('arm.select · home · preview.move_xyz · wait');
      expect(container.textContent).toContain('Open practice workspace');
    });

    it('renders Authoritative 3D Simulation in the simulation activity', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l2Data });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-simulation']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain('Reach Target A');
      expect(container.textContent).toContain('3D Simulation');
      expect(container.textContent).toContain('Authoritative 3D Simulation');
      expect(container.textContent).toContain('Target Position');
      expect(container.textContent).toContain('X: 240, Y: 220, Z: 120');
      expect(container.textContent).toContain('Open simulation in workspace');
    });

    it('renders Simulation Feedback and completion criteria in Result activity', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l2Data });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-2/activities/lesson-2-result']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain('Simulation Feedback');
      expect(container.textContent).toContain('Result');
      expect(container.textContent).toContain('Awaiting Simulation Completion');
      expect(container.textContent).toContain('Complete the target-position simulation successfully using the required action sequence.');
      expect(container.textContent).toContain('Open practice workspace');
    });
  });

  describe('C1-L5 Physical Lab Handoff (TEST M - TEST P)', () => {
    const l5QualifiedData = {
      id: 'lesson-5',
      course_id: 'course-1',
      course_title: 'Robotics Fundamentals', sectionSource: 'legacy',
      title: 'Physical Robot Lab',
      ordinal: 5,
      status: 'in_progress',
      progressPercent: 0,
      lockReason: null,
      prerequisites: [],
      content: {
        version: 1,
        summary: 'Transfer your validated Pick & Place simulation program to the physical robot hardware.',
        learningObjectives: [],
        conceptSections: [
          { title: 'Physical Robot Operations', content: 'Safety interlocks, preflight verification, and physical execution.' },
        ],
        robotConcept: 'Review your verified symbolic program before physical execution.',
        taskPreview: 'Run preflight checks and deploy the qualified program to hardware.',
        estimatedMinutes: 30,
        safetyNotes: [
          'Verify emergency stop engagement before powering arm actuators.',
          'Physical execution requires instructor safety authorization.',
        ],
        completionCriteria: 'Complete physical preflight and verified physical experiment.',
      },
      qualification: {
        courseId: 'course-1',
        lessonId: 'lesson-4',
        qualifiedProgramVersionId: 'pv-l4-2',
        programVersionId: 'pv-l4-2',
        programId: 'prog-l4',
        versionNumber: 2,
        challengeId: 'chal-l4',
        symbolicEvaluationId: 'eval-l4-pass-v2',
        evaluationId: 'eval-l4-pass-v2',
        schematicExperimentId: 'exp-l4-2',
        experimentId: 'exp-l4-2',
        verdict: 'passed' as const,
        attemptId: 'att-l4',
        passedAt: '2026-10-31T11:30:00Z',
        qualifiedAt: '2026-10-31T11:30:00Z',
        changeSummary: 'Attempt 2 (corrected target)',
      },
      assignment: null,
      activeAttempt: null,
      priorAttempt: null,
      created_at: '',
    };

    it('TEST M: L5 displays qualified version when backend returns qualification', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l5QualifiedData });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-5/activities/lesson-5-demonstration']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain('Qualified Program');
      expect(container.textContent).toContain('Pick & Place — Version 2');
      expect(container.textContent).toContain('Simulation: PASS');
      expect(container.textContent).toContain('Ready for physical preflight');
      expect(container.textContent).toContain('pv-l4-2');
      expect(container.textContent).toContain('eval-l4-pass-v2');
      expect(container.textContent).toContain('exp-l4-2');
      expect(container.textContent).toContain('Attempt 2 (corrected target)');
    });

    it('TEST N (W5): the readiness step shows a student no robot readiness, station, hardware or preflight panel, and never fakes one', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l5QualifiedData });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-5/activities/lesson-5-readiness']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });
      const text = container.textContent ?? '';
      for (const gone of ['Local Simulation Readiness Check', 'Preflight Safety Check', 'Authoritative Server Gates', 'Classroom Robot Allocation', 'Organization Robot Entitlement', 'CHECKIK', 'Emergency Stop Status', 'Preflight Verified', 'Physical Lab (Gated)', 'Proceed to Physical Experiment', 'Refresh']) expect(text).not.toContain(gone);
      expect(container.querySelector('[data-testid="student-physical-notice"]')).not.toBeNull();
      expect(container.querySelector('[aria-label="Robot demonstration"]')).not.toBeNull();
      expect(text).not.toContain('Robot is ready');
      expect(text).not.toContain('Execution succeeded');
    });

    it('TEST N2 (W5): not even the legacy rehearsal switch brings the readiness panel back for a student', async () => {
      mocks.legacyStudentPhysicalUi = true;
      mocks.query.mockReturnValue({ isLoading: false, data: l5QualifiedData });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-5/activities/lesson-5-readiness']}>
            <Routes><Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} /></Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });
      expect(container.textContent).not.toContain('Authoritative Server Gates');
      expect(container.querySelector('[data-testid="student-physical-notice"]')).not.toBeNull();
    });

    it('TEST O: Result/Evidence renders server verdict', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l5QualifiedData });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-5/activities/lesson-5-evidence']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain('Physical Evidence Pending Execution');
      expect(container.textContent).toContain('Evidence review and reflection will be recorded and generated after an authorized physical robot experiment is executed in P0.9');
      expect(container.textContent).toContain('Preflight Program Version: Pick & Place — Version 2');
    });

    it('TEST P: refresh/reload refetches authoritative qualification', async () => {
      // First render returns qualified v2
      mocks.query.mockReturnValue({ isLoading: false, data: l5QualifiedData });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-5/activities/lesson-5-demonstration']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });
      expect(container.textContent).toContain('Pick & Place — Version 2');

      // Server updates qualification to v3 (e.g. after fresh pass)
      const l5UpdatedData = {
        ...l5QualifiedData,
        qualification: {
          ...l5QualifiedData.qualification,
          programVersionId: 'pv-l4-3',
          versionNumber: 3,
          evaluationId: 'eval-l4-pass-v3',
          changeSummary: 'Attempt 3 (optimized placement)',
        },
      };

      mocks.query.mockReturnValue({ isLoading: false, data: l5UpdatedData });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-5/activities/lesson-5-demonstration']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });
      expect(container.textContent).toContain('Pick & Place — Version 3');
      expect(container.textContent).toContain('pv-l4-3');
      expect(container.textContent).toContain('eval-l4-pass-v3');
    });

    it('TEST Q0 (S1): a student sees no robot controls on the physical lab step, only who runs the robot', async () => {
      mocks.query.mockReturnValue({ isLoading: false, data: l5QualifiedData });
      await act(async () => {
        root.render(<MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-5/activities/lesson-5-physical']}><Routes><Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} /></Routes></MemoryRouter>);
        await Promise.resolve();
      });
      expect(container.querySelector('#confirm-and-execute-btn')).toBeNull();
      expect(container.textContent).not.toContain('Confirm & Execute on Robot');
      expect(container.querySelector('[data-testid="student-physical-notice"]')?.textContent).toMatch(/instructor/i);
    });

    it('TEST Q (legacy UI, off in normal builds): Physical Experiment requires explicit confirmation of all 3 checkboxes to enable execution', async () => {
      mocks.legacyStudentPhysicalUi = true;
      mocks.query.mockReturnValue({ isLoading: false, data: l5QualifiedData });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-5/activities/lesson-5-physical']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain('Authoritative Target Program');
      expect(container.textContent).toContain('Pick & Place — Version 2');
      expect(container.textContent).toContain('pv-l4-2');
      expect(container.textContent).toContain('Explicit Safety Confirmation Checklist');

      const executeBtn = container.querySelector('#confirm-and-execute-btn') as HTMLButtonElement;
      expect(executeBtn).toBeDefined();
      expect(executeBtn.disabled).toBe(true);

      const checkboxes = container.querySelectorAll('input[type="checkbox"]');
      expect(checkboxes.length).toBe(3);

      // Check 1
      await act(async () => {
        checkboxes[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await Promise.resolve();
      });
      expect(executeBtn.disabled).toBe(true);

      // Check 2
      await act(async () => {
        checkboxes[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await Promise.resolve();
      });
      expect(executeBtn.disabled).toBe(true);

      // Check 3
      await act(async () => {
        checkboxes[2].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await Promise.resolve();
      });
      expect(executeBtn.disabled).toBe(false);
    });

    it('TEST R: Succeeded physical execution displays 100% course evidence', async () => {
      const l5CompletedData = {
        ...l5QualifiedData,
        status: 'completed' as const,
        progressPercent: 100,
      };
      mocks.query.mockReturnValue({ isLoading: false, data: l5CompletedData });
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={['/courses/course-1/lessons/lesson-5/activities/lesson-5-evidence']}>
            <Routes>
              <Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} />
            </Routes>
          </MemoryRouter>,
        );
        await Promise.resolve();
      });

      expect(container.textContent).toContain('Authoritative Physical Evidence Verified');
      expect(container.textContent).toContain('real_robot (Physical Hardware)');
      expect(container.textContent).toContain('SO-101 Manipulator (Calibrated)');
      expect(container.textContent).toContain('100% — All 5 Modules Completed');
      expect(container.textContent).toContain('pv-l4-2');
    });
  });

  it('shows only the authored text in an authored guided practice, not the built-in mission', async () => {
    mocks.query.mockReturnValue({ isLoading: false, data: {
      id: 'm2', course_id: 'course-1', course_title: 'LEARN', title: 'Authored module', ordinal: 2, sectionSource: 'database', status: 'current', progressPercent: 0, lockReason: null, prerequisites: [],
      content: { version: 1, summary: 'S', learningObjectives: [], conceptSections: [], robotConcept: '', taskPreview: '', estimatedMinutes: 10, safetyNotes: [], completionCriteria: '' },
      databaseSections: [{ id: 's', title: 'Authored section', ordinal: 1, activities: [{ id: 'g', title: 'Authored practice', type: 'guided_practice', ordinal: 1, required: true, content: { version: 1, instructions: 'Wave twice.' } }] }],
      assignment: null, activeAttempt: null, priorAttempt: null, created_at: '',
    } });
    await act(async () => {
      root.render(<MemoryRouter initialEntries={['/courses/course-1/lessons/m2/activities/g']}><Routes><Route path="courses/:courseId/lessons/:lessonId/activities/:activityId" element={<ActivityReader />} /></Routes></MemoryRouter>);
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Wave twice.');
    expect(container.textContent).toContain('Open practice workspace');
    expect(container.textContent).not.toContain('Target A');
  });
});
