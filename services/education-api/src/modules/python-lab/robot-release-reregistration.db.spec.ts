import { randomUUID } from 'node:crypto';
import { createDb, createStudent, createSystemAdmin, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { DeviceProvisioningService } from '../devices/device-provisioning.service';
import { RobotResourceService } from '../education-admin/robot-resource.service';
import { RobotExecutionService } from './robot-execution.service';
import { attachSimulationJob } from './robot-execution-seed';

/**
 * Real PostgreSQL, fake follower: one physical SO-101 is moved to a new school's robot resource by suspending the old Edge device
 * and bringing up a new one, then moved back. Nothing is deleted or transferred.
 * NOT covered here, because the server does not store it: that both resources are the same physical arm.
 */
describeDb('real PostgreSQL SO-101 release, re-registration and restore', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let executions: RobotExecutionService; let devices: DeviceProvisioningService; let registry: RobotResourceService;
  let sysadmin: never;

  beforeAll(async () => {
    await db.$connect();
    const scope = new LearningScopeService(db as never);
    executions = new RobotExecutionService(db as never, scope);
    devices = new DeviceProvisioningService(db as never);
    registry = new RobotResourceService(db as never, scope);
    sysadmin = await createSystemAdmin(db) as never;
    process.env.ROBOT_EXECUTION_ENABLED = 'true';
    process.env.DEVICE_PROVISIONING_ENABLED = 'true';
  });
  afterAll(async () => { delete process.env.ROBOT_EXECUTION_ENABLED; delete process.env.DEVICE_PROVISIONING_ENABLED; await db.$disconnect(); });

  const user = (id: string) => ({ authUserId: 'a', vistaUserId: id, email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [] }) as never;
  const done = { state: 'COMPLETED', stepsDone: 1, engine: 'fake-follower', physical: false };

  /** A school with its own robot resource, classroom, instructor, student submission and enrolled Edge device. */
  async function school(serialNo: string) {
    const x = await createWorld(db);
    const student = await createStudent(db, x);
    await joinClassroom(db, student, x.room.id);
    const permission = await db.permissions.upsert({ where: { code: 'education.lab_session.manage' }, create: { code: 'education.lab_session.manage' }, update: {} });
    const role = await db.roles.create({ data: { code: `rel-i-${randomUUID().slice(0, 8)}`, name: 'Lab instructor', scope: 'organization' } });
    await db.role_permissions.create({ data: { role_id: role.id, permission_id: permission.id } });
    const teacher = await db.users.create({ data: { full_name: 'T', signup_method: 'admin_created', status: 'active' } });
    const membership = await db.memberships.create({ data: { user_id: teacher.id, organization_id: x.org.id, role_id: role.id, status: 'active' } });
    await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: teacher.id, membership_id: membership.id, classroom_role: 'teacher', status: 'active' } });
    const robot = await registry.create(sysadmin, { serialNo, name: serialNo, ownerOrganizationId: x.org.id }) as unknown as { id: string };
    await db.learning_classroom_robot_allocations.create({ data: { classroom_id: x.room.id, robot_id: robot.id, created_by_user_id: teacher.id } });
    const assignment = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, title: 'Py', constraints: { language: 'python' } } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: assignment.id, status: 'published' } });
    const attempt = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: delivery.id, learner_user_id: student.user.id, attempt_number: 1, status: 'submitted' } });
    const submission = await db.learning_submissions.create({ data: { assignment_id: assignment.id, learner_user_id: student.user.id, attempt_id: attempt.id, status: 'submitted', submitted_program: { schemaVersion: 1, kind: 'so101_plan', planVersion: '1.0', steps: [{ op: 'home' }] } } });
    await attachSimulationJob(db, { organizationId: x.org.id, learnerUserId: student.user.id, classroomId: x.room.id, submissionId: submission.id });
    const [row] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,created_by_user_id,public_key,key_fingerprint,enrolled_at) VALUES(${x.org.id}::uuid,${`station-${randomUUID().slice(0, 6)}`},'edge_runtime','active',${teacher.id}::uuid,${randomUUID()},${randomUUID()},now()) RETURNING id`;
    const admin = { authUserId: 'a', vistaUserId: teacher.id, email: 'a@test', status: 'active', systemRoleCodes: [], systemPermissions: ['org.manage'], memberships: [] } as never;
    const device = { id: row!.id, organizationId: x.org.id, name: 'edge', deviceKind: 'edge_runtime', robotId: null };
    const startSession = () => db.$executeRaw`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,state,expires_at) VALUES(${x.org.id}::uuid,${x.room.id}::uuid,${robot.id}::uuid,${teacher.id}::uuid,'active',now()+interval '1 hour')`;
    const endSessions = () => db.$executeRaw`UPDATE public.classroom_lab_sessions SET state='released', ended_at=now() WHERE classroom_id=${x.room.id}::uuid`;
    return {
      x, robot, submission, device, admin, teacher: user(teacher.id), startSession, endSessions,
      suspend: () => devices.suspend(admin, x.org.id, device.id, 'SO-101 released'),
      resume: () => devices.resume(admin, x.org.id, device.id),
      // What the device guard would answer: only an active device can open a session with the API.
      canAuthenticate: () => devices.authChallenge({ deviceId: device.id }).then(() => true, () => false),
    };
  }

  const history = (organizationId: string) => db.$queryRaw<Array<Record<string, unknown>>>`
    SELECT e.id,e.state,e.robot_id,e.device_id,e.steps_done FROM public.python_robot_executions e WHERE e.organization_id=${organizationId}::uuid AND e.state='COMPLETED' ORDER BY e.id`;

  async function run(s: Awaited<ReturnType<typeof school>>) {
    await s.startSession();
    const approved = await executions.approve(s.teacher, s.submission.id, { robotId: s.robot.id });
    await executions.claim(s.device, approved.id);
    await executions.result(s.device, approved.id, done);
    await s.endSessions();
    return approved;
  }

  it('releases the old binding, runs on the new school resource, then restores the original with history intact', async () => {
    const serial = `REL-${randomUUID().slice(0, 8)}`;
    const original = await school(serial);
    await run(original);
    const before = await history(original.x.org.id);
    const entitlementsBefore = await db.org_entitlements.findMany({ where: { robot_id: original.robot.id } });

    // Release: the old Edge device can no longer open a session.
    expect(await original.canAuthenticate()).toBe(true);
    await original.suspend();
    expect(await original.canAuthenticate()).toBe(false);

    // The logical serial stays taken: the new resource is a separate record, never a transfer.
    await expect(school(serial.toLowerCase())).rejects.toMatchObject({ response: { code: 'ROBOT_SERIAL_EXISTS' } });
    const demo = await school(`${serial}-DEMO`);
    await expect(registry.grantEntitlement(sysadmin, original.robot.id, { organizationId: demo.x.org.id })).rejects.toMatchObject({ response: { code: 'ROBOT_ALREADY_ASSIGNED' } });

    // Approval and routing in the new school.
    await demo.startSession();
    await expect(executions.approve(demo.teacher, demo.submission.id, { robotId: original.robot.id })).rejects.toBeDefined();
    const approved = await executions.approve(demo.teacher, demo.submission.id, { robotId: demo.robot.id });
    expect(await executions.pending(original.device)).toEqual([]);
    await expect(executions.claim(original.device, approved.id)).rejects.toBeDefined();
    expect((await executions.pending(demo.device)).map((e) => e.id)).toEqual([approved.id]);
    await executions.claim(demo.device, approved.id);
    await executions.result(demo.device, approved.id, done);
    await demo.endSessions();

    // Restore: release the demo binding, resume the original one.
    await demo.suspend();
    expect(await demo.canAuthenticate()).toBe(false);
    await original.resume();
    expect(await original.canAuthenticate()).toBe(true);
    expect(await history(original.x.org.id)).toEqual(before);
    expect(await db.org_entitlements.findMany({ where: { robot_id: original.robot.id } })).toEqual(entitlementsBefore);
    expect((await history(demo.x.org.id)).length).toBe(1);
    await run(original);
    expect((await history(original.x.org.id)).length).toBe(before.length + 1);
  });

  it('an approval left behind by an interrupted release cannot start after its window, and a revoked binding stays revoked', async () => {
    const original = await school(`REL-${randomUUID().slice(0, 8)}`);
    await original.startSession();
    const left = await executions.approve(original.teacher, original.submission.id, { robotId: original.robot.id });
    await original.suspend();
    await db.$executeRaw`UPDATE public.python_robot_executions SET start_before=now()-interval '1 second' WHERE id=${left.id}::uuid`;
    await original.resume();
    await expect(executions.claim(original.device, left.id)).rejects.toMatchObject({ response: { code: 'NOT_CLAIMABLE' } });
    // Revoke is the wrong release step: it cannot be undone.
    await devices.revoke(original.admin, original.x.org.id, original.device.id, 'lost');
    await expect(original.resume()).rejects.toBeDefined();
    expect(await original.canAuthenticate()).toBe(false);
  });
});
