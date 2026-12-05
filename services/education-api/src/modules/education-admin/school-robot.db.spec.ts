import { randomUUID } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import { createDb, createSystemAdmin, createWorld, describeDb, type Db, type World } from '../learning/db-test-support';
import { LabSessionService } from '../learning/lab-session.service';
import { LearningScopeService } from '../learning/learning-scope.service';
import { EducationAdminService } from './education-admin.service';
import { RobotResourceService } from './robot-resource.service';
import { SchoolRobotService } from './school-robot.service';

/** Real PostgreSQL: one school owns each physical robot; only that school disables or retires it, and never while it is in use. */
describeDb('real PostgreSQL WF-01 robot ownership and device lifecycle', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  const runtime = { active: false, unconfirmed: false, stops: 0 };
  const physical = {
    hasActiveControlSession: async () => runtime.active,
    edgeStopUnconfirmed: async () => runtime.unconfirmed,
    requestRobotStop: async () => { runtime.stops += 1; return { active: false, stopRequested: false, runtimeUnavailable: false }; },
  };
  let registry: RobotResourceService; let school: SchoolRobotService; let admin: EducationAdminService; let sysadmin: never;

  beforeAll(async () => {
    await db.$connect();
    sysadmin = await createSystemAdmin(db) as never;
    const scope = new LearningScopeService(db as never);
    registry = new RobotResourceService(db as never, scope);
    school = new SchoolRobotService(db as never, new LabSessionService(db as never, scope, physical as never));
    admin = new EducationAdminService(db as never, scope, {} as never, {} as never, {} as never);
  });
  afterAll(async () => { await db.$disconnect(); });
  beforeEach(() => { runtime.active = false; runtime.unconfirmed = false; runtime.stops = 0; });

  async function schoolAdmin(organizationId: string) {
    const row = await db.users.create({ data: { full_name: 'School admin', signup_method: 'admin_created', status: 'active' } });
    return { authUserId: 'a', vistaUserId: row.id, email: 'a@test', status: 'active', systemRoleCodes: [], systemPermissions: [],
      memberships: [{ id: 'm', organizationId, roleCode: 'school_admin', status: 'active', permissions: ['education.classroom.resource.allocate'] }] } as never;
  }
  const serial = () => `OWN-${randomUUID().slice(0, 8)}`;
  const register = async (ownerOrganizationId?: string, serialNo = serial()) =>
    await registry.create(sysadmin, { serialNo, name: `Rig ${serialNo}`, ownerOrganizationId }) as unknown as { id: string; serialNo: string; ownership: string };
  const stored = (id: string) => db.robots.findUniqueOrThrow({ where: { id } });
  async function session(x: World, robotId: string) {
    const user = await db.users.create({ data: { full_name: 'i', signup_method: 'admin_created', status: 'active' } });
    await db.$executeRaw`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,expires_at) VALUES(${x.org.id}::uuid,${x.room.id}::uuid,${robotId}::uuid,${user.id}::uuid,now()+interval '1 hour')`;
  }

  it('registers several SO-101 robots for one school, each with its own identity, and refuses a duplicate serial in any letter case', async () => {
    const a = await createWorld(db);
    const first = await register(a.org.id);
    const second = await register(a.org.id);
    expect(first.id).not.toBe(second.id);
    expect([first.ownership, second.ownership]).toEqual(['assigned', 'assigned']);
    await expect(register(a.org.id, first.serialNo.toLowerCase())).rejects.toMatchObject({ response: { code: 'ROBOT_SERIAL_EXISTS' } });
    const mine = await school.list(await schoolAdmin(a.org.id), a.org.id);
    expect(mine.map((r) => r.id).sort()).toEqual([first.id, second.id].sort());
    expect(mine[0]).toMatchObject({ ownership: 'assigned', manageable: true, adminState: 'available', connectivity: 'unknown', usage: 'idle' });
  });

  it('assigns a robot to one school only and leaves the first assignment untouched', async () => {
    const [a, b] = [await createWorld(db), await createWorld(db)];
    const robot = await register();
    await registry.grantEntitlement(sysadmin, robot.id, { organizationId: a.org.id });
    await expect(registry.grantEntitlement(sysadmin, robot.id, { organizationId: b.org.id })).rejects.toMatchObject({ response: { code: 'ROBOT_ALREADY_ASSIGNED' } });
    expect((await stored(robot.id)).owner_organization_id).toBe(a.org.id);
    expect(await db.org_entitlements.count({ where: { robot_id: robot.id } })).toBe(1);
  });

  it('does not end a conflicting entitlement while that school is still running the robot, and writes an audit entry once it can', async () => {
    const [a, b] = [await createWorld(db), await createWorld(db)];
    const robot = await register();
    const rows = [];
    for (const org of [a.org.id, b.org.id]) rows.push(await db.org_entitlements.create({ data: { organization_id: org, resource_type: 'robot', robot_id: robot.id } }));
    const user = await db.users.create({ data: { full_name: 'Learner', signup_method: 'admin_created', status: 'active' } });
    const membership = await db.memberships.create({ data: { user_id: user.id, organization_id: b.org.id, role_id: b.role.id, status: 'active' } });
    const mode = await db.control_modes.upsert({ where: { code: 'blockly' }, update: {}, create: { code: 'blockly' } });
    const safety = await db.safety_profiles.create({ data: { name: `revoke-${randomUUID()}`, max_speed_pct: 1, allowed_modes: ['blockly'] } });
    const control = await db.control_sessions.create({ data: { organization_id: b.org.id, membership_id: membership.id, robot_id: robot.id, mode_id: mode.id, safety_profile_id: safety.id, safety_profile_snapshot: {} } });

    await expect(registry.revokeEntitlement(sysadmin, robot.id, rows[1]!.id)).rejects.toMatchObject({ response: { code: 'ROBOT_IN_ACTIVE_USE' } });
    expect((await db.org_entitlements.findUniqueOrThrow({ where: { id: rows[1]!.id } })).valid_to).toBeNull();

    await db.control_sessions.update({ where: { id: control.id }, data: { state: 'completed', ended_at: new Date() } });
    await registry.revokeEntitlement(sysadmin, robot.id, rows[1]!.id);
    expect((await db.org_entitlements.findUniqueOrThrow({ where: { id: rows[1]!.id } })).valid_to).not.toBeNull();
    expect(await db.audit_logs.count({ where: { target_id: robot.id, action: 'robot.conflicting_entitlement_revoked', organization_id: b.org.id } })).toBe(1);
  });

  it('does not guess an owner for a conflicting legacy robot, and records it only after the other entitlement is reconciled', async () => {
    const [a, b] = [await createWorld(db), await createWorld(db)];
    const robot = await register();
    const rows = [];
    for (const org of [a.org.id, b.org.id]) rows.push(await db.org_entitlements.create({ data: { organization_id: org, resource_type: 'robot', robot_id: robot.id } }));
    await expect(registry.grantEntitlement(sysadmin, robot.id, { organizationId: a.org.id })).rejects.toMatchObject({ response: { code: 'ROBOT_OWNERSHIP_CONFLICT' } });
    expect((await stored(robot.id)).owner_organization_id).toBeNull();
    const adminA = await schoolAdmin(a.org.id);
    await expect(school.disable(adminA, a.org.id, robot.id, {})).rejects.toMatchObject({ response: { code: 'ROBOT_OWNERSHIP_CONFLICT' } });
    await registry.revokeEntitlement(sysadmin, robot.id, rows[1]!.id);
    // now a single holder: ownership can be recorded, adopting the existing entitlement
    await expect(school.disable(adminA, a.org.id, robot.id, {})).rejects.toMatchObject({ response: { code: 'ROBOT_OWNERSHIP_UNCONFIRMED' } });
    await expect(registry.grantEntitlement(sysadmin, robot.id, { organizationId: a.org.id })).resolves.toMatchObject({ id: rows[0]!.id });
    await expect(registry.revokeEntitlement(sysadmin, robot.id, rows[0]!.id)).rejects.toMatchObject({ response: { code: 'ROBOT_OWNERSHIP_REVOKE_NOT_ALLOWED' } });
    expect(await db.org_entitlements.count({ where: { robot_id: robot.id } })).toBe(2);
  });

  it('isolates schools, and gives the System Administrator no disable or retire path for an owned robot', async () => {
    const [a, b] = [await createWorld(db), await createWorld(db)];
    const robot = await register(a.org.id);
    const adminB = await schoolAdmin(b.org.id);
    expect(await school.list(adminB, b.org.id)).toEqual([]);
    await expect(school.list(adminB, a.org.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(school.disable(adminB, a.org.id, robot.id, {})).rejects.toBeInstanceOf(NotFoundException);
    await expect(school.disable(adminB, b.org.id, robot.id, {})).rejects.toBeInstanceOf(NotFoundException);
    await expect(school.retire(adminB, b.org.id, robot.id, { confirmSerialNo: robot.serialNo })).rejects.toBeInstanceOf(NotFoundException);
    await expect(school.disable(sysadmin, a.org.id, robot.id, {})).rejects.toBeInstanceOf(NotFoundException);
    for (const status of ['maintenance', 'retired'] as const) {
      await expect(registry.update(sysadmin, robot.id, { status })).rejects.toMatchObject({ response: { code: 'ROBOT_STATUS_SCHOOL_MANAGED' } });
    }
    expect((await stored(robot.id)).status).toBe('available');
  });

  it('disables an idle robot (new allocations refused, records kept) and reactivates it', async () => {
    const a = await createWorld(db);
    const robot = await register(a.org.id);
    const adminA = await schoolAdmin(a.org.id);
    await expect(school.disable(adminA, a.org.id, robot.id, { reason: 'repair' })).resolves.toMatchObject({ adminState: 'disabled' });
    await expect(admin.allocateRobot(adminA, a.room.id, { robotId: robot.id })).rejects.toBeInstanceOf(NotFoundException);
    expect(await db.org_entitlements.count({ where: { robot_id: robot.id } })).toBe(1);
    await expect(school.reactivate(adminA, a.org.id, robot.id)).resolves.toMatchObject({ adminState: 'available' });
    await expect(admin.allocateRobot(adminA, a.room.id, { robotId: robot.id })).resolves.toHaveLength(1);
    expect(await db.audit_logs.count({ where: { target_id: robot.id, action: { in: ['robot.disabled', 'robot.reactivated'] } } })).toBe(2);
  });

  it('retires permanently only with the typed serial number and keeps history', async () => {
    const a = await createWorld(db);
    const robot = await register(a.org.id);
    const adminA = await schoolAdmin(a.org.id);
    await admin.allocateRobot(adminA, a.room.id, { robotId: robot.id });
    await expect(school.retire(adminA, a.org.id, robot.id, { confirmSerialNo: 'wrong' })).rejects.toMatchObject({ response: { code: 'ROBOT_RETIRE_CONFIRMATION_REQUIRED' } });
    await expect(school.retire(adminA, a.org.id, robot.id, { confirmSerialNo: robot.serialNo })).resolves.toMatchObject({ adminState: 'retired' });
    await expect(school.reactivate(adminA, a.org.id, robot.id)).rejects.toMatchObject({ response: { code: 'ROBOT_STATUS_TRANSITION_INVALID' } });
    expect(await db.learning_classroom_robot_allocations.count({ where: { robot_id: robot.id } })).toBe(1);
    expect((await registry.detail(sysadmin, robot.id) as unknown as { status: string }).status).toBe('retired');
    expect(await admin.eligibleRobots(adminA, a.room.id)).toEqual([]);
  });

  it.each([
    ['a Lab Session', async (x: World, id: string) => session(x, id)],
    ['a running control session', async () => { runtime.active = true; }],
    ['an unconfirmed stop', async () => { runtime.unconfirmed = true; }],
  ])('refuses to disable or retire during %s without ending it or commanding the robot', async (_label, use) => {
    const a = await createWorld(db);
    const robot = await register(a.org.id);
    const adminA = await schoolAdmin(a.org.id);
    await use(a, robot.id);
    await expect(school.disable(adminA, a.org.id, robot.id, {})).rejects.toMatchObject({ response: { code: 'ROBOT_IN_ACTIVE_USE' } });
    await expect(school.retire(adminA, a.org.id, robot.id, { confirmSerialNo: robot.serialNo })).rejects.toMatchObject({ response: { code: 'ROBOT_IN_ACTIVE_USE' } });
    expect((await stored(robot.id)).status).toBe('available');
    expect(runtime.stops).toBe(0);
    const open = await db.$queryRaw<Array<{ state: string }>>`SELECT state FROM public.classroom_lab_sessions WHERE robot_id=${robot.id}::uuid`;
    expect(open.every((row) => row.state === 'active')).toBe(true);
  });

  it('grants nothing through an entitlement of a school that is not the recorded owner', async () => {
    const [a, b] = [await createWorld(db), await createWorld(db)];
    const robot = await register(a.org.id);
    await db.org_entitlements.create({ data: { organization_id: b.org.id, resource_type: 'robot', robot_id: robot.id } });   // inconsistent legacy row
    const adminB = await schoolAdmin(b.org.id);
    expect(await admin.eligibleRobots(adminB, b.room.id)).toEqual([]);
    await expect(admin.allocateRobot(adminB, b.room.id, { robotId: robot.id })).rejects.toBeInstanceOf(NotFoundException);
    expect(await admin.eligibleRobots(await schoolAdmin(a.org.id), a.room.id)).toHaveLength(1);
  });
});
