import { randomUUID } from 'node:crypto';
import { createDb, createStudent, createSystemAdmin, createWorld, describeDb, joinClassroom, type Db, type World } from '../learning/db-test-support';
import { LabSessionService } from '../learning/lab-session.service';
import { LearningScopeService } from '../learning/learning-scope.service';
import { RobotExecutionService } from '../python-lab/robot-execution.service';
import { createSubmissionWithSimulation } from '../python-lab/robot-execution-seed';
import { EducationAdminService } from './education-admin.service';
import { RobotResourceService } from './robot-resource.service';
import { SchoolRobotService } from './school-robot.service';

/**
 * Real PostgreSQL: a robot registered before the ownership rule (no recorded owner, two entitled schools, allocations in both, Lab Sessions),
 * the shape reported for SO101-DEV-001. Applying the new rules must keep every access it had and change no row on its own.
 */
describeDb('real PostgreSQL WF-01 pre-ownership robot shared by two schools', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  const physical = { hasActiveControlSession: async () => false, edgeStopUnconfirmed: async () => false, requestRobotStop: async () => ({ active: false, stopRequested: false, runtimeUnavailable: false }) };
  let labs: LabSessionService; let admin: EducationAdminService; let registry: RobotResourceService; let school: SchoolRobotService; let executions: RobotExecutionService; let sysadmin: never;

  beforeAll(async () => {
    await db.$connect();
    const scope = new LearningScopeService(db as never);
    labs = new LabSessionService(db as never, scope, physical as never);
    admin = new EducationAdminService(db as never, scope, {} as never, {} as never, {} as never);
    registry = new RobotResourceService(db as never, scope);
    school = new SchoolRobotService(db as never, labs);
    executions = new RobotExecutionService(db as never, scope);
    sysadmin = await createSystemAdmin(db) as never;
    process.env.ROBOT_EXECUTION_ENABLED = 'true';
  });
  afterAll(async () => { delete process.env.ROBOT_EXECUTION_ENABLED; await db.$disconnect(); });

  const user = (id: string, memberships: unknown[] = []) => ({ authUserId: 'a', vistaUserId: id, email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships }) as never;
  const newUser = (name: string) => db.users.create({ data: { full_name: name, signup_method: 'admin_created', status: 'active' } });

  /** One school with an instructor, a student who submitted a Python program, a school admin and an Edge device. */
  async function schoolWorld() {
    const x: World = await createWorld(db);
    const student = await createStudent(db, x);
    await joinClassroom(db, student, x.room.id);
    const permission = await db.permissions.upsert({ where: { code: 'education.lab_session.manage' }, create: { code: 'education.lab_session.manage' }, update: {} });
    const role = await db.roles.create({ data: { code: `lab-i-${randomUUID().slice(0, 8)}`, name: 'Lab instructor', scope: 'organization' } });
    await db.role_permissions.create({ data: { role_id: role.id, permission_id: permission.id } });
    const teacher = await newUser('Instructor');
    const membership = await db.memberships.create({ data: { user_id: teacher.id, organization_id: x.org.id, role_id: role.id, status: 'active' } });
    await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: teacher.id, membership_id: membership.id, classroom_role: 'teacher', status: 'active' } });
    const adminRow = await newUser('School admin');
    const assignment = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, title: 'Py', constraints: { language: 'python' } } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: assignment.id, status: 'published' } });
    const attempt = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: delivery.id, learner_user_id: student.user.id, attempt_number: 1, status: 'submitted' } });
    const { submission } = await createSubmissionWithSimulation(db, { organizationId: x.org.id, learnerUserId: student.user.id, classroomId: x.room.id, assignmentId: assignment.id, attemptId: attempt.id, submittedProgram: { schemaVersion: 1, kind: 'so101_plan', steps: [{ op: 'home' }] } });
    const [device] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,created_by_user_id) VALUES(${x.org.id}::uuid,${`edge-${randomUUID().slice(0, 8)}`},'edge_runtime','pending',${adminRow.id}::uuid) RETURNING id`;
    return {
      x, submission, teacher: user(teacher.id),
      schoolAdmin: user(adminRow.id, [{ id: 'm', organizationId: x.org.id, roleCode: 'school_admin', status: 'active', permissions: ['education.classroom.resource.allocate'] }]),
      device: { id: device!.id, organizationId: x.org.id, name: 'edge', deviceKind: 'edge_runtime', robotId: null },
    };
  }

  async function legacyRobot(ownerId: string | null, schools: Array<Awaited<ReturnType<typeof schoolWorld>>>) {
    const robot = await db.robots.create({ data: { name: 'Dev Rig', serial_no: `DEV-${randomUUID().slice(0, 8)}`, model_name: 'SO-101', owner_organization_id: ownerId } });
    for (const s of schools) {
      await db.org_entitlements.create({ data: { organization_id: s.x.org.id, resource_type: 'robot', robot_id: robot.id } });
      await admin.allocateRobot(s.schoolAdmin, s.x.room.id, { robotId: robot.id });
    }
    return robot;
  }

  const snapshot = async (robotId: string) => ({
    robot: await db.robots.findUniqueOrThrow({ where: { id: robotId } }),
    entitlements: await db.org_entitlements.findMany({ where: { robot_id: robotId }, orderBy: { id: 'asc' } }),
    allocations: await db.learning_classroom_robot_allocations.findMany({ where: { robot_id: robotId }, orderBy: { id: 'asc' } }),
  });

  it('keeps both schools\' entitlement, allocation, Lab Session, Instructor approval and Edge claim, and rewrites nothing', async () => {
    const [a, b] = [await schoolWorld(), await schoolWorld()];
    const robot = await legacyRobot(null, [a, b]);
    const before = await snapshot(robot.id);

    // every new read and every refused management action leaves the data as it was
    for (const s of [a, b]) {
      expect(await school.list(s.schoolAdmin, s.x.org.id)).toEqual([expect.objectContaining({ id: robot.id, ownership: 'conflict', manageable: false, adminState: 'available' })]);
      await expect(school.disable(s.schoolAdmin, s.x.org.id, robot.id, {})).rejects.toMatchObject({ response: { code: 'ROBOT_OWNERSHIP_CONFLICT' } });
      await expect(registry.grantEntitlement(sysadmin, robot.id, { organizationId: s.x.org.id })).rejects.toMatchObject({ response: { code: 'ROBOT_OWNERSHIP_CONFLICT' } });
    }
    await registry.list(sysadmin);
    expect(await registry.detail(sysadmin, robot.id)).toMatchObject({ ownership: 'conflict' });

    // execution rights of both schools, one reservation at a time as before
    for (const s of [a, b]) {
      expect(await admin.eligibleRobots(s.schoolAdmin, s.x.room.id)).toEqual([expect.objectContaining({ id: robot.id, allocated: true })]);
      const lab = await labs.start(s.teacher, s.x.room.id, { robotId: robot.id }) as { id: string };
      const approved = await executions.approve(s.teacher, s.submission.id, { robotId: robot.id });
      const station = { ...s.device, robotId: robot.id };   // SEC-1: each school's Edge device is bound to the (legacy shared) robot it serves
      await db.$executeRaw`UPDATE public.robot_devices SET robot_id=${robot.id}::uuid WHERE id=${s.device.id}::uuid`;
      await expect(executions.claim(station, approved.id)).resolves.toMatchObject({ state: 'CLAIMED' });
      expect(await executions.heartbeat(station, approved.id)).toEqual({ stop: false });
      await executions.result(station, approved.id, { state: 'COMPLETED', stepsDone: 1, engine: 'fake-follower', physical: false });
      await db.$executeRaw`UPDATE public.classroom_lab_sessions SET state='released', ended_at=now() WHERE id=${lab.id}::uuid`;
    }
    expect(await snapshot(robot.id)).toEqual(before);
  });

  it('keeps an open Lab Session of a pre-ownership robot running while its owner is still unrecorded', async () => {
    const a = await schoolWorld();
    const robot = await legacyRobot(null, [a]);
    await labs.start(a.teacher, a.x.room.id, { robotId: robot.id });
    const before = await snapshot(robot.id);
    expect(await school.list(a.schoolAdmin, a.x.org.id)).toEqual([expect.objectContaining({ ownership: 'unconfirmed', usage: 'in_lab_session' })]);
    await expect(executions.approve(a.teacher, a.submission.id, { robotId: robot.id })).resolves.toMatchObject({ state: 'APPROVED' });
    expect(await snapshot(robot.id)).toEqual(before);
  });

  it('release gate: if an owner is already recorded, the other entitled school loses access (rows are still not changed)', async () => {
    const [a, b] = [await schoolWorld(), await schoolWorld()];
    const robot = await legacyRobot(null, [a, b]);
    await db.robots.update({ where: { id: robot.id }, data: { owner_organization_id: a.x.org.id } });
    const before = await snapshot(robot.id);
    expect(await admin.eligibleRobots(b.schoolAdmin, b.x.room.id)).toEqual([]);
    await expect(labs.start(b.teacher, b.x.room.id, { robotId: robot.id })).rejects.toMatchObject({ response: { code: 'ROBOT_NOT_AVAILABLE_FOR_CLASSROOM' } });
    await expect(labs.start(a.teacher, a.x.room.id, { robotId: robot.id })).resolves.toMatchObject({ state: 'active' });
    expect(await snapshot(robot.id)).toEqual(before);
  });
});
