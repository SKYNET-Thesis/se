import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { createDb, createSystemAdmin, createWorld, describeDb, type Db, type World } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { RobotResourceService } from '../education-admin/robot-resource.service';
import { DeviceProvisioningService, DEVICES_MANAGE_PERMISSION } from './device-provisioning.service';

/** Real PostgreSQL: changing the robot of a station is revoke-and-register in one transaction, and it never cancels work or touches other devices. */
describeDb('real PostgreSQL station robot change (replace-robot)', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  const saved = { flag: process.env.DEVICE_PROVISIONING_ENABLED, secret: process.env.DEVICE_TOKEN_SECRET };
  let devices: DeviceProvisioningService; let registry: RobotResourceService; let sysadmin: never;

  beforeAll(async () => {
    process.env.DEVICE_PROVISIONING_ENABLED = 'true';
    process.env.DEVICE_TOKEN_SECRET = 'replace-robot-db-test-secret-0123456789';
    await db.$connect();
    sysadmin = await createSystemAdmin(db) as never;
    registry = new RobotResourceService(db as never, new LearningScopeService(db as never));
    devices = new DeviceProvisioningService(db as never);
  });
  afterAll(async () => {
    if (saved.flag === undefined) delete process.env.DEVICE_PROVISIONING_ENABLED; else process.env.DEVICE_PROVISIONING_ENABLED = saved.flag;
    if (saved.secret === undefined) delete process.env.DEVICE_TOKEN_SECRET; else process.env.DEVICE_TOKEN_SECRET = saved.secret;
    await db.$disconnect();
  });

  async function actor(organizationId: string, permissions = [DEVICES_MANAGE_PERMISSION], roleCode = 'school_admin') {
    const row = await db.users.create({ data: { full_name: 'School admin', signup_method: 'admin_created', status: 'active' } });
    return { authUserId: 'a', vistaUserId: row.id, email: 'a@test', status: 'active', systemRoleCodes: [], systemPermissions: [],
      memberships: [{ id: 'm', organizationId, roleCode, status: 'active', permissions }] } as never;
  }
  const robot = async (organizationId?: string) => {
    const serialNo = `RC-${randomUUID().slice(0, 8)}`;
    return await registry.create(sysadmin, { serialNo, name: `Rig ${serialNo}`, ownerOrganizationId: organizationId }) as unknown as { id: string };
  };
  const register = (user: never, organizationId: string, name: string, robotId?: string) =>
    devices.register(user, organizationId, { name, deviceKind: 'edge_runtime', ...(robotId ? { robotId } : {}) });
  const row = async (id: string) => (await db.$queryRaw<Array<{ status: string; robot_id: string | null; credential_version: number }>>`SELECT status, robot_id, credential_version FROM public.robot_devices WHERE id=${id}::uuid`)[0]!;
  const count = async (organizationId: string) => (await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.robot_devices WHERE organization_id=${organizationId}::uuid`)[0]!.n;
  const challenges = (deviceId: string) => db.$queryRaw<Array<{ consumed: boolean }>>`SELECT consumed_at IS NOT NULL AS consumed FROM public.device_enrollment_challenges WHERE device_id=${deviceId}::uuid`;
  async function labSession(x: World, robotId: string) {
    const user = await db.users.create({ data: { full_name: 'i', signup_method: 'admin_created', status: 'active' } });
    await db.$executeRaw`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,expires_at) VALUES(${x.org.id}::uuid,${x.room.id}::uuid,${robotId}::uuid,${user.id}::uuid,now()+interval '1 hour')`;
  }

  it('revokes the old device and registers a new one for the chosen robot, with a fresh code, in one step', async () => {
    const x = await createWorld(db); const user = await actor(x.org.id);
    const [from, to] = [await robot(x.org.id), await robot(x.org.id)];
    const old = (await register(user, x.org.id, `old-${randomUUID().slice(0, 6)}`, from.id)).device;
    const result = await devices.replaceRobot(user, x.org.id, old.id, { robotId: to.id, name: `new-${randomUUID().slice(0, 6)}`, reason: 'Robot swapped' });
    expect(result.device).toMatchObject({ robotId: to.id, status: 'pending', organizationId: x.org.id, deviceKind: 'edge_runtime' });
    expect(result.enrollmentCode).toMatch(/^vd_/);
    expect(result.replaced).toMatchObject({ id: old.id, status: 'revoked', robotId: from.id, revokeReason: 'Robot swapped' });
    expect((await challenges(old.id)).every((c) => c.consumed)).toBe(true);
    expect((await challenges(result.device.id)).filter((c) => !c.consumed)).toHaveLength(1);
    const audit = await db.$queryRaw<Array<{ details: { replacedDeviceId: string; fromRobotId: string; toRobotId: string } }>>`SELECT details FROM public.audit_logs WHERE action='device.robot_replaced' AND target_id=${result.device.id}::uuid`;
    expect(audit[0]?.details).toEqual({ replacedDeviceId: old.id, fromRobotId: from.id, toRobotId: to.id });
    // Ownership and the robots themselves are untouched.
    expect((await db.robots.findUniqueOrThrow({ where: { id: from.id } })).owner_organization_id).toBe(x.org.id);
    expect((await db.robots.findUniqueOrThrow({ where: { id: to.id } })).owner_organization_id).toBe(x.org.id);
  });

  it('answers a repeated request (double click, retry after a lost response) with a clear refusal and creates nothing more', async () => {
    const x = await createWorld(db); const user = await actor(x.org.id);
    const [from, to] = [await robot(x.org.id), await robot(x.org.id)];
    const old = (await register(user, x.org.id, `dup-${randomUUID().slice(0, 6)}`, from.id)).device;
    const before = await count(x.org.id);
    const [first, second] = await Promise.allSettled([
      devices.replaceRobot(user, x.org.id, old.id, { robotId: to.id, name: `n1-${randomUUID().slice(0, 6)}` }),
      devices.replaceRobot(user, x.org.id, old.id, { robotId: to.id, name: `n2-${randomUUID().slice(0, 6)}` }),
    ]);
    expect([first.status, second.status].sort()).toEqual(['fulfilled', 'rejected']);
    const refused = [first, second].find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(ConflictException);
    expect(refused.reason.getResponse()).toMatchObject({ code: 'DEVICE_ALREADY_REVOKED' });
    expect(await count(x.org.id)).toBe(before + 1);
  });

  it('refuses a device that serves no robot (the simulation device), the same robot, an unentitled robot and a taken name, changing nothing', async () => {
    const x = await createWorld(db); const other = await createWorld(db); const user = await actor(x.org.id);
    const [mine, foreign] = [await robot(x.org.id), await robot(other.org.id)];
    const simulation = (await register(user, x.org.id, `sim-${randomUUID().slice(0, 6)}`)).device;
    const bound = (await register(user, x.org.id, `bound-${randomUUID().slice(0, 6)}`, mine.id)).device;
    const spare = await robot(x.org.id);
    await expect(devices.replaceRobot(user, x.org.id, simulation.id, { robotId: mine.id, name: 'x1' })).rejects.toMatchObject({ response: { code: 'DEVICE_SERVES_NO_ROBOT' } });
    await expect(devices.replaceRobot(user, x.org.id, bound.id, { robotId: mine.id, name: 'x2' })).rejects.toMatchObject({ response: { code: 'SAME_ROBOT' } });
    await expect(devices.replaceRobot(user, x.org.id, bound.id, { robotId: foreign.id, name: 'x3' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(devices.replaceRobot(user, x.org.id, bound.id, { robotId: spare.id, name: bound.name })).rejects.toMatchObject({ response: { code: 'DEVICE_NAME_EXISTS' } });
    expect((await row(simulation.id)).status).toBe('pending');
    expect((await row(bound.id)).status).toBe('pending');
    expect(await count(x.org.id)).toBe(2);
  });

  it('never cancels a Lab Session to make the change possible, and works once the session has ended', async () => {
    const x = await createWorld(db); const user = await actor(x.org.id);
    const [from, to] = [await robot(x.org.id), await robot(x.org.id)];
    const old = (await register(user, x.org.id, `busy-${randomUUID().slice(0, 6)}`, from.id)).device;
    await labSession(x, from.id);
    await expect(devices.replaceRobot(user, x.org.id, old.id, { robotId: to.id, name: 'after' })).rejects.toMatchObject({ response: { code: 'ROBOT_IN_ACTIVE_USE' } });
    expect((await row(old.id)).status).toBe('pending');
    expect(await db.$queryRaw<Array<{ state: string }>>`SELECT state FROM public.classroom_lab_sessions WHERE robot_id=${from.id}::uuid`).toEqual([expect.objectContaining({ state: 'active' })]);
    await db.$executeRaw`UPDATE public.classroom_lab_sessions SET state='released', ended_at=now(), ended_by_role='system' WHERE robot_id=${from.id}::uuid`;
    await expect(devices.replaceRobot(user, x.org.id, old.id, { robotId: to.id, name: 'after' })).resolves.toMatchObject({ device: { robotId: to.id } });
  });

  it('leaves every other device of the school, including a simulation device, untouched', async () => {
    const x = await createWorld(db); const user = await actor(x.org.id);
    const [from, to] = [await robot(x.org.id), await robot(x.org.id)];
    const simulation = (await register(user, x.org.id, `sim-${randomUUID().slice(0, 6)}`)).device;
    const twin = (await register(user, x.org.id, `twin-${randomUUID().slice(0, 6)}`, from.id)).device;
    const old = (await register(user, x.org.id, `chg-${randomUUID().slice(0, 6)}`, from.id)).device;
    const snapshot = async (id: string) => { const r = await row(id); return { status: r.status, robot: r.robot_id, version: r.credential_version }; };
    const [simBefore, twinBefore] = [await snapshot(simulation.id), await snapshot(twin.id)];
    await devices.replaceRobot(user, x.org.id, old.id, { robotId: to.id, name: `new-${randomUUID().slice(0, 6)}` });
    expect(await snapshot(simulation.id)).toEqual(simBefore);
    expect(await snapshot(twin.id)).toEqual(twinBefore);
  });

  it('is available only to the school that owns the device and to people who manage devices', async () => {
    const x = await createWorld(db); const other = await createWorld(db);
    const [from, to] = [await robot(x.org.id), await robot(x.org.id)];
    const admin = await actor(x.org.id);
    const old = (await register(admin, x.org.id, `own-${randomUUID().slice(0, 6)}`, from.id)).device;
    const body = { robotId: to.id, name: `n-${randomUUID().slice(0, 6)}` };
    await expect(devices.replaceRobot(await actor(other.org.id), x.org.id, old.id, body)).rejects.toBeInstanceOf(NotFoundException);
    await expect(devices.replaceRobot(await actor(x.org.id, [], 'teacher'), x.org.id, old.id, body)).rejects.toBeInstanceOf(NotFoundException);
    await expect(devices.replaceRobot(await actor(other.org.id), other.org.id, old.id, body)).rejects.toBeInstanceOf(NotFoundException);
    expect((await row(old.id)).status).toBe('pending');
  });
});
