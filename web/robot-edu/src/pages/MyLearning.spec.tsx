// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiStudentQuiz } from '../lib/api';

const mocks = vi.hoisted(() => ({
  sessionState: {
    session: null as null | { access_token: string; expires_at?: number; user: { id: string } },
    loading: true,
    sessionRevision: 0,
  },
  coursePaths: vi.fn(),
  quizzes: vi.fn(),
  classrooms: vi.fn(),
}));

vi.mock('../contexts/SupabaseSessionContext', () => ({
  useSupabaseSession: () => mocks.sessionState,
}));

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    learnerApi: { ...actual.learnerApi, coursePaths: mocks.coursePaths, quizzes: mocks.quizzes, classroomContext: mocks.classrooms },
    progressionApi: { ...actual.progressionApi, coursePaths: mocks.coursePaths, quizzes: mocks.quizzes },
  };
});

import { isCourseCompleted, MyLearning } from './MyLearning';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const course1Path = {
  course: {
    id: 'c1-uuid',
    title: 'Robotics Fundamentals',
    status: 'published',
    level: 'Introductory',
    recommendedGrades: '6-8',
    description: 'Foundations of robotics',
    label: 'Track 1',
    learningOutcome: 'Build robot behaviors',
    competencies: [],
  },
  progressPercent: 40,
  currentLessonId: 'lesson-3-uuid',
  lessons: [
    {
      id: 'lesson-1-uuid',
      ordinal: 1,
      title: 'Meet Your Robot',
      status: 'completed' as const,
      progressPercent: 100,
      prerequisite: [],
      lockReason: null,
      completedAt: '2026-10-31T00:00:00Z',
    },
    {
      id: 'lesson-2-uuid',
      ordinal: 2,
      title: 'Move the Robot',
      status: 'completed' as const,
      progressPercent: 100,
      prerequisite: [],
      lockReason: null,
      completedAt: '2026-10-31T01:00:00Z',
    },
    {
      id: 'lesson-3-uuid',
      ordinal: 3,
      title: 'Grab & Release',
      status: 'current' as const,
      progressPercent: 0,
      prerequisite: [],
      lockReason: null,
      completedAt: null,
    },
  ],
};

const completedCoursePath = {
  course: {
    id: 'c2-uuid',
    title: 'Advanced Robot Kinematics',
    status: 'published',
    level: 'Advanced',
    recommendedGrades: '9-12',
    description: 'Advanced robotics motion',
    label: 'Track 2',
    learningOutcome: 'Master kinematics',
    competencies: [],
  },
  progressPercent: 100,
  currentLessonId: null,
  lessons: [
    {
      id: 'c2-l1',
      ordinal: 1,
      title: 'Forward Kinematics',
      status: 'completed' as const,
      progressPercent: 100,
      prerequisite: [],
      lockReason: null,
      completedAt: '2026-11-01T10:00:00Z',
    },
    {
      id: 'c2-l2',
      ordinal: 2,
      title: 'Inverse Kinematics',
      status: 'completed' as const,
      progressPercent: 100,
      prerequisite: [],
      lockReason: null,
      completedAt: '2026-11-02T10:00:00Z',
    },
  ],
};

const mockQuizzes: ApiStudentQuiz[] = [
  {
    course_id: 'c1-uuid',
    course_title: 'Robotics Fundamentals',
    lesson_id: 'lesson-1-uuid',
    lesson_title: 'Meet Your Robot',
    lesson_ordinal: 1,
    assignment_id: 'asg-quiz-1',
    quiz_title: 'Meet Your Robot Knowledge Check',
    classroom_assignment_id: 'delivery-1',
    attempt_status: 'submitted',
    passed: true,
    status: 'passed',
    score: 100,
    pass_percent: 80,
    attempt_id: 'att-q1',
  },
  {
    course_id: 'c1-uuid',
    course_title: 'Robotics Fundamentals',
    lesson_id: 'lesson-2-uuid',
    lesson_title: 'Move the Robot',
    lesson_ordinal: 2,
    assignment_id: 'asg-quiz-2',
    quiz_title: 'Move the Robot Knowledge Check',
    classroom_assignment_id: 'delivery-1',
    attempt_status: 'submitted',
    passed: false,
    status: 'failed',
    score: 50,
    pass_percent: 80,
    attempt_id: 'att-q2',
  },
  {
    course_id: 'c1-uuid',
    course_title: 'Robotics Fundamentals',
    lesson_id: 'lesson-3-uuid',
    lesson_title: 'Grab & Release',
    lesson_ordinal: 3,
    assignment_id: 'asg-quiz-3',
    quiz_title: 'Grab & Release Knowledge Check',
    classroom_assignment_id: 'delivery-1',
    attempt_status: null,
    passed: null,
    status: 'not_started',
    score: null,
    pass_percent: 80,
    attempt_id: null,
  },
];

