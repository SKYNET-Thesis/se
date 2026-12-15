// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SidebarNav } from '../components/layout/SidebarNav';
import type { ApiMyLearning } from '../lib/api';

const mocks = vi.hoisted(() => ({
  sessionState: {
    session: null as null | { access_token: string; expires_at?: number; user: { id: string } },
    loading: true,
    sessionRevision: 0,
  },
  myLearning: vi.fn(),
  role: 'student',
}));

vi.mock('../contexts/SupabaseSessionContext', () => ({
  useSupabaseSession: () => mocks.sessionState,
}));

vi.mock('../contexts/RoleContext', () => ({
  useRole: () => ({ role: mocks.role, loading: false }),
}));

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    learnerApi: { ...actual.learnerApi, myLearning: mocks.myLearning },
  };
});

import { StudentAssignments, formatScore } from './StudentAssignments';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockAssignments: ApiMyLearning[] = [
  {
    classroom_assignment_id: 'ca-assigned-1',
    title: 'Gripper Assembly Challenge',
    instructions: 'Build a gripper program to pick and place cubes.',
    lesson_id: 'lesson-1',
    lesson_title: 'C1-L1 — Meet Your Robot',
    challenge_id: 'ch-1',
    challenge_title: 'Pick Object Challenge',
    classroom_name: 'Robotics Fundamentals Class A',
    course_title: 'Robotics Fundamentals',
    attempt_id: null,
    attempt_status: null,
    status: 'assigned',
    learning_status: 'assigned',
    due_at: '2026-11-15T00:00:00Z',
    score: null,
    teacher_feedback: null,
  },
  {
    classroom_assignment_id: 'ca-in-progress-1',
    title: 'Trajectory Optimization',
    instructions: 'Optimize smooth motion trajectories.',
    lesson_id: 'lesson-2',
    lesson_title: 'C1-L2 — Move the Robot',
    challenge_id: null,
    challenge_title: null,
    classroom_name: 'Robotics Fundamentals Class A',
    course_title: 'Robotics Fundamentals',
    attempt_id: 'att-ip-1',
    attempt_status: 'in_progress',
    status: 'in_progress',
    learning_status: 'in_progress',
    due_at: '2026-11-20T00:00:00Z',
    score: null,
    teacher_feedback: null,
  },
  {
    classroom_assignment_id: 'ca-submitted-1',
    title: 'Inverse Kinematics Lab',
    instructions: 'Calculate arm joint angles for target coords.',
    lesson_id: 'lesson-3',
    lesson_title: 'C1-L3 — Kinematics',
    challenge_id: 'ch-3',
    challenge_title: 'IK Solver',
    classroom_name: 'Robotics Fundamentals Class A',
    course_title: 'Robotics Fundamentals',
    attempt_id: 'att-sub-1',
    attempt_status: 'submitted',
    status: 'submitted',
    learning_status: 'submitted',
    due_at: null,
    score: null,
    teacher_feedback: null,
  },
  {
    classroom_assignment_id: 'ca-evaluated-1',
    title: 'Robotic Pick & Place Qualification',
    instructions: 'Complete precision pick and place task.',
    lesson_id: 'lesson-4',
    lesson_title: 'C1-L4 — Pick & Place',
    challenge_id: 'ch-4',
    challenge_title: 'Qualification Challenge',
    classroom_name: 'Robotics Fundamentals Class A',
    course_title: 'Robotics Fundamentals',
    attempt_id: 'att-eval-1',
    attempt_status: 'evaluated',
    status: 'evaluated',
    learning_status: 'evaluated',
    due_at: '2026-11-08T00:00:00Z',
    score: 92,
    teacher_feedback: 'Outstanding trajectory timing and block alignment!',
  },
];

function PracticeRoute() {
  const state = useLocation().state as { kind?: string } | null;
  return <div data-testid="practice-page" data-kind={state?.kind ?? ''}>Practice Page</div>;
}

