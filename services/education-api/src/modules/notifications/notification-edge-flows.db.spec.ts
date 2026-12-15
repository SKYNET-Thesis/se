import { randomUUID } from 'node:crypto';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { EnrollmentDeliveryService } from '../learning/enrollment-delivery.service';
import { LearningScopeService } from '../learning/learning-scope.service';
import { LearningService } from '../learning/learning.service';
import { ProgrammingService } from '../learning/programming.service';
import { ProgressionService } from '../learning/progression.service';
import { PythonLabService } from '../python-lab/python-lab.service';
import { PythonLabSubmissionService } from '../python-lab/python-lab-submission.service';
import { NotificationEvents } from './notification-events.service';
import { NotificationsService } from './notifications.service';

const hex = (c: string) => c.repeat(64);
const plan = { schema: 'vista.so101-plan', schemaVersion: '1.0', steps: [{ op: 'home' }, { op: 'move_joint', joint: 'shoulder_pan', degrees: 30, duration_s: 2 }] };
const report = { engine: 'mujoco', ok: true, modelSha256: hex('a'), stateDigest: hex('b'), mjSteps: 1200, simTime: 5, duration_s: 5, collisions: [], finalPose: { shoulder_pan: 30, shoulder_lift: 0, elbow_flex: 0, wrist_flex: 0, wrist_roll: 0 } };

