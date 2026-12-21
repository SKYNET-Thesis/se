// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const detail = vi.hoisted(() => vi.fn());
const lessonDetail = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ assignmentApi: { detail }, catalogApi: { lessonDetail } }));
vi.mock('../contexts/SupabaseSessionContext', () => ({ useSupabaseSession: () => ({ session: { access_token: 't' } }) }));

import { BackToModule } from '../components/learning/BackToModule';
import type { LessonDetailResponse } from './api';
import { moduleReturnPath, rememberModuleOrigin } from './moduleReturn';

const delivery = (n: number) => ({ id: `task${n}`, classroomAssignmentId: `ca${n}`, templateId: null, completed: false, submittedCount: 0, activeAttempt: null, latestAttempt: null });
const activity = (id: string, assignment: string) => ({ id, type: 'guided_practice', title: id, content_ref: { kind: 'assignment', id: assignment } });
const lesson = (activities: ReturnType<typeof activity>[]) => ({
  id: 'm1', course_id: 'c1', assignment: delivery(1), assignments: [delivery(1), delivery(2)], databaseSections: [{ title: 'Practice', activities }],
}) as unknown as LessonDetailResponse;
const twoBlockly = lesson([activity('blockly-1', 'task1'), activity('blockly-2', 'task2')]);

beforeEach(() => { sessionStorage.clear(); detail.mockReset(); lessonDetail.mockReset(); });

describe('moduleReturnPath', () => {
  it('two Blockly activities of one module each return to their own', () => {
    expect(moduleReturnPath(twoBlockly, 'ca1')).toBe('/courses/c1/lessons/m1/activities/blockly-1');
    expect(moduleReturnPath(twoBlockly, 'ca2')).toBe('/courses/c1/lessons/m1/activities/blockly-2');
  });

  it('does not guess between several activities of one assignment, unless the learner came from one of them', () => {
    const shared = lesson([activity('first', 'task1'), activity('again', 'task1')]);
    expect(moduleReturnPath(shared, 'ca1')).toBe('/courses/c1/lessons/m1');
    rememberModuleOrigin('ca1', { lessonId: 'm1', activityId: 'again' });
    expect(moduleReturnPath(shared, 'ca1')).toBe('/courses/c1/lessons/m1/activities/again');
  });

  it('ignores a remembered activity of another module or another classroom, and falls back to the module page', () => {
    rememberModuleOrigin('ca1', { lessonId: 'other', activityId: 'blockly-2' });
    expect(moduleReturnPath(twoBlockly, 'ca1')).toBe('/courses/c1/lessons/m1/activities/blockly-1');
    expect(moduleReturnPath(twoBlockly, 'ca-of-another-classroom')).toBe('/courses/c1/lessons/m1');
  });
});

let root: Root;
let host: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.body.appendChild(document.createElement('div')); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const back = async () => {
  await act(async () => { root.render(<MemoryRouter><BackToModule classroomAssignmentId="ca2" fallback={{ to: '/my-learning', label: '← My Learning' }} className="x" /></MemoryRouter>); });
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  const link = host.querySelector('a')!;
  return [link.textContent, link.getAttribute('href')];
};

describe('BackToModule', () => {
  it('a deep link (nothing remembered, as after a new tab) restores the module activity from the assignment', async () => {
    detail.mockResolvedValue({ id: 'ca2', lesson_id: 'm1' });
    lessonDetail.mockResolvedValue(twoBlockly);
    expect(await back()).toEqual(['← Back to the module', '/courses/c1/lessons/m1/activities/blockly-2']);
  });

  it('keeps the old destination when the module cannot be read', async () => {
    detail.mockRejectedValue(new Error('offline'));
    expect(await back()).toEqual(['← My Learning', '/my-learning']);
  });
});
