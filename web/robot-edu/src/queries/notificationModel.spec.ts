import { describe, expect, it } from 'vitest';
import type { ApiInstructorSubmission, ApiMyLearning } from '../lib/api';
import { studentNotifications, teacherNotifications } from './notificationModel';

const NOW = Date.parse('2026-07-10T12:00:00Z');
const learning = (status: string, id: string, extra: Partial<ApiMyLearning> = {}) => ({ classroom_assignment_id: id, title: `T-${id}`, classroom_name: 'Robotics Class A', course_title: 'Intro', status, learning_status: status, ...extra }) as unknown as ApiMyLearning;
const sub = (over: Partial<ApiInstructorSubmission>) => ({ id: 's', assignment_id: 'a', learner_user_id: 'u', status: 'submitted', submitted_at: null, review_status: 'unreviewed', ...over }) as ApiInstructorSubmission;

describe('notification events come only from real data', () => {
  it('a new assignment is an info event with an Open assignment action to its real route', () => {
    const [event] = studentNotifications([learning('assigned', '1')], NOW).events;
    expect(event).toMatchObject({ id: 'assigned:1', kind: 'info', title: 'New assignment available', historic: false, cta: { label: 'Open assignment', to: '/my-learning/1' } });
  });
  it('a due date inside 72 hours is a warning, a past one is an error, a far one stays a plain new assignment', () => {
    const feed = studentNotifications([learning('assigned', 'soon', { due_at: '2026-07-12T12:00:00Z' }), learning('in_progress', 'late', { due_at: '2026-07-09T12:00:00Z' }), learning('assigned', 'far', { due_at: '2026-08-01T12:00:00Z' })], NOW);
    expect(feed.events.map((e) => [e.id, e.kind])).toEqual([['deadline:soon', 'warning'], ['overdue:late', 'error'], ['assigned:far', 'info']]);
  });
  it('an assignment in progress without a deadline is not an event', () => {
    expect(studentNotifications([learning('in_progress', '2')], NOW).events).toEqual([]);
  });
  it('a received submission and a published grade are history; the grade shows score, result and feedback', () => {
    const feed = studentNotifications([learning('submitted', '3'), learning('evaluated', '4', { score: 8, score_max: 10, passed: true, teacher_feedback: 'Well done' })], NOW);
    expect(feed.events.map((e) => [e.kind, e.historic])).toEqual([['info', true], ['success', true]]);
    expect(feed.events[1].details).toEqual(expect.arrayContaining([{ label: 'Score', value: '8 / 10' }, { label: 'Result', value: 'Passed' }, { label: 'Instructor feedback', value: 'Well done' }]));
    expect(feed.events[1].id).toBe('grade:4:8'); // a re-grade is a new event
  });
  it('is empty, not fabricated, without data', () => {
    expect(studentNotifications(undefined, NOW).events).toEqual([]); expect(teacherNotifications([], []).events).toEqual([]);
  });
  it('an instructor gets one event per submission still awaiting assessment, newest first, pointing at that classroom', () => {
    const feed = teacherNotifications([{ id: 'c1', name: 'A' }, { id: 'c2', name: 'B' }], [[sub({ id: 'x', full_name: 'Mai', submitted_at: '2026-07-01T00:00:00Z' }), sub({ id: 'y', review_status: 'assessed' }), sub({ id: 'z', submitted_at: '2026-07-05T00:00:00Z' })], [sub({ id: 'w', grading_released_at: 'x' })]]);
    expect(feed.events.map((e) => e.id)).toEqual(['submission:z', 'submission:x']);
    expect(feed.events[1]).toMatchObject({ kind: 'info', source: 'Mai', cta: { to: '/teacher/submissions?classroomId=c1' } });
  });
});
