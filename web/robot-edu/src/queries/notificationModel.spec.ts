import { describe, expect, it } from 'vitest';
import type { ApiNotification } from '../lib/api';
import { categoryOf, detailsOf, internalPath, toItem } from './notificationModel';

const api = (extra: Partial<ApiNotification> = {}): ApiNotification => ({ id: 'n1', organizationId: 'o', eventType: 'grade.published', severity: 'success', title: 'Grade published', message: 'Pick and place: 9 / 10 points.', resourceType: 'attempt', resourceId: null, actionUrl: '/my-learning/ca1', metadata: { assignment: 'Pick and place', score: 9, maxScore: 10, apiKey: 'x' }, createdAt: '2026-12-12T10:00:00.000Z', readAt: null, ...extra });

describe('notification model', () => {
  it('groups server event names into the categories the centre filters by', () => {
    expect(['assignment.assigned', 'submission.new', 'grade.published', 'feedback.available', 'simulation.failed', 'execution.completed', 'device.disconnected', 'ai_model.activated', 'member.registered'].map(categoryOf))
      .toEqual(['assignments', 'submissions', 'submissions', 'submissions', 'simulations', 'robot', 'devices', 'admin', 'admin']);
  });
  it('only ever links to a path inside the app', () => {
    expect(internalPath('/teacher/classes/1/submissions/2')).toBe('/teacher/classes/1/submissions/2');
    for (const bad of [null, undefined, '', 'https://evil.example', '//evil.example', 'javascript:alert(1)', '/a\\b', '/a\nb', 'my-learning/1']) expect(internalPath(bad as string)).toBeNull();
  });
  it('turns a stored record into what is displayed: read state from readAt, a labelled action, and only known detail fields', () => {
    const item = toItem(api());
    expect(item).toMatchObject({ id: 'n1', kind: 'success', category: 'submissions', read: false, cta: { label: 'Open assignment', to: '/my-learning/ca1' } });
    expect(item.details).toEqual([{ label: 'Assignment', value: 'Pick and place' }, { label: 'Score', value: '9' }, { label: 'Out of', value: '10' }]);   // apiKey is never displayed
    expect(toItem(api({ readAt: '2026-12-12T11:00:00Z' })).read).toBe(true);
    expect(toItem(api({ actionUrl: 'https://evil.example' })).cta).toBeNull();
    expect(toItem(api({ actionUrl: '/teacher/classes/c/submissions/s' })).cta?.label).toBe('Open submission');
  });
  it('ignores empty or non-scalar metadata', () => { expect(detailsOf({ assignment: '', robot: { a: 1 }, student: 'Ada' })).toEqual([{ label: 'Student', value: 'Ada' }]); });

  it('Coding Studio events are submissions, and each link opens the right request page', () => {
    expect(['coding.submitted', 'coding.reviewed', 'coding.changes_requested', 'coding.rejected'].map(categoryOf)).toEqual(['submissions', 'submissions', 'submissions', 'submissions']);
    expect(categoryOf('execution.declined')).toBe('robot');
    const instructor = toItem(api({ eventType: 'coding.submitted', actionUrl: '/teacher/coding-studio/abc', metadata: { program: 'Wave', student: 'Mai' } }));
    expect(instructor.cta).toEqual({ label: 'Open request', to: '/teacher/coding-studio/abc' });
    expect(instructor.details).toEqual(expect.arrayContaining([{ label: 'Program', value: 'Wave' }, { label: 'Student', value: 'Mai' }]));
    const student = toItem(api({ eventType: 'coding.reviewed', actionUrl: '/coding-requests/abc', metadata: { program: 'Wave', score: 90, maxScore: 100 } }));
    expect(student.cta).toEqual({ label: 'Open my request', to: '/coding-requests/abc' });
    expect(toItem(api({ eventType: 'coding.reviewed', actionUrl: 'https://evil.example/x' })).cta).toBeNull();
  });
  it('shows submitted time and keeps assignment submission distinct from Coding Studio requests', () => {
    const submittedAt = '2026-12-21T09:30:00.000Z';
    const assignment = toItem(api({ eventType: 'submission.new', metadata: { student: 'Nguyễn Minh An', classroom: 'Vista Practice', assignment: 'Blockly 2', submittedAt, kind: 'assignment_submission' } }));
    const coding = toItem(api({ eventType: 'coding.submitted', actionUrl: '/teacher/coding-studio/request-1', metadata: { student: 'Nguyễn Minh An', classroom: 'Vista Practice', program: 'Blockly 2', submittedAt, kind: 'coding_studio_request' } }));
    expect(assignment.details).toContainEqual({ label: 'Submitted', value: new Date(submittedAt).toLocaleString() });
    expect(assignment.details).toContainEqual({ label: 'Type', value: 'assignment_submission' });
    expect(coding.details).toContainEqual({ label: 'Type', value: 'coding_studio_request' });
    expect(coding.cta).toEqual({ label: 'Open request', to: '/teacher/coding-studio/request-1' });
  });
});