describe('Student Assignments Workspace (/assignments)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let client: QueryClient;

  const renderRoute = async (initialPath = '/assignments') => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={[initialPath]}>
            <div className="flex">
              <SidebarNav />
              <Routes>
                <Route path="/assignments" element={<StudentAssignments />} />
                <Route
                  path="/my-learning/:id"
                  element={<div data-testid="assignment-detail-page">Assignment Detail Page</div>}
                />
                <Route
                  path="/practice/:attemptId"
                  element={<PracticeRoute />}
                />
              </Routes>
            </div>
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
    mocks.sessionState = {
      session: { access_token: 'ready-token', expires_at: 10, user: { id: 'student-1' } },
      loading: false,
      sessionRevision: 1,
    };
    mocks.myLearning.mockReset().mockResolvedValue(mockAssignments);
  });

  afterEach(() => {
    act(() => root.unmount());
    client.clear();
    container.remove();
  });

  // 7. Assignments sidebar item exists
  it('7. Assignments sidebar item exists with correct route and icon', async () => {
    await renderRoute('/assignments');

    const sidebarLinks = Array.from(container.querySelectorAll('nav a'));
    const assignmentsLink = sidebarLinks.find((l) => l.getAttribute('href') === '/assignments');

    expect(assignmentsLink).toBeDefined();
    expect(assignmentsLink?.textContent).toContain('Assignments');
  });

  // 8. /assignments activates the correct sidebar item
  it('8. /assignments activates the correct sidebar item and does not activate My Learning', async () => {
    await renderRoute('/assignments');

    const assignmentsLink = Array.from(container.querySelectorAll('nav a')).find(
      (l) => l.getAttribute('href') === '/assignments'
    );
    const myLearningLink = Array.from(container.querySelectorAll('nav a')).find(
      (l) => l.getAttribute('href') === '/my-learning'
    );

    expect(assignmentsLink?.getAttribute('aria-current')).toBe('page');
    expect(assignmentsLink?.className).toContain('before:bg-ocean');
    expect(myLearningLink?.hasAttribute('aria-current')).toBe(false);
  });

  // 9. default tab is In Progress
  it('9. default tab is In Progress with role="tab" and aria-selected="true"', async () => {
    await renderRoute('/assignments');

    const inProgressTab = container.querySelector('#tab-in-progress');
    const completedTab = container.querySelector('#tab-completed');

    expect(inProgressTab?.getAttribute('aria-selected')).toBe('true');
    expect(inProgressTab?.getAttribute('tabindex')).toBe('0');
    expect(completedTab?.getAttribute('aria-selected')).toBe('false');
    expect(completedTab?.getAttribute('tabindex')).toBe('-1');

    const panel = container.querySelector('[role="tabpanel"]');
    expect(panel?.id).toBe('panel-in-progress');
  });

  // 10. Assigned assignment appears in In Progress
  it('10. Assigned assignment appears in In Progress', async () => {
    await renderRoute('/assignments');

    expect(container.textContent).toContain('Gripper Assembly Challenge');
    expect(container.textContent).toContain('Assigned');
  });

  // 11. in-progress assignment appears in In Progress
  it('11. in-progress assignment appears in In Progress', async () => {
    await renderRoute('/assignments');

    expect(container.textContent).toContain('Trajectory Optimization');
    expect(container.textContent).toContain('In Progress');
  });

  // 12. submitted/awaiting-evaluation assignment remains In Progress
  it('12. submitted/awaiting-evaluation assignment remains In Progress and shows Awaiting Evaluation / Submitted', async () => {
    await renderRoute('/assignments');

    expect(container.textContent).toContain('Inverse Kinematics Lab');
    expect(container.textContent).toContain('Awaiting Evaluation');
    expect(container.textContent).toContain('Submitted');
  });

  // 13. evaluated/completed assignment appears under Completed
  it('13. evaluated/completed assignment appears under Completed tab and not under In Progress', async () => {
    await renderRoute('/assignments');

    // On In Progress tab, evaluated assignment should not appear
    expect(container.textContent).not.toContain('Robotic Pick & Place Qualification');

    // Switch to Completed tab
    const completedTab = container.querySelector<HTMLButtonElement>('#tab-completed');
    await act(async () => {
      completedTab?.click();
    });

    expect(container.textContent).toContain('Robotic Pick & Place Qualification');
    expect(container.textContent).toContain('Evaluated');
    expect(container.textContent).not.toContain('Gripper Assembly Challenge');
  });

  // 14. course + lesson + classroom context renders correctly
  it('14. course + lesson + classroom context renders correctly', async () => {
    await renderRoute('/assignments');

    expect(container.textContent).toContain('Robotics Fundamentals');
    expect(container.textContent).toContain('C1-L1 — Meet Your Robot');
    expect(container.textContent).toContain('Pick Object Challenge');
    expect(container.textContent).toContain('Robotics Fundamentals Class A');
  });

  it('gives only one card the primary action: the work already started', async () => {
    await renderRoute('/assignments');
    const primary = Array.from(container.querySelectorAll('main button')).filter((b) => /(^|\s)bg-accent(\s|$)/.test(b.className));
    expect(primary.map((b) => b.textContent)).toEqual(['Continue Assignment']);
  });

  // 15. due date renders when available
  it('15. due date renders when available in formatted string', async () => {
    await renderRoute('/assignments');

    expect(container.textContent).toContain('Due Nov 15, 2026');
  });

  // 16. authoritative score renders when evaluated
  it('16. authoritative score renders when evaluated under Completed tab', async () => {
    await renderRoute('/assignments');

    const completedTab = container.querySelector<HTMLButtonElement>('#tab-completed');
    await act(async () => {
      completedTab?.click();
    });

    expect(container.textContent).toContain('Official grade:');
    expect(container.textContent).toContain('92 / 100');
  });

  it('keeps the quiz result on an assignment whose retake is open', async () => {
    mocks.myLearning.mockResolvedValue([{ ...mockAssignments[1], score: 49.5, best_score: 90, latest_score: 49.5, passed: true }]);
    await renderRoute('/assignments');

    expect(container.textContent).toContain('Best score: 90%');
    expect(container.textContent).toContain('Latest score: 49.5%');
    expect(container.textContent).toContain('Passed');
  });

  it('shows 79.5 exactly as 79.5% with Not passed and exactly 80 as 80% with Passed', async () => {
    mocks.myLearning.mockResolvedValue([
      { ...mockAssignments[1], title: 'Short quiz', score: 79.5, best_score: 79.5, latest_score: 79.5, passed: false },
      { ...mockAssignments[0], title: 'Exact quiz', score: 80, best_score: 80, latest_score: 80, passed: true },
    ]);
    await renderRoute('/assignments');
    const cards = [...container.querySelectorAll('article')].map((a) => a.textContent ?? '');
    const short = cards.find((t) => t.includes('Short quiz'))!; const exact = cards.find((t) => t.includes('Exact quiz'))!;
    expect(short).toContain('Latest score: 79.5%'); expect(short).toContain('Not passed');
    expect(exact).toContain('Latest score: 80%'); expect(exact).toContain('Passed');
  });

  it('shows the earlier official rubric grade while a newer submission awaits grading', async () => {
    mocks.myLearning.mockResolvedValue([{ ...mockAssignments[2], score: 8, score_max: 10, awaiting_grade: true }]);
    await renderRoute('/assignments');

    expect(container.textContent).toContain('Official grade: 80% (8 / 10)');
    expect(container.textContent).toContain('Latest submission: awaiting grading');
  });

  // 17. teacher feedback renders when available
  it('17. teacher feedback renders when available under Completed tab', async () => {
    await renderRoute('/assignments');

    const completedTab = container.querySelector<HTMLButtonElement>('#tab-completed');
    await act(async () => {
      completedTab?.click();
    });

    expect(container.textContent).toContain('Teacher Feedback');
    expect(container.textContent).toContain('Outstanding trajectory timing and block alignment!');
  });

  it('continues an in-progress quiz as a quiz, not as a programming workspace', async () => {
    mocks.myLearning.mockResolvedValue([{ ...mockAssignments[0], learning_status: 'in_progress', status: 'in_progress', attempt_id: 'quiz-attempt', constraints: { kind: 'knowledge_check' } }]);
    await renderRoute('/assignments');
    const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Continue Assignment'));
    await act(async () => { button?.click(); });
    expect(container.querySelector('[data-testid="practice-page"]')?.getAttribute('data-kind')).toBe('quiz');
  });

  // 18. assignment CTA matches lifecycle state
  it('18. assignment CTA matches lifecycle state (Start, Continue, View Submission, View Assignment, View Feedback)', async () => {
    await renderRoute('/assignments');

    // In Progress tab CTAs
    expect(container.textContent).toContain('Start Assignment');
    expect(container.textContent).toContain('Continue Assignment');
    expect(container.textContent).toContain('View Submission');

    // Switch to Completed tab to verify Evaluated CTAs
    const completedTab = container.querySelector<HTMLButtonElement>('#tab-completed');
    await act(async () => {
      completedTab?.click();
    });

    expect(container.textContent).toContain('View Assignment');
    expect(container.textContent).toContain('View Submission');
    expect(container.textContent).toContain('View Feedback');

    // Switch back to In Progress tab and test Continue navigation
    const inProgressTab = container.querySelector<HTMLButtonElement>('#tab-in-progress');
    await act(async () => {
      inProgressTab?.click();
    });

    const continueBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Continue Assignment')
    );
    await act(async () => {
      continueBtn?.click();
    });
    expect(container.textContent).toContain('Practice Page');
  });

  // 19. responsive layout does not overflow
  it('19. responsive layout does not overflow and uses horizontal scrolling tablist', async () => {
    await renderRoute('/assignments');

    const tablist = container.querySelector('[role="tablist"]');
    expect(tablist?.className).toContain('overflow-x-auto');

    const card = container.querySelector('article');
    expect(card?.className).toContain('rounded-lg');
  });

  // 20. keyboard-accessible tabs
  it('20. keyboard-accessible tabs allow navigation with Arrow keys, Home, and End', async () => {
    await renderRoute('/assignments');

    const inProgressTab = container.querySelector<HTMLButtonElement>('#tab-in-progress');
    const completedTab = container.querySelector<HTMLButtonElement>('#tab-completed');

    expect(inProgressTab?.getAttribute('aria-selected')).toBe('true');

    // ArrowRight moves from In Progress to Completed
    await act(async () => {
      inProgressTab?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
      );
    });
    expect(completedTab?.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('[role="tabpanel"]')?.id).toBe('panel-completed');

    // ArrowLeft moves from Completed to In Progress
    await act(async () => {
      completedTab?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
      );
    });
    expect(inProgressTab?.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('[role="tabpanel"]')?.id).toBe('panel-in-progress');

    // End key moves to Completed
    await act(async () => {
      inProgressTab?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true })
      );
    });
    expect(completedTab?.getAttribute('aria-selected')).toBe('true');

    // Home key moves to In Progress
    await act(async () => {
      completedTab?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Home', bubbles: true })
      );
    });
    expect(inProgressTab?.getAttribute('aria-selected')).toBe('true');
  });
});

describe('formatScore', () => {
  it('uses the persisted rubric maximum instead of a hardcoded 100', () => {
    expect(formatScore(9, 10)).toBe('9 / 10');
    expect(formatScore(7.5, 15)).toBe('7.5 / 15');
    expect(formatScore(8.25, 12)).toBe('8.25 / 12');
  });
  it('keeps the percentage reading when no maximum is known', () => {
    expect(formatScore(80)).toBe('80 / 100'); expect(formatScore(80, null)).toBe('80 / 100'); expect(formatScore(80, 0)).toBe('80 / 100');
  });
});
