import { NotificationEvents } from './notification-events.service';

describe('NotificationEvents submission details', () => {
  it('sends assignment submission context once to the current classroom instructors with the exact review link', async () => {
    const submittedAt = new Date('2026-12-21T09:30:00.000Z');
    const queryRaw = jest.fn().mockResolvedValue([{
      learner_id: 'student-1', learner: 'Nguyễn Minh An', attempt_number: 1, ca_id: 'delivery-1', classroom_id: 'class-1',
      classroom: 'Vista Practice', organization_id: 'school-1', title: 'Blockly 2 – Gắp vật và về home', submitted_at: submittedAt,
      submission_id: 'submission-1', plan_kind: null,
    }]);
    const work: Array<() => Promise<unknown>> = [];
    const emit = jest.fn().mockResolvedValue(true);
    const emitTo = jest.fn().mockResolvedValue(1);
    const notifications = { background: (fn: () => Promise<unknown>) => work.push(fn), emit, emitTo, teachersOfClassroom: jest.fn().mockResolvedValue(['teacher-1']) };
    const events = new NotificationEvents({ $queryRaw: queryRaw } as never, notifications as never);

    events.submissionReceived('attempt-1');
    await work[0]!();

    expect(notifications.teachersOfClassroom).toHaveBeenCalledWith('class-1');
    expect(emitTo).toHaveBeenCalledTimes(1);
    expect(emitTo.mock.calls[0]?.[1].message).toContain('Submitted 2026-12-21 09:30 UTC.');
    expect(emitTo.mock.calls[0]).toMatchObject([['teacher-1'], {
      organizationId: 'school-1', eventType: 'submission.new', title: 'New assignment submission',
      message: expect.stringContaining('Nguyễn Minh An · Vista Practice'), resourceType: 'attempt', resourceId: 'attempt-1',
      actionUrl: '/teacher/classes/class-1/submissions/submission-1',
      metadata: { assignment: 'Blockly 2 – Gắp vật và về home', classroom: 'Vista Practice', student: 'Nguyễn Minh An', submittedAt: submittedAt.toISOString(), kind: 'assignment_submission' },
      dedupKey: 'submission_new:attempt-1',
    }]);
  });

  it('keeps Coding Studio requests distinct and only notifies a still scoped classroom instructor', async () => {
    const submittedAt = new Date('2026-12-21T09:35:00.000Z');
    const queryRaw = jest.fn().mockResolvedValue([{
      organization_id: 'school-1', classroom_id: 'class-1', instructor_user_id: 'teacher-1', title: 'Blockly 2', language: 'blockly',
      revision_number: 1, student: 'Nguyễn Minh An', classroom: 'Vista Practice', submitted_at: submittedAt,
    }]);
    const work: Array<() => Promise<unknown>> = [];
    const emitTo = jest.fn().mockResolvedValue(1);
    const notifications = { background: (fn: () => Promise<unknown>) => work.push(fn), emitTo, teachersOfClassroom: jest.fn().mockResolvedValue(['teacher-1', 'teacher-other']) };
    const events = new NotificationEvents({ $queryRaw: queryRaw } as never, notifications as never);

    events.codingSubmitted('request-1');
    await work[0]!();

    expect(emitTo).toHaveBeenCalledWith(['teacher-1'], expect.objectContaining({
      organizationId: 'school-1', eventType: 'coding.submitted', title: 'New Coding Studio request',
      message: expect.stringContaining('Submitted 2026-12-21 09:35 UTC.'), resourceType: 'coding_studio_request', resourceId: 'request-1',
      actionUrl: '/teacher/coding-studio/request-1', metadata: { program: 'Blockly 2', student: 'Nguyễn Minh An', classroom: 'Vista Practice', language: 'blockly', submittedAt: submittedAt.toISOString(), kind: 'coding_studio_request' },
      dedupKey: 'coding:request-1:submitted',
    }));
  });
});
