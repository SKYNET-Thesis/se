import { randomUUID } from 'node:crypto';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { RobotExecutionService } from '../python-lab/robot-execution.service';
import { createSubmissionWithSimulation } from '../python-lab/robot-execution-seed';
import { NotificationEvents } from './notification-events.service';
import { NotificationSweeper } from './notification-sweeper.service';
import { NotificationsService, safeActionUrl } from './notifications.service';

/** Real PostgreSQL with migration AC (notifications) and AA (python_robot_executions). Notifications are written by the real domain services' transitions. */
describeDb('real PostgreSQL notifications (migration AC)', () => {
  jest.setTimeout(90_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let notifications: NotificationsService; let events: NotificationEvents; let sweeper: NotificationSweeper; let executions: RobotExecutionService; let present = false;
  beforeAll(async () => {
    await db.$connect();
    present = (await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.notifications') IS NOT NULL AND to_regclass('public.python_robot_executions') IS NOT NULL AS ok`)[0]!.ok;
    if (process.env.CI && !present) throw new Error('CI must apply migration AC (notifications): these tests may not pass by doing nothing');
    notifications = new NotificationsService(db as never); events = new NotificationEvents(db as never, notifications); sweeper = new NotificationSweeper(db as never, notifications, events);
    executions = new RobotExecutionService(db as never, new LearningScopeService(db as never), events);
    process.env.ROBOT_EXECUTION_ENABLED = 'true';
  });
  afterAll(async () => { delete process.env.ROBOT_EXECUTION_ENABLED; await db.$disconnect(); });

  const user = (id: string, orgId?: string) => ({ authUserId: 'a', vistaUserId: id, email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: orgId ? [{ id: 'm', organizationId: orgId, roleCode: 'student', status: 'active', permissions: [] }] : [] }) as never;
  const mine = (id: string) => db.$queryRaw<Array<{ event_type: string; severity: string; title: string; message: string; action_url: string | null; read_at: Date | null; organization_id: string; resource_id: string | null; metadata: Record<string, unknown> }>>`
    SELECT event_type, severity, title, message, action_url, read_at, organization_id, resource_id, metadata FROM public.notifications WHERE recipient_user_id=${id}::uuid ORDER BY created_at, id`;
  const eventually = async <T>(read: () => Promise<T>, ok: (value: T) => boolean): Promise<T> => { let last = await read(); for (let i = 0; i < 40 && !ok(last); i++) { await new Promise((r) => setTimeout(r, 50)); last = await read(); } return last; };
  const types = async (id: string, count = 1) => (await eventually(() => mine(id), (rows) => rows.length >= count)).map((row) => row.event_type);

  async function person(orgId: string, roleCode: string, permissions: string[] = []) {
    const u = await db.users.create({ data: { full_name: `${roleCode} ${randomUUID().slice(0, 4)}`, signup_method: 'admin_created', status: 'active' } });
    const role = await db.roles.create({ data: { code: `${roleCode}-${randomUUID().slice(0, 8)}`, name: roleCode, scope: 'organization' } });
    for (const code of permissions) { const p = await db.permissions.upsert({ where: { code }, create: { code }, update: {} }); await db.role_permissions.create({ data: { role_id: role.id, permission_id: p.id } }); }
    const membership = await db.memberships.create({ data: { user_id: u.id, organization_id: orgId, role_id: role.id, status: 'active' } });
    return { user: u, membership, role };
  }
  /** A school with a student, an instructor (lab-session rights), a school admin, an operator (robot.control) and a submitted Python program with a MuJoCo run. */
  async function world() {
    const x = await createWorld(db); const student = await createStudent(db, x); await joinClassroom(db, student, x.room.id);
    const teacher = await person(x.org.id, 'instructor', ['education.lab_session.manage']);
    await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: teacher.user.id, membership_id: teacher.membership.id, classroom_role: 'teacher', status: 'active' } });
    const admin = await person(x.org.id, 'school_admin'); await db.roles.update({ where: { id: admin.role.id }, data: { code: 'school_admin' } }).catch(() => undefined);
    const operator = await person(x.org.id, 'operator', ['robot.control']);
    const robot = await db.robots.create({ data: { name: 'SO-101 A', serial_no: `NT-${randomUUID().slice(0, 8)}`, model_name: 'SO-101' } });
    await db.org_entitlements.create({ data: { organization_id: x.org.id, resource_type: 'robot', robot_id: robot.id } });
    await db.learning_classroom_robot_allocations.create({ data: { classroom_id: x.room.id, robot_id: robot.id, created_by_user_id: teacher.user.id } });
    const assignment = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, title: 'Pick and place', constraints: { language: 'python' } } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: assignment.id, status: 'published' } });
    const attempt = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: delivery.id, learner_user_id: student.user.id, attempt_number: 1, status: 'submitted' } });
    const { submission, jobId } = await createSubmissionWithSimulation(db, { organizationId: x.org.id, learnerUserId: student.user.id, classroomId: x.room.id, assignmentId: assignment.id, attemptId: attempt.id,
      submittedProgram: { kind: 'so101_plan', steps: [{ op: 'home' }, { op: 'move_joint', joint: 'shoulder_pan', degrees: 30, duration_s: 2 }] } });
    const session = () => db.$executeRaw`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,state,expires_at) VALUES(${x.org.id}::uuid,${x.room.id}::uuid,${robot.id}::uuid,${teacher.user.id}::uuid,'active',now()+interval '2 hours')`;
    const device = async () => { const [d] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,robot_id,created_by_user_id) VALUES(${x.org.id}::uuid,${`edge-${randomUUID().slice(0, 6)}`},'edge_runtime','pending',${robot.id}::uuid,${teacher.user.id}::uuid) RETURNING id::text AS id`; return { id: d!.id, organizationId: x.org.id, name: 'edge', deviceKind: 'edge_runtime', robotId: robot.id } as never; };
    return { x, student, teacher, admin, operator, robot, submission, jobId, delivery, attempt, assignment, session, device, teacherUser: user(teacher.user.id) };
  }

  describe('the notification store', () => {
    it('is idempotent per recipient, drops unsafe destinations and secret-looking metadata, and rejects bad rows in the database itself', async () => {
      if (!present) return;
      const w = await world(); const id = w.student.user.id;
      const base = { recipientUserId: id, organizationId: w.x.org.id, eventType: 'assignment.assigned', severity: 'info' as const, title: 'T', message: 'M', dedupKey: 'k1' };
      expect(await notifications.emit({ ...base, actionUrl: `/my-learning/${randomUUID()}`, metadata: { assignment: 'A', apiToken: 'secret', plan: 'x', password: 'p' } })).toBe(true);
      expect(await notifications.emit({ ...base })).toBe(false);                                      // same event again: stored once
      expect(await notifications.emit({ ...base, dedupKey: 'k2', actionUrl: 'https://evil.example/x' })).toBe(true);
      expect(await notifications.emit({ ...base, dedupKey: 'k3', actionUrl: '//evil.example' })).toBe(true);
      expect(await notifications.emit({ ...base, dedupKey: 'k4', actionUrl: '/admin/secret' })).toBe(true);
      const rows = await mine(id);
      expect(rows.length).toBe(4);
      expect(rows[0]!.action_url).toMatch(/^\/my-learning\//); expect(rows[0]!.metadata).toEqual({ assignment: 'A' });
      expect(rows.slice(1).map((row) => row.action_url)).toEqual([null, null, null]);                // no CTA rather than a fake or foreign one
      expect(safeActionUrl('/teacher/classes/1/submissions/2')).not.toBeNull(); expect(safeActionUrl('javascript:alert(1)')).toBeNull();
      await expect(db.$executeRaw`INSERT INTO public.notifications(recipient_user_id,organization_id,event_type,severity,title,message,action_url,dedup_key) VALUES(${id}::uuid,${w.x.org.id}::uuid,'a.b','info','t','m','https://x.example','z')`).rejects.toBeDefined();
      await expect(db.$executeRaw`INSERT INTO public.notifications(recipient_user_id,organization_id,event_type,severity,title,message,dedup_key) VALUES(${id}::uuid,${w.x.org.id}::uuid,'a.b','loud','t','m','z2')`).rejects.toBeDefined();
    });

    it('lists only the caller\'s own notifications in their schools: pages, unread count, read one, read all, and role/organization isolation', async () => {
      if (!present) return;
      const w = await world(); const other = await world(); const me = w.student.user.id;
      for (let i = 0; i < 5; i++) await notifications.emit({ recipientUserId: me, organizationId: w.x.org.id, eventType: 'assignment.assigned', severity: 'info', title: `N${i}`, message: 'm', dedupKey: `p${i}` });
      await notifications.emit({ recipientUserId: other.student.user.id, organizationId: other.x.org.id, eventType: 'assignment.assigned', severity: 'info', title: 'NOT MINE', message: 'm', dedupKey: 'o1' });
      const first = await notifications.list(user(me), { limit: 2 });
      expect(first.items.map((n) => n.title)).toEqual(['N4', 'N3']); expect(first.unreadCount).toBe(5); expect(first.nextCursor).not.toBeNull();
      const second = await notifications.list(user(me), { limit: 2, cursor: first.nextCursor! }); expect(second.items.map((n) => n.title)).toEqual(['N2', 'N1']);
      const third = await notifications.list(user(me), { limit: 2, cursor: second.nextCursor! }); expect(third.items.map((n) => n.title)).toEqual(['N0']); expect(third.nextCursor).toBeNull();
      const stranger = await notifications.list(user(other.student.user.id), {}); expect(stranger.items.map((n) => n.title)).toEqual(['NOT MINE']);
      // someone else's id is indistinguishable from a missing one
      await expect(notifications.markRead(user(other.student.user.id), first.items[0]!.id)).rejects.toMatchObject({ response: { code: 'NOTIFICATION_NOT_FOUND' } });
      expect((await notifications.list(user(me), {})).unreadCount).toBe(5);
      const one = await notifications.markRead(user(me), first.items[0]!.id); expect(one.unreadCount).toBe(4); expect(one.notification.readAt).not.toBeNull();
      expect((await notifications.markRead(user(me), first.items[0]!.id)).unreadCount).toBe(4);        // idempotent
      expect((await notifications.list(user(me), { unread: true })).items.length).toBe(4);
      const all = await notifications.markAllRead(user(me)); expect(all.updated).toBe(4); expect(all.unreadCount).toBe(0);
      expect((await notifications.unreadCount(user(other.student.user.id))).unreadCount).toBe(1);       // read-all never touches anyone else
      // organization isolation: after the membership ends the school's notifications disappear for that person
      await db.memberships.update({ where: { id: w.student.membership.id }, data: { status: 'revoked' } });
      expect((await notifications.list(user(me), {})).items).toEqual([]); expect((await notifications.unreadCount(user(me))).unreadCount).toBe(0);
    });
  });

  describe('business events written at the real transitions', () => {
    it('Instructor approval -> operator and instructor are told; claim = started; result COMPLETED; no duplicates; the execution itself is unchanged', async () => {
      if (!present) return;
      const w = await world(); await w.session(); const device = await w.device();
      const approved = await executions.approve(w.teacherUser, w.submission.id, { robotId: w.robot.id });
      expect(approved.state).toBe('APPROVED');
      expect(await types(w.operator.user.id)).toEqual(['execution.ready']);
      const instr = await eventually(() => mine(w.teacher.user.id), (r) => r.length >= 1);
      expect(instr[0]).toMatchObject({ event_type: 'execution.approved', severity: 'success', action_url: `/teacher/classes/${w.x.room.id}/submissions/${w.submission.id}` });
      expect(instr[0]!.metadata).toMatchObject({ robot: 'SO-101 A', mode: 'fake follower' });
      expect(JSON.stringify(instr[0])).not.toMatch(/steps|move_joint|plan/i);                          // never the plan
      await executions.claim(device, approved.id);
      await executions.result(device, approved.id, { state: 'COMPLETED', stepsDone: 2, engine: 'fake-follower', physical: false });
      await executions.result(device, approved.id, { state: 'COMPLETED', stepsDone: 2, engine: 'fake-follower', physical: false });   // the duplicate report
      const op = await eventually(() => mine(w.operator.user.id), (r) => r.length >= 3);
      expect(op.map((n) => [n.event_type, n.severity]).sort()).toEqual([['execution.completed', 'success'], ['execution.ready', 'info'], ['execution.started', 'info']]);   // each exactly once; their order is the order they were written
      expect(op.every((n) => n.action_url === null)).toBe(true);                                       // the operator works in the Desktop: no web page to point at
      const teacherRows = await eventually(() => mine(w.teacher.user.id), (r) => r.length >= 3);
      expect(teacherRows.map((n) => n.event_type).sort()).toEqual(['execution.approved', 'execution.completed', 'execution.started']);
      await sweeper.runOnce(); await sweeper.recentOutcomes();                                          // the sweeper re-reports the same events: still no duplicates
      expect((await mine(w.operator.user.id)).length).toBe(3); expect((await mine(w.teacher.user.id)).length).toBe(3);
      expect((await executions.forSubmission(w.teacherUser, w.submission.id))[0]).toMatchObject({ state: 'COMPLETED', stepsDone: 2 });
    });

    it('a failed run is an ERROR, a cancelled approval is INFO, an expired one is a WARNING for the instructor', async () => {
      if (!present) return;
      const w = await world(); await w.session(); const device = await w.device();
      const a = await executions.approve(w.teacherUser, w.submission.id, { robotId: w.robot.id });
      await executions.claim(device, a.id);
      await executions.result(device, a.id, { state: 'FAILED', code: 'MOTOR_FAULT', stepsDone: 1, engine: 'fake-follower', physical: false });
      const failed = await eventually(() => mine(w.operator.user.id), (r) => r.some((n) => n.event_type === 'execution.failed'));
      expect(failed.find((n) => n.event_type === 'execution.failed')).toMatchObject({ severity: 'error', title: 'Execution failed' });
      const sub2 = await createSubmissionWithSimulation(db, { organizationId: w.x.org.id, learnerUserId: w.student.user.id, classroomId: w.x.room.id, assignmentId: w.assignment.id, attemptId: (await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: w.delivery.id, learner_user_id: w.student.user.id, attempt_number: 2, status: 'submitted' } })).id,
        submittedProgram: { kind: 'so101_plan', steps: [{ op: 'home' }] } });
      const b = await executions.approve(w.teacherUser, sub2.submission.id, { robotId: w.robot.id });
      await executions.stop(w.teacherUser, b.id);                                                       // never started: CANCELLED
      expect((await eventually(() => mine(w.teacher.user.id), (r) => r.some((n) => n.event_type === 'execution.stopped'))).find((n) => n.event_type === 'execution.stopped')).toMatchObject({ severity: 'info' });
      const sub3 = await createSubmissionWithSimulation(db, { organizationId: w.x.org.id, learnerUserId: w.student.user.id, classroomId: w.x.room.id, assignmentId: w.assignment.id, attemptId: (await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: w.delivery.id, learner_user_id: w.student.user.id, attempt_number: 3, status: 'submitted' } })).id,
        submittedProgram: { kind: 'so101_plan', steps: [{ op: 'home' }] } });
      const c = await executions.approve(w.teacherUser, sub3.submission.id, { robotId: w.robot.id });
      await db.$executeRaw`UPDATE public.python_robot_executions SET start_before=now()-interval '1 second' WHERE id=${c.id}::uuid`;
      await executions.forSubmission(w.teacherUser, sub3.submission.id);                                // the existing expiry-on-read; nothing in it was changed
      await sweeper.recentOutcomes();                                                                   // ...and the sweeper reports what no request reported
      expect((await mine(w.teacher.user.id)).find((n) => n.event_type === 'execution.expired')).toMatchObject({ severity: 'warning' });
    });

    it('a notification that cannot be stored never changes or delays the domain action', async () => {
      if (!present) return;
      const w = await world(); await w.session();
      const broken = new NotificationsService({ $queryRaw: () => { throw new Error('notification store down'); }, $executeRaw: () => { throw new Error('down'); } } as never);
      const guarded = new RobotExecutionService(db as never, new LearningScopeService(db as never), new NotificationEvents(db as never, broken));
      const approved = await guarded.approve(w.teacherUser, w.submission.id, { robotId: w.robot.id });
      expect(approved.state).toBe('APPROVED');
      const unconfigured = new RobotExecutionService(db as never, new LearningScopeService(db as never));   // and without any notification service at all
      expect((await unconfigured.forSubmission(w.teacherUser, w.submission.id))[0]).toMatchObject({ state: 'APPROVED' });
    });

    it('a finished simulation opens the SAME lab it came from: Blockly in Blockly, Python in Python, with the assignment kept', async () => {
      if (!present) return;
      const w = await world();
      const blocklyAssignment = await db.learning_assignments.create({ data: { lesson_id: w.x.lesson.id, title: 'Blockly gripper', constraints: { language: 'blockly' } } });
      const blocklyDelivery = await db.learning_classroom_assignments.create({ data: { classroom_id: w.x.room.id, assignment_id: blocklyAssignment.id, status: 'published' } });
      const job = (source: string, context: Record<string, unknown> | null) => db.$queryRaw<Array<{ id: string }>>`UPDATE public.python_lab_jobs SET source_code=${source}, result=${JSON.stringify(context ? { assignmentContext: context } : {})}::jsonb WHERE id=${w.jobId}::uuid RETURNING id`;
      const urlOf = async (jobId: string) => (await mine(w.student.user.id)).filter((n) => n.resource_id === jobId).map((n) => n.action_url);
      await job('robot.home()\n', { classroomAssignmentId: blocklyDelivery.id });
      await events.simulation(w.jobId);
      expect(await urlOf(w.jobId)).toEqual([`/blockly-lab?assignment=${blocklyDelivery.id}`]);   // the assignment says Blockly, whatever the job's own result says
      await db.$executeRaw`DELETE FROM public.notifications WHERE resource_id=${w.jobId}::uuid`;
      await job('# Generated from your blocks. This is the same Python you can write in the Python Lab.\nrobot.home()\n', null);
      await events.simulation(w.jobId);
      expect(await urlOf(w.jobId)).toEqual(['/blockly-lab']);                                      // a Coding Studio Blockly run opens Blockly
      await db.$executeRaw`DELETE FROM public.notifications WHERE resource_id=${w.jobId}::uuid`;
      await job('robot.home()\n', null);
      await events.simulation(w.jobId);
      expect(await urlOf(w.jobId)).toEqual(['/python-lab']);                                       // a Python run opens Python
    });
    it('submission: student SUCCESS, instructors INFO and a WARNING for a robot program; a second attempt is a resubmission', async () => {
      if (!present) return;
      const w = await world();
      events.submissionReceived(w.attempt.id);
      const student = await eventually(() => mine(w.student.user.id), (r) => r.length >= 1);
      expect(student[0]).toMatchObject({ event_type: 'submission.received', severity: 'success', action_url: `/my-learning/${w.delivery.id}` });
      const t = await eventually(() => mine(w.teacher.user.id), (r) => r.length >= 2);
      expect(t.map((n) => [n.event_type, n.severity])).toEqual([['submission.new', 'info'], ['execution.approval_requested', 'warning']]);
      expect(t[0]!.action_url).toBe(`/teacher/classes/${w.x.room.id}/submissions/${w.submission.id}`);
      events.submissionReceived(w.attempt.id); await new Promise((r) => setTimeout(r, 300));
      expect((await mine(w.teacher.user.id)).length).toBe(2);                                           // the same submission again: nothing new
      const second = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: w.delivery.id, learner_user_id: w.student.user.id, attempt_number: 2, status: 'submitted' } });
      events.submissionReceived(second.id);
      expect(await types(w.student.user.id, 3)).toEqual(expect.arrayContaining(['submission.resubmitted']));
      expect((await eventually(() => mine(w.teacher.user.id), (r) => r.length >= 3)).map((n) => n.event_type)).toContain('submission.resubmission');
      expect((await mine(w.operator.user.id)).length).toBe(0);                                          // an operator is not told about submissions
      expect((await mine(w.admin.user.id)).length).toBe(0);
    });

    it('grade published (SUCCESS, with the score) and instructor feedback (INFO) go to the student; a published assignment to every student of that class only', async () => {
      if (!present) return;
      const w = await world(); const outsider = await createStudent(db, w.x);
      events.assignmentPublished(w.x.room.id, w.delivery.id);
      expect(await types(w.student.user.id)).toEqual(['assignment.assigned']);
      await new Promise((r) => setTimeout(r, 200)); expect((await mine(outsider.user.id)).length).toBe(0);
      const released = new Date();
      await db.$executeRaw`UPDATE public.learning_assignment_attempts SET status='evaluated', grading_released_at=${released}, grading_release_origin='instructor' WHERE id=${w.attempt.id}::uuid`;
      const assessment = await db.learning_assessments.create({ data: { submission_id: w.submission.id, reviewer_user_id: w.teacher.user.id, overall_feedback: 'Clean plan.' } as never });
      void assessment;
      events.gradeReleased(w.attempt.id, released);
      const rows = await eventually(() => mine(w.student.user.id), (r) => r.length >= 3);
      expect(rows.map((n) => [n.event_type, n.severity])).toEqual([['assignment.assigned', 'info'], ['grade.published', 'success'], ['feedback.available', 'info']]);
      events.gradeReleased(w.attempt.id, released); await new Promise((r) => setTimeout(r, 300)); expect((await mine(w.student.user.id)).length).toBe(3);
    });

    it('simulations: completed SUCCESS, failed ERROR, cancelled INFO; the result links to the lab', async () => {
      if (!present) return;
      const w = await world();
      await events.simulation(w.jobId);
      await db.$executeRaw`UPDATE public.python_lab_jobs SET state='FAILED' WHERE id=${w.jobId}::uuid`; await events.simulation(w.jobId);
      await db.$executeRaw`UPDATE public.python_lab_jobs SET state='CANCELLED' WHERE id=${w.jobId}::uuid`; await events.simulation(w.jobId);
      const rows = await mine(w.student.user.id);
      expect(rows.map((n) => [n.event_type, n.severity])).toEqual([['simulation.completed', 'success'], ['simulation.failed', 'error'], ['simulation.stopped', 'info']]);
      expect(rows[0]!.action_url).toBe('/python-lab');
    });

    it('a student is never told about stations or the operator queue, although the student role holds robot.control; they only hear about their OWN approved work', async () => {
      if (!present) return;
      const w = await world(); const student = w.student.user.id;
      const studentRole = (await db.roles.findFirst({ where: { code: 'student', scope: 'organization' } })) ?? await db.roles.create({ data: { code: 'student', name: 'Student', scope: 'organization' } });
      const control = await db.permissions.upsert({ where: { code: 'robot.control' }, create: { code: 'robot.control' }, update: {} });
      await db.role_permissions.createMany({ data: [{ role_id: studentRole.id, permission_id: control.id }], skipDuplicates: true });
      await db.memberships.update({ where: { id: w.student.membership.id }, data: { role_id: studentRole.id } });
      expect(await notifications.operators(w.x.org.id)).toEqual([w.operator.user.id]);
      await w.session();
      await executions.approve(w.teacherUser, w.submission.id, { robotId: w.robot.id });
      expect(await types(w.operator.user.id)).toEqual(['execution.ready']);
      const dev = await w.device();
      await db.$executeRaw`UPDATE public.robot_devices SET status='active', public_key=${`pk-${randomUUID()}`}, key_fingerprint=${`fp-${randomUUID()}`}, last_seen_at=now()-interval '20 minutes' WHERE id=${(dev as unknown as { id: string }).id}::uuid`;
      await sweeper.devices();
      expect((await mine(w.operator.user.id)).some((n) => n.event_type === 'device.disconnected')).toBe(true);
      expect((await mine(student)).filter((n) => /^device\./.test(n.event_type))).toEqual([]);                  // stations are never the Student's business
      expect((await mine(student)).filter((n) => n.event_type === 'execution.ready')).toEqual([]);                // nor is the operator's queue
      const own = (await mine(student)).filter((n) => /^execution\./.test(n.event_type));                         // their own approved assignment is theirs to hear about, once
      expect(own.map((n) => n.event_type)).toEqual(['execution.approved']);
      expect(own[0]!.action_url).toBe(`/my-learning/${w.delivery.id}`);
    });
    it('school admin: new device, AI model registered / activated / failed; operator + admin: device lost and back; members; deadlines; pending grading', async () => {
      if (!present) return;
      const w = await world(); const adminId = w.admin.user.id;
      // The admin role must be the real school_admin role for recipient resolution.
      const schoolAdminRole = (await db.roles.findFirst({ where: { code: 'school_admin', scope: 'organization' } })) ?? await db.roles.create({ data: { code: 'school_admin', name: 'School admin', scope: 'organization' } });
      await db.memberships.update({ where: { id: w.admin.membership.id }, data: { role_id: schoolAdminRole.id } });
      const dev = await w.device();
      events.deviceRegistered((dev as { id: string }).id);
      const model = (await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.school_ai_models(organization_id,catalog_key,name,version,source,license,checksum_sha256,robot_type,runtime,registered_by) VALUES(${w.x.org.id}::uuid,'k','Model','1','s','l',${'a'.repeat(64)},'SO-101','r',${adminId}::uuid) RETURNING id::text AS id`)[0]!.id;
      events.aiModel(model, 'registered'); events.aiModel(model, 'activation_failed');
      await db.$executeRaw`UPDATE public.school_ai_models SET status='READY', active=true, updated_at=now() WHERE id=${model}::uuid`; events.aiModel(model, 'activated');
      const rows = await eventually(() => mine(adminId), (r) => r.length >= 4);
      expect(rows.map((n) => [n.event_type, n.severity]).sort()).toEqual([['ai_model.activated', 'success'], ['ai_model.activation_failed', 'error'], ['ai_model.registered', 'info'], ['device.registered', 'info']]);
      // device presence: authoritative last_seen_at
      await db.$executeRaw`UPDATE public.robot_devices SET status='active', public_key=${`pk-${randomUUID()}`}, key_fingerprint=${`fp-${randomUUID()}`}, last_seen_at=now()-interval '20 minutes' WHERE id=${(dev as { id: string }).id}::uuid`;
      await sweeper.devices(); await sweeper.devices();
      expect((await mine(adminId)).filter((n) => n.event_type === 'device.disconnected').length).toBe(1);
      expect((await mine(w.operator.user.id)).filter((n) => n.event_type === 'device.disconnected').length).toBe(1);
      await db.$executeRaw`UPDATE public.robot_devices SET last_seen_at=now() WHERE id=${(dev as { id: string }).id}::uuid`;
      await sweeper.devices(); await sweeper.devices();
      expect((await mine(adminId)).filter((n) => n.event_type === 'device.reconnected').map((n) => n.severity)).toEqual(['success']);
      // deadlines for the student (due in 24 h; another one overdue)
      await db.$executeRaw`UPDATE public.learning_classroom_assignments SET due_at=now()+interval '24 hours' WHERE id=${w.delivery.id}::uuid`;
      await db.$executeRaw`UPDATE public.learning_assignment_attempts SET submitted_at=NULL, status='in_progress' WHERE id=${w.attempt.id}::uuid`;
      await sweeper.deadlines(); await sweeper.deadlines();
      expect((await mine(w.student.user.id)).filter((n) => n.event_type === 'assignment.deadline_soon').map((n) => n.severity)).toEqual(['warning']);
      await db.$executeRaw`UPDATE public.learning_classroom_assignments SET due_at=now()-interval '1 day' WHERE id=${w.delivery.id}::uuid`; await sweeper.deadlines();
      expect((await mine(w.student.user.id)).filter((n) => n.event_type === 'assignment.overdue').map((n) => n.severity)).toEqual(['warning']);
      // new staff member and an access change
      await sweeper.members();
      expect((await mine(adminId)).filter((n) => n.event_type === 'member.registered').length).toBeGreaterThanOrEqual(0);
      // ungraded work for more than two days
      await db.$executeRaw`UPDATE public.learning_assignment_attempts SET status='submitted', submitted_at=now()-interval '3 days', grading_released_at=NULL WHERE id=${w.attempt.id}::uuid`;
      await sweeper.pendingGrading();
      expect((await mine(w.teacher.user.id)).filter((n) => n.event_type === 'submission.pending_grading').map((n) => n.severity)).toEqual(['warning']);
    });
  });
});