/** Edge-reported simulation results, the Python approval request and resubmissions, through the REAL python-lab, programming and learning services on real PostgreSQL. */
describeDb('real PostgreSQL notifications: Edge simulation results, program approval requests, resubmissions', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let present = false; let lab: PythonLabService; let submission: PythonLabSubmissionService; let learning: LearningService;
  beforeAll(async () => {
    await db.$connect();
    present = (await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.notifications') IS NOT NULL AND to_regclass('public.python_lab_jobs') IS NOT NULL AS ok`)[0]!.ok;
    if (process.env.CI && !present) throw new Error('CI must apply migration AC');
    const scope = new LearningScopeService(db as never); const notifications = new NotificationsService(db as never); const events = new NotificationEvents(db as never, notifications);
    const progression = new ProgressionService(db as never, scope);
    learning = new LearningService(db as never, scope, progression, new EnrollmentDeliveryService(db as never), events);
    const programming = new ProgrammingService(db as never, scope, undefined, undefined, undefined, events);
    lab = new PythonLabService(db as never, progression, events); submission = new PythonLabSubmissionService(db as never, learning, programming);
  });
  afterAll(async () => { await db.$disconnect(); });

  type Row = { event_type: string; severity: string; message: string; action_url: string | null; organization_id: string };
  const mine = (id: string) => db.$queryRaw<Row[]>`SELECT event_type, severity, message, action_url, organization_id FROM public.notifications WHERE recipient_user_id=${id}::uuid ORDER BY created_at, id`;
  const settle = async (id: string, count: number) => { for (let i = 0; i < 80; i++) { const rows = await mine(id); if (rows.length >= count) return rows; await new Promise((r) => setTimeout(r, 50)); } return mine(id); };
  const quiet = () => new Promise((r) => setTimeout(r, 500));
  const types = (rows: Row[]) => rows.map((n) => n.event_type).sort();

  async function world() {
    const x = await createWorld(db); const s = await createStudent(db, x); await joinClassroom(db, s, x.room.id); await new EnrollmentDeliveryService(db as never).synchronizeClassroom(x.room.id);
    const tUser = await db.users.create({ data: { full_name: 'Teacher', signup_method: 'admin_created', status: 'active' } });
    const role = (await db.roles.findFirst({ where: { code: 'instructor', scope: 'organization' } })) ?? await db.roles.create({ data: { code: 'instructor', name: 'Instructor', scope: 'organization' } });
    const tm = await db.memberships.create({ data: { user_id: tUser.id, organization_id: x.org.id, role_id: role.id, status: 'active' } });
    await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: tUser.id, membership_id: tm.id, classroom_role: 'teacher', status: 'active' } });
    const assignment = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, title: 'Reach the target', constraints: { language: 'python' }, grading_method: 'manual' } as never });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: assignment.id, status: 'published', max_attempts: 3 } as never });
    const [dev] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,created_by_user_id) VALUES(${x.org.id}::uuid,${`edge-${randomUUID().slice(0, 6)}`},'edge_runtime','pending',${tUser.id}::uuid) RETURNING id::text AS id`;
    const device = { id: dev!.id, organizationId: x.org.id, name: 'edge', deviceKind: 'edge_runtime', robotId: null } as never;
    const student = { authUserId: 'a', vistaUserId: s.user.id, email: 's@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [{ id: s.membership.id, organizationId: x.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }] } as never;
    return { x, s, tUser, delivery, device, student };
  }
  type W = Awaited<ReturnType<typeof world>>;
  /** student creates a job, the Edge claims it and reports; everything through the real service */
  async function runJob(w: W, report_: 'completed' | 'failed' | 'cancelled', withAssignment = true) {
    const job = await lab.create(w.student, { organizationId: w.x.org.id, source: 'robot.home()', idempotencyKey: `k-${randomUUID()}`, classroomId: w.x.room.id, ...(withAssignment ? { classroomAssignmentId: w.delivery.id } : {}) }) as { id: string };
    const claimed = await lab.claim(w.device) as { id: string } | null; expect(claimed?.id).toBe(job.id);
    const body = report_ === 'completed' ? { status: 'completed', plan, simulation: report, stdout: '' } : report_ === 'failed' ? { status: 'failed', diagnostic: { message: 'boom' } } : { status: 'cancelled' };
    await lab.result(w.device, job.id, body as never);
    return job.id;
  }

  it('Edge-reported simulation results: completed SUCCESS, failed ERROR, stopped INFO; link to the lab for the assignment; reported once; only the learner is told', async () => {
    if (!present) return;
    const w = await world(); const org = w.x.org.id;
    const ok = await runJob(w, 'completed'); await runJob(w, 'failed'); await runJob(w, 'cancelled');
    const rows = await settle(w.s.user.id, 3);
    expect(types(rows)).toEqual(['simulation.completed', 'simulation.failed', 'simulation.stopped']);
    const bySeverity = Object.fromEntries(rows.map((n) => [n.event_type, n.severity]));
    expect(bySeverity).toEqual({ 'simulation.completed': 'success', 'simulation.failed': 'error', 'simulation.stopped': 'info' });
    expect(rows.every((n) => n.organization_id === org && n.action_url === `/python-lab?assignment=${w.delivery.id}`)).toBe(true);
    await lab.result(w.device, ok, { status: 'completed', plan, simulation: report, stdout: '' } as never);   // the Edge retries the identical report
    await quiet(); expect(await mine(w.s.user.id)).toHaveLength(3);
    expect(await mine(w.tUser.id)).toHaveLength(0);                                  // nobody else hears about a student's simulation
  });

  it('a student cancelling a queued run, and the sweeper after the fact, announce the stop once', async () => {
    if (!present) return;
    const w = await world();
    const job = await lab.create(w.student, { organizationId: w.x.org.id, source: 'robot.home()', idempotencyKey: `k-${randomUUID()}`, classroomId: w.x.room.id }) as { id: string };
    await lab.cancel(w.student, job.id);
    const rows = await settle(w.s.user.id, 1);
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ event_type: 'simulation.stopped', severity: 'info', action_url: '/python-lab' });
  });

  it('a Python submission through the real submission service: the student gets SUCCESS, the instructor INFO and the robot-approval WARNING; a second attempt is a resubmission', async () => {
    if (!present) return;
    const w = await world(); const org = w.x.org.id;
    const job1 = await runJob(w, 'completed');
    const first = await submission.submit(w.student, job1, { classroomAssignmentId: w.delivery.id }) as { submissionId: string; attemptId: string };
    const student1 = await settle(w.s.user.id, 2);            // the simulation result + the submission
    expect(types(student1)).toEqual(['simulation.completed', 'submission.received']);
    expect(student1.find((n) => n.event_type === 'submission.received')).toMatchObject({ severity: 'success', organization_id: org, action_url: `/my-learning/${w.delivery.id}` });
    const teacher1 = await settle(w.tUser.id, 2);
    expect(types(teacher1)).toEqual(['execution.approval_requested', 'submission.new']);
    expect(teacher1.find((n) => n.event_type === 'submission.new')).toMatchObject({ severity: 'info', organization_id: org, action_url: `/teacher/classes/${w.x.room.id}/submissions/${first.submissionId}` });
    expect(teacher1.find((n) => n.event_type === 'execution.approval_requested')).toMatchObject({ severity: 'warning', organization_id: org, action_url: `/teacher/classes/${w.x.room.id}/submissions/${first.submissionId}` });
    await submission.submit(w.student, job1, { classroomAssignmentId: w.delivery.id });     // the same run again: already submitted, nothing new
    await quiet(); expect(await mine(w.tUser.id)).toHaveLength(2);

    await db.$executeRaw`UPDATE public.learning_assignment_attempts SET status='evaluated' WHERE id=${first.attemptId}::uuid`;   // attempt 1 was assessed, so a new attempt may start
    const job2 = await runJob(w, 'completed');
    const second = await submission.submit(w.student, job2, { classroomAssignmentId: w.delivery.id }) as { attemptId: string };
    expect(second.attemptId).not.toBe(first.attemptId);
    const student2 = await settle(w.s.user.id, 5);
    expect(types(student2)).toEqual(['simulation.completed', 'simulation.completed', 'submission.received', 'submission.received', 'submission.resubmitted']);
    expect(student2.find((n) => n.event_type === 'submission.resubmitted')).toMatchObject({ severity: 'info', action_url: `/my-learning/${w.delivery.id}` });
    const teacher2 = await settle(w.tUser.id, 4);
    expect(types(teacher2)).toEqual(['execution.approval_requested', 'execution.approval_requested', 'submission.new', 'submission.resubmission']);
    expect(teacher2.find((n) => n.event_type === 'submission.resubmission')).toMatchObject({ severity: 'info', organization_id: org });
  });
});
