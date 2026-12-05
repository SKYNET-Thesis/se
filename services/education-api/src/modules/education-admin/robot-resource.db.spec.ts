import { randomUUID } from 'node:crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { createDb, createSystemAdmin, createWorld, describeDb, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { RobotResourceService } from './robot-resource.service';

/** Real PostgreSQL: System Administrator Robot Resource and entitlement management (needs staged migration S on the disposable database). */
describeDb('real PostgreSQL System Administrator robot resources', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let robots: RobotResourceService;
  let sysadmin: never;
  const schoolAdmin = (organizationId: string) => ({ authUserId: 'a', vistaUserId: randomUUID(), email: 'a@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [{ id: 'm', organizationId, roleCode: 'school_admin', status: 'active', permissions: ['education.classroom.resource.allocate'] }] }) as never;

  beforeAll(async () => {
    await db.$connect();
    sysadmin = await createSystemAdmin(db) as never;
    const scope = new LearningScopeService(db as never);
    robots = new RobotResourceService(db as never, scope);
  });
  afterAll(async () => { await db.$disconnect(); });

  it('registers a logical resource, rejects duplicates and non-administrators, and never reports it ready or connected', async () => {
    const serialNo = `SR-${randomUUID().slice(0, 8)}`;
    const created = await robots.create(sysadmin, { serialNo, name: 'Resource One' }) as unknown as Record<string, unknown>;
    expect(created).toMatchObject({ serialNo, name: 'Resource One', modelName: 'SO-101', status: 'available', commissioned: false, connectivity: 'not_reported' });
    await expect(robots.create(sysadmin, { serialNo, name: 'Dup' })).rejects.toMatchObject({ response: { code: 'ROBOT_SERIAL_EXISTS' } });
    const world = await createWorld(db);
    await expect(robots.create(schoolAdmin(world.org.id), { serialNo: `SR-${randomUUID().slice(0, 8)}`, name: 'Nope' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(robots.list(schoolAdmin(world.org.id))).rejects.toBeInstanceOf(NotFoundException);
    expect((await robots.list(sysadmin) as unknown as Array<{ serialNo: string; commissioned: boolean }>).find((item) => item.serialNo === serialNo)?.commissioned).toBe(false);
  });

  it('assigns once, never revokes the owner, and ends nothing', async () => {
    const world = await createWorld(db);
    const robot = await robots.create(sysadmin, { serialNo: `SR-${randomUUID().slice(0, 8)}`, name: 'Entitled' }) as unknown as { id: string };
    const granted = await robots.grantEntitlement(sysadmin, robot.id, { organizationId: world.org.id });
    await expect(robots.grantEntitlement(sysadmin, robot.id, { organizationId: world.org.id })).rejects.toBeInstanceOf(ConflictException);
    await expect(robots.grantEntitlement(sysadmin, robot.id, { organizationId: world.org.id, validTo: new Date(Date.now() - 1000).toISOString() })).rejects.toMatchObject({ response: { code: 'ENTITLEMENT_VALIDITY_INVALID' } });
    await expect(robots.revokeEntitlement(schoolAdmin(world.org.id), robot.id, granted.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(robots.revokeEntitlement(sysadmin, robot.id, granted.id)).rejects.toMatchObject({ response: { code: 'ROBOT_OWNERSHIP_REVOKE_NOT_ALLOWED' } });
    expect(await db.org_entitlements.count({ where: { robot_id: robot.id, valid_to: null } })).toBe(1);
  });

  it('lets the System Administrator retire only an unassigned resource, which then cannot be assigned', async () => {
    const world = await createWorld(db);
    const robot = await robots.create(sysadmin, { serialNo: `SR-${randomUUID().slice(0, 8)}`, name: 'Retire me' }) as unknown as { id: string };
    await expect(robots.update(sysadmin, robot.id, { status: 'retired', name: 'Retired' })).resolves.toMatchObject({ status: 'retired', name: 'Retired' });
    await expect(robots.update(sysadmin, robot.id, { status: 'available' })).rejects.toMatchObject({ response: { code: 'ROBOT_RETIRED' } });
    await expect(robots.grantEntitlement(sysadmin, robot.id, { organizationId: world.org.id })).rejects.toMatchObject({ response: { code: 'ROBOT_RETIRED' } });
  });
});
