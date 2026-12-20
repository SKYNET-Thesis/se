// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ detail: vi.fn(), students: vi.fn(), list: vi.fn(), publish: vi.fn(), submissions: vi.fn() }));
vi.mock('../../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 'tok' } }) }));
vi.mock('../../components/robot/LabSessionPanel', () => ({ LabSessionPanel: () => null }));
vi.mock('../../components/teacher/GradebookTable', () => ({ GradebookTable: () => null }));
vi.mock('../../components/teacher/LearnerProgressTable', () => ({ LearnerProgressTable: () => null }));
vi.mock('../../components/teacher/QuizResultsTable', () => ({ QuizResultsTable: () => null }));
vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return { ...actual,
    classroomApi: { ...actual.classroomApi, detail: mocks.detail, students: mocks.students },
    assignmentApi: { ...actual.assignmentApi, list: mocks.list, publish: mocks.publish },
    instructorApi: { ...actual.instructorApi, submissions: mocks.submissions } };
});
import { TeacherClassDetail } from './TeacherClassDetail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const flush = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); }); };
let container: HTMLDivElement; let root: Root;
const mount = async () => { await act(async () => { root.render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={['/teacher/classes/c1']}><Routes><Route path="/teacher/classes/:classroomId" element={<TeacherClassDetail />} /></Routes></MemoryRouter></QueryClientProvider>); }); await flush(); };
const assignment = (id: string, status: string, language?: string) => ({ id, assignment_id: id, title: `Task ${id}`, status, lesson_title: 'Module', constraints: language ? { language } : {}, due_at: null });
beforeEach(() => {
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container);
  mocks.detail.mockResolvedValue({ id: 'c1', name: 'Robotics A', allocated_robot: null }); mocks.students.mockResolvedValue([{ id: 'u1', full_name: 'Demo Student', email: null }]);
  mocks.submissions.mockResolvedValue([]); mocks.publish.mockResolvedValue({});
  mocks.list.mockResolvedValue([assignment('a1', 'draft', 'blockly'), assignment('a2', 'published', 'python')]);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.clearAllMocks(); });

describe('TeacherClassDetail', () => {
  it('shows the class, one primary action in the header, language and status badges per assignment', async () => {
    await mount();
    expect(container.querySelector('h1')!.textContent).toBe('Robotics A');
    const links = [...container.querySelectorAll('header a')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toContainEqual(['New assignment', '/teacher/assignments/new?classroomId=c1']);
    expect(links).toContainEqual(['Assign a quiz', '/teacher/quizzes?classroomId=c1']);
    const text = container.textContent!;
    expect(text).toContain('Task a1'); expect(text).toContain('Blockly'); expect(text).toContain('Python');
    expect(text).toContain('draft'); expect(text).toContain('published');
  });

  it('lists submitted results with the stage as a status, not raw status words', async () => {
    const row = (id: string, over: object) => ({ id, status: 'submitted', full_name: 'Ada', assignment_title: 'Gripper', attempt_number: 1, submitted_at: '2026-12-13T10:00:00Z', ...over });
    mocks.submissions.mockResolvedValue([row('s1', {}), row('s2', { review_status: 'assessed' }), row('s3', { review_status: 'assessed', grading_released_at: '2026-12-14T10:00:00Z' })]);
    await mount();
    const section = [...container.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === 'Submitted results');
    const rows = [...(section?.querySelectorAll('li') ?? [])].map((li) => li.textContent ?? '');
    expect(rows[0]).toContain('Awaiting assessment'); expect(rows[1]).toContain('Assessed · not released'); expect(rows[2]).toContain('Released');
    for (const raw of ['unreviewed', 'not released ·', 'released to student']) expect(section?.textContent).not.toContain(raw);
    expect(section?.querySelectorAll('li span[aria-hidden]').length).toBe(3);
  });

  it('counts active students, published assignments and submissions awaiting assessment', async () => {
    mocks.students.mockResolvedValue([{ id: 'm1', full_name: 'A', status: 'active' }, { id: 'm2', full_name: 'B', status: 'left' }]);
    mocks.submissions.mockResolvedValue([{ id: 's1', status: 'submitted', submitted_at: null }, { id: 's2', status: 'submitted', submitted_at: null, review_status: 'assessed' }]);
    await mount();
    const summary = container.querySelector('section[aria-label="Summary"]')?.textContent;
    expect(summary).toBe('Active students1Published assignments1Awaiting your review1Open quizzes0');
  });

  it('does not list students who were removed from the class', async () => {
    const students = () => [...container.querySelectorAll('section div')].find((d) => d.querySelector(':scope > h2')?.textContent === 'Students')?.textContent;
    mocks.students.mockResolvedValue([{ id: 'm1', full_name: 'Still Here', status: 'active' }, { id: 'm2', full_name: 'Was Removed', status: 'removed' }]);
    await mount();
    expect(students()).toContain('Still Here');
    expect(students()).not.toContain('Was Removed');
    await act(async () => root.unmount()); root = createRoot(container);
    mocks.students.mockResolvedValue([{ id: 'm2', full_name: 'Was Removed', status: 'removed' }]);
    await mount();
    expect(students()).toContain('No students in this classroom.');
  });

  it('offers Publish only for a draft, and never publishes by itself', async () => {
    await mount();
    const publish = [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Publish');
    expect(publish).toHaveLength(1);
    expect(mocks.publish).not.toHaveBeenCalled();
    await act(async () => { publish[0].click(); }); await flush();
    expect(mocks.publish).toHaveBeenCalledWith('c1', 'a1', 'tok');
  });

  it('shows a publish error as an alert', async () => {
    mocks.publish.mockRejectedValue(new Error('Publish refused'));
    await mount();
    await act(async () => { [...container.querySelectorAll('button')].find((b) => b.textContent === 'Publish')!.click(); }); await flush();
    expect(container.querySelector('[role="alert"]')!.textContent).toContain('Publish refused');
  });

  it('keeps the unavailable state when the classroom cannot be loaded', async () => {
    mocks.detail.mockRejectedValue(new Error('Classroom was not found.'));
    await mount();
    expect(container.textContent).toContain('Classroom unavailable');
  });
});
