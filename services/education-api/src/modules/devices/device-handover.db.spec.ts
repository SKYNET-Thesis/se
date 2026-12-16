import { randomUUID, generateKeyPairSync, sign } from 'node:crypto';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { createDb, createSystemAdmin, createWorld, describeDb, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { RobotResourceService } from '../education-admin/robot-resource.service';
import { DeviceProvisioningService, DEVICES_MANAGE_PERMISSION } from './device-provisioning.service';
import { authMessage, enrollMessage } from './device-crypto';

/**
 * Real PostgreSQL, hand-over of a robot from station A to station B: Suspend is reversible, Revoke is final (no Resume, no sign-in, no token),
 * the old identity keeps no execution rights, and one robot can only have one open execution at a time whatever the number of devices.
 */
describeDb('real PostgreSQL station hand-over (A to B)', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  const saved = { flag: process.env.DEVICE_PROVISIONING_ENABLED, secret: process.env.DEVICE_TOKEN_SECRET };
  let devices: DeviceProvisioningService; let registry: RobotResourceService; let sysadmin: never;

  beforeAll(async () => {
    process.env.DEVICE_PROVISIONING_ENABLED = 'true';
    process.env.DEVICE_TOKEN_SECRET = 'handover-db-test-secret-0123456789abcdef';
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

  async function admin(organizationId: string) {
    const row = await db.users.create({ data: { full_name: 'School admin', signup_method: 'admin_created', status: 'active' } });
    return { authUserId: 'a', vistaUserId: row.id, email: 'a@test', status: 'active', systemRoleCodes: [], systemPermissions: [],
      memberships: [{ id: 'm', organizationId, roleCode: 'school_admin', status: 'active', permissions: [DEVICES_MANAGE_PERMISSION] }] } as never;
  }
  const newRobot = async (organizationId: string) => {
    const serialNo = `HO-${randomUUID().slice(0, 8)}`;
    return await registry.create(sysadmin, { serialNo, name: `Rig ${serialNo}`, ownerOrganizationId: organizationId }) as unknown as { id: string };
  };
  /** A device that really enrolls with its own Ed25519 key, like the Desktop station does. */
  async function station(user: never, organizationId: string, robotId: string) {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64url');
    const reg = await devices.register(user, organizationId, { name: `st-${randomUUID().slice(0, 6)}`, deviceKind: 'edge_runtime', robotId }) as unknown as { device: { id: string }; enrollmentCode: string };
    const start = await devices.enrollStart(reg.enrollmentCode);
    await devices.enrollComplete({ deviceId: reg.device.id, nonce: start.nonce, publicKey: spki, signature: sign(null, Buffer.from(enrollMessage(reg.device.id, start.nonce)), privateKey).toString('base64url') } as never);
    const signIn = async () => {
      const ch = await devices.authChallenge({ deviceId: reg.device.id } as never);
      return (await devices.authToken({ deviceId: reg.device.id, nonce: ch.nonce, signature: sign(null, Buffer.from(authMessage(reg.device.id, ch.nonce)), privateKey).toString('base64url') } as never)).accessToken;
    };
    return { id: reg.device.id, signIn };
  }
  const status = async (id: string) => (await db.$queryRaw<Array<{ status: string }>>`SELECT status FROM public.robot_devices WHERE id=${id}::uuid`)[0]!.status;

  it('Suspend is reversible: A stops being accepted at once and works again after Resume', async () => {
    const x = await createWorld(db); const user = await admin(x.org.id); const r = await newRobot(x.org.id);
    const a = await station(user, x.org.id, r.id);
    const token = await a.signIn();
    await expect(devices.authenticate(token)).resolves.toMatchObject({ id: a.id, robotId: r.id });
    await devices.suspend(user, x.org.id, a.id, 'handover');
    await expect(devices.authenticate(token)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(devices.authChallenge({ deviceId: a.id } as never)).rejects.toBeInstanceOf(UnauthorizedException);
    await devices.resume(user, x.org.id, a.id);
    await expect(devices.authenticate(await a.signIn())).resolves.toMatchObject({ id: a.id });
  });

  it('Revoke is final: no Resume, no new sign-in, the token it held is dead, and B (a new device) is the only one that can sign in', async () => {
    const x = await createWorld(db); const user = await admin(x.org.id); const r = await newRobot(x.org.id);
    const a = await station(user, x.org.id, r.id);
    const tokenA = await a.signIn();
    await devices.suspend(user, x.org.id, a.id);
    await devices.revoke(user, x.org.id, a.id, 'handed over to station B');
    expect(await status(a.id)).toBe('revoked');
    await expect(devices.resume(user, x.org.id, a.id)).rejects.toBeInstanceOf(ConflictException);
    await expect(devices.suspend(user, x.org.id, a.id)).rejects.toBeInstanceOf(ConflictException);
    expect(await status(a.id)).toBe('revoked');
    await expect(devices.authChallenge({ deviceId: a.id } as never)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(devices.authenticate(tokenA)).rejects.toBeInstanceOf(UnauthorizedException);
    const b = await station(user, x.org.id, r.id);                         // B enrolls for the same robot
    await expect(devices.authenticate(await b.signIn())).resolves.toMatchObject({ id: b.id, robotId: r.id });
    expect(await status(a.id)).toBe('revoked');
  });

  it('A that was only suspended is not the final state: B can be enrolled for the same robot, and then both are resumable/active - the hand-over is final only after Revoke', async () => {
    const x = await createWorld(db); const user = await admin(x.org.id); const r = await newRobot(x.org.id);
    const a = await station(user, x.org.id, r.id);
    await devices.suspend(user, x.org.id, a.id);
    const b = await station(user, x.org.id, r.id);
    expect([await status(a.id), await status(b.id)].sort()).toEqual(['active', 'suspended']);
    await devices.resume(user, x.org.id, a.id);                              // known behaviour: nothing in the schema stops this
    expect([await status(a.id), await status(b.id)]).toEqual(['active', 'active']);
  });

  it('one robot can run only one program at a time and has at most one open Lab Session, whichever device asks (database constraints)', async () => {
    const idx = await db.$queryRaw<Array<{ indexname: string; indexdef: string }>>`
      SELECT indexname, indexdef FROM pg_indexes WHERE indexname IN ('ux_python_robot_executions_one_active_per_robot','ux_classroom_lab_sessions_one_open_per_robot')`;
    expect(idx.map((i) => i.indexname).sort()).toEqual(['ux_classroom_lab_sessions_one_open_per_robot', 'ux_python_robot_executions_one_active_per_robot']);
    for (const i of idx) expect(i.indexdef).toMatch(/CREATE UNIQUE INDEX .* \(robot_id\)/);
    expect(idx.find((i) => i.indexname.includes('executions'))!.indexdef).toMatch(/CLAIMED.*RUNNING/);
  });
});