describe('My Learning tabbed information architecture (In Progress, Completed, Quizzes)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  const renderRoute = async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/my-learning']}>
            <Routes>
              <Route path="/my-learning" element={<MyLearning />} />
              <Route path="/courses/:courseId" element={<div data-testid="course-path-page">Course Path Page</div>} />
              <Route
                path="/courses/:courseId/lessons/:lessonId"
                element={<div data-testid="lesson-detail-page">Lesson Detail Page</div>}
              />
              <Route path="/my-learning/:classroomAssignmentId" element={<div data-testid="quiz-delivery-page">Quiz Delivery Page</div>} />
              <Route
                path="/courses/:courseId/lessons/:lessonId/activities/:activityId"
                element={<div data-testid="activity-reader-page">Activity Reader Page</div>}
              />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mocks.sessionState = { session: null, loading: true, sessionRevision: 0 };
    mocks.coursePaths.mockReset().mockResolvedValue([]);
    mocks.quizzes.mockReset().mockResolvedValue([]);
    mocks.classrooms.mockReset().mockResolvedValue([]);
  });

  it('shows each active classroom context and its school, instructor and offered course', async () => {
    mocks.sessionState = { session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } }, loading: false, sessionRevision: 1 };
    mocks.classrooms.mockResolvedValue([
      { classroomId: 'cl-1', school: 'Vista School', classroom: 'Vista Practice', instructor: 'Nguyễn Hà', course: 'Blockly 2' },
      { classroomId: 'cl-2', school: 'Vista School', classroom: 'Robotics 2A', instructor: null, course: null },
    ]);
    await renderRoute();
    expect(container.textContent).toContain('My Classroom');
    expect(container.textContent).toContain('Vista Practice');
    expect(container.textContent).toContain('Blockly 2');
    expect(container.textContent).toContain('Nguyễn Hà');
    expect(container.textContent).toContain('Robotics 2A');
    expect(container.textContent).toContain('No active course offering');
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  it('keeps the earlier pass and scores visible while a retake is in progress', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.quizzes.mockResolvedValue([{ ...mockQuizzes[0], score: 49.5, best_score: 90, passed: true, status: 'passed', attempt_status: 'in_progress', retake_in_progress: true }]);
    await renderRoute();
    await act(async () => { container.querySelector<HTMLButtonElement>('#tab-quizzes')?.click(); });

    expect(container.textContent).toContain('Passed');
    expect(container.textContent).toContain('Latest score:49.5%');
    expect(container.textContent).toContain('Best score: 90%');
    expect(container.textContent).toContain('Retake in progress. Your earlier result is kept until the retake is graded.');
    expect(container.textContent).toContain('Continue Quiz');
  });

  it('shows 59.5 exactly as 59.5%, never as the 60% pass mark, and keeps the recorded failed outcome', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.quizzes.mockResolvedValue([{ ...mockQuizzes[1], score: 59.5, best_score: 59.5, passed: false, status: 'failed', pass_percent: 60 }]);
    await renderRoute();
    await act(async () => { container.querySelector<HTMLButtonElement>('#tab-quizzes')?.click(); });

    expect(container.textContent).toContain('Latest score:59.5%');
    expect(container.textContent).toContain('(Passing: 60%)');
    expect(container.textContent).toContain('Failed');
    expect(container.textContent).toContain('Retry Quiz');
    expect(container.textContent).not.toContain('Passed');
  });

  it('shows 79.5 exactly as 79.5% with Failed and exactly 80 as 80% with Passed', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.quizzes.mockResolvedValue([
      { ...mockQuizzes[1], quiz_title: 'Short quiz', score: 79.5, best_score: 79.5, passed: false, status: 'failed', pass_percent: 80 },
      { ...mockQuizzes[0], quiz_title: 'Exact quiz', score: 80, best_score: 80, passed: true, status: 'passed', pass_percent: 80 },
    ]);
    await renderRoute();
    await act(async () => { container.querySelector<HTMLButtonElement>('#tab-quizzes')?.click(); });
    const cards = [...container.querySelectorAll('article')].map((a) => a.textContent ?? '');
    expect(cards[0]).toContain('Short quiz'); expect(cards[0]).toContain('Failed'); expect(cards[0]).toContain('Latest score:79.5%'); expect(cards[0]).not.toContain('80%Best');
    expect(cards[1]).toContain('Exact quiz'); expect(cards[1]).toContain('Passed'); expect(cards[1]).toContain('Latest score:80%');
  });

  // 1. default In Progress tab
  it('keeps results on closed quizzes and offers no start or retake', async () => {
    mocks.quizzes.mockResolvedValue([
      { ...mockQuizzes[0], assignment_id: 'z1', lesson_id: 'z1', quiz_title: 'Closed pass', score: 90, best_score: 90, passed: true, status: 'passed', delivery_status: 'closed' },
      { ...mockQuizzes[1], assignment_id: 'z2', lesson_id: 'z2', quiz_title: 'Closed fail', score: 40, best_score: 40, passed: false, status: 'failed', delivery_status: 'closed' },
      { ...mockQuizzes[1], assignment_id: 'z3', lesson_id: 'z3', quiz_title: 'Never taken', score: null, best_score: null, passed: null, status: 'closed', delivery_status: 'closed' },
    ]);
    mocks.sessionState = { session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } }, loading: false, sessionRevision: 1 };
    await renderRoute();
    await act(async () => { container.querySelector<HTMLButtonElement>('#tab-quizzes')?.click(); });
    const card = (title: string) => Array.from(container.querySelectorAll('article')).find((a) => a.textContent?.includes(title)) as HTMLElement;
    expect(card('Closed pass').textContent).toContain('Passed');
    expect(card('Closed pass').textContent).toContain('Closed');
    expect(card('Closed pass').textContent).toContain('90%');
    expect(card('Closed fail').textContent).toContain('40%');
    expect(card('Closed fail').querySelector('button')?.textContent).toBe('View Result');
    expect(card('Never taken').querySelector('button')).toBeNull();
    expect(container.textContent).not.toContain('Retry Quiz');
    expect(container.textContent).not.toContain('Start Quiz');
  });

  it('1. default In Progress tab is active and tabs are exactly In Progress, Completed, Quizzes', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.coursePaths.mockResolvedValue([course1Path]);
    mocks.quizzes.mockResolvedValue(mockQuizzes);
    await renderRoute();

    const inProgressTab = container.querySelector('#tab-in-progress');
    const completedTab = container.querySelector('#tab-completed');
    const quizzesTab = container.querySelector('#tab-quizzes');
    const assignmentsTab = container.querySelector('#tab-assignments');

    expect(inProgressTab).not.toBeNull();
    expect(completedTab).not.toBeNull();
    expect(quizzesTab).not.toBeNull();
    expect(assignmentsTab).toBeNull(); // Assignments tab must NOT be inside My Learning

    expect(inProgressTab?.getAttribute('aria-selected')).toBe('true');
    expect(inProgressTab?.getAttribute('tabindex')).toBe('0');
    expect(completedTab?.getAttribute('aria-selected')).toBe('false');
    expect(quizzesTab?.getAttribute('aria-selected')).toBe('false');

    const panel = container.querySelector('[role="tabpanel"]');
    expect(panel?.id).toBe('panel-in-progress');
  });

  // 2. active courses render
  it('2. active courses render under In Progress with title, metadata, progress %, lesson, and CTAs', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.coursePaths.mockResolvedValue([course1Path]);
    await renderRoute();

    expect(container.textContent).toContain('Robotics Fundamentals');
    expect(container.textContent).toContain('Level: Introductory');
    expect(container.textContent).toContain('Grades: 6-8');
    expect(container.textContent).toContain('40%');
    expect(container.textContent).toContain('2 of 3 modules completed');
    expect(container.textContent).toContain('Grab & Release');
    expect(container.textContent).not.toMatch(/C1-L[1-5]/);
    expect(container.textContent).toContain('Continue Learning');
    expect(container.textContent).toContain('View Course Path');
  });

  // 3. completed courses render only under Completed
  it('3. completed courses render only under Completed tab, not under In Progress', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.coursePaths.mockResolvedValue([course1Path, completedCoursePath]);
    await renderRoute();

    // In Progress tab: only course1Path visible
    expect(container.textContent).toContain('Robotics Fundamentals');
    expect(container.textContent).not.toContain('Advanced Robot Kinematics');

    // Switch to Completed tab
    const completedTab = container.querySelector<HTMLButtonElement>('#tab-completed');
    await act(async () => {
      completedTab?.click();
    });

    expect(container.textContent).toContain('Advanced Robot Kinematics');
    expect(container.textContent).toContain('Completed');
    expect(container.textContent).not.toContain('Completed Track');
    expect(container.textContent).toContain('100%');
    expect(container.textContent).toContain('2 modules completed');
    expect(container.textContent).not.toContain('Robotics Fundamentals');
  });

  // 4. assignments no longer render inside My Learning
  it('4. assignments no longer render inside My Learning', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.coursePaths.mockResolvedValue([course1Path]);
    mocks.quizzes.mockResolvedValue(mockQuizzes);
    await renderRoute();

    expect(container.textContent).not.toContain('Classroom Assignments');
    expect(container.textContent).not.toContain('Assigned to classroom');
    expect(container.textContent).not.toContain('Awaiting Evaluation');
  });

  // 5. Quizzes tab renders knowledge-check items
  it('5. Quizzes tab renders knowledge-check items with course, lesson, and quiz title', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.coursePaths.mockResolvedValue([course1Path]);
    mocks.quizzes.mockResolvedValue(mockQuizzes);
    await renderRoute();

    const quizzesTab = container.querySelector<HTMLButtonElement>('#tab-quizzes');
    await act(async () => {
      quizzesTab?.click();
    });

    expect(container.textContent).toContain('Meet Your Robot Knowledge Check');
    expect(container.textContent).toContain('Move the Robot Knowledge Check');
    expect(container.textContent).toContain('Grab & Release Knowledge Check');
    expect(container.textContent).toContain('Robotics Fundamentals · Meet Your Robot');
  });

  // 6. quiz result uses authoritative result data
  it('6. quiz result uses authoritative result data (Passed, Failed, score %, CTAs)', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.coursePaths.mockResolvedValue([course1Path]);
    mocks.quizzes.mockResolvedValue(mockQuizzes);
    await renderRoute();

    const quizzesTab = container.querySelector<HTMLButtonElement>('#tab-quizzes');
    await act(async () => {
      quizzesTab?.click();
    });

    // Authoritative Passed status and score
    expect(container.textContent).toContain('Passed');
    expect(container.textContent).toContain('100%');
    expect(container.textContent).toContain('View Result');

    // Authoritative Failed status and score
    expect(container.textContent).toContain('Failed');
    expect(container.textContent).toContain('50%');
    expect(container.textContent).toContain('Retry Quiz');

    // Not Started
    expect(container.textContent).toContain('Not Started');
    expect(container.textContent).toContain('Start Quiz');

    // Clicking the CTA opens the quiz's classroom delivery page (a Question Bank quiz is not a lesson activity)
    const viewResultBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('View Result')
    );
    await act(async () => {
      viewResultBtn?.click();
    });
    expect(container.textContent).toContain('Quiz Delivery Page');
  });

  it('renders genuine empty state when no courses and no quizzes exist', async () => {
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.coursePaths.mockResolvedValue([]);
    mocks.quizzes.mockResolvedValue([]);
    await renderRoute();

    expect(container.textContent).toContain('No assigned learning');
  });
});

describe('F02d — a course without published modules', () => {
  const empty: Parameters<typeof isCourseCompleted>[0] = { course: { ...course1Path.course, id: 'empty-uuid', title: 'Empty Course' }, progressPercent: 0, currentLessonId: null, lessons: [] };
  let container: HTMLDivElement; let root: Root;
  beforeEach(() => {
    container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
    mocks.sessionState = { session: { access_token: 'tok', user: { id: 'u1' } }, loading: false, sessionRevision: 0 };
    mocks.coursePaths.mockReset().mockResolvedValue([empty]);
    mocks.quizzes.mockReset().mockResolvedValue([]);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it('is never counted as completed', () => {
    expect(isCourseCompleted(empty)).toBe(false);
    expect(isCourseCompleted({ ...empty, progressPercent: 100 })).toBe(false);
    expect(isCourseCompleted(completedCoursePath as unknown as Parameters<typeof isCourseCompleted>[0])).toBe(true);
  });

  it('shows "No content yet" without a progress bar or a completion claim', async () => {
    await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><MyLearning /></MemoryRouter></QueryClientProvider>); });
    for (let i = 0; i < 3; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain('Empty Course');
    expect(container.textContent).toContain('No content yet');
    expect(container.textContent).not.toContain('All available modules completed');
    expect(container.textContent).not.toContain('modules completed');
    expect(container.textContent).not.toContain('Review Course');
    expect(container.querySelector('[aria-label="Empty Course progress"]')).toBeNull();
  });
});
