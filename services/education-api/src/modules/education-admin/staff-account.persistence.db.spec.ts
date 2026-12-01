import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { createDb, describeDb } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { StaffAccountService } from './staff-account.service';

/**
 * Real PostgreSQL regression for the staff direct-account persistence defect: an Auth-side hook can pre-create public.users for every new Auth identity,
 * which made the plain INSERT fail with a unique violation and left the hook's row behind (later attempts then answered 409). Auth itself is simulated here
 * (identity creation optionally runs the hook insert); everything else is the real service against the real schema.
 */
describeDb('StaffAccountService persistence against PostgreSQL (Auth-side hook)', () => {
  const db = createDb();
  const suffix = randomUUID().slice(0, 8);
  const orgName = `staff-persist-${suffix}`;
  let orgId = '';
  const emails = (n: string) => `staff.${suffix}.${n}@vista.test`;
  const actor = { vistaUserId: '', authUserId: 'a', systemPermissions: ['org.manage'], memberships: [] } as never;
  const authIdentities = new Set<string>();

  const makeService = (opts: { hook: boolean; failAfterIdentity?: boolean }) => {
    const supabase = {
      createStaffIdentity: async (email: string) => {
        const id = randomUUID(); authIdentities.add(id);
        if (opts.hook) await db.$executeRaw`INSERT INTO public.users(auth_user_id,email,full_name,status,signup_method) VALUES(${id}::uuid,${email},'','invited','self_registered')`;
        return { user: { id }, created: true };
      },
      invite: async (email: string) => {
        const id = randomUUID(); authIdentities.add(id);
        if (opts.hook) await db.$executeRaw`INSERT INTO public.users(auth_user_id,email,full_name,status,signup_method) VALUES(${id}::uuid,${email},'','invited','self_registered')`;
        return { id };
      },
      deleteStudentIdentity: async (id: string) => { authIdentities.delete(id); },
    };
    // Optional fault injection: run the real transaction body, then fail so PostgreSQL rolls everything back.
    const prisma = new Proxy(db, { get: (target, prop) => {
      if (prop === '$transaction' && opts.failAfterIdentity) return (fn: (tx: unknown) => Promise<unknown>, options?: unknown) => (target.$transaction as (f: unknown, o?: unknown) => Promise<unknown>)(async (tx: unknown) => { await fn(tx); throw new Error('forced failure'); }, options);
      const value = (target as unknown as Record<string | symbol, unknown>)[prop];
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    } });
    const service = new StaffAccountService(prisma as never, new LearningScopeService(db as never), supabase as never, undefined, { get: () => 'https://skynex.test' } as never);
    return service;
  };
  const counts = async (email: string) => ({
    users: Number((await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM public.users WHERE lower(email)=${email}`)[0].n),
    memberships: Number((await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM public.memberships m JOIN public.users u ON u.id=m.user_id WHERE lower(u.email)=${email}`)[0].n),
  });

  beforeAll(async () => {
    process.env.STAFF_TEMP_PASSWORD_ENABLED = 'true';
    await db.$connect();
    const admin = await db.users.create({ data: { full_name: 'Admin', signup_method: 'admin_created', status: 'active' } });
    (actor as unknown as { vistaUserId: string }).vistaUserId = admin.id;
    if (!(await db.roles.findFirst({ where: { code: 'school_admin', scope: 'organization' } }))) await db.roles.create({ data: { code: 'school_admin', name: 'School Administrator', scope: 'organization' } });
    if (!(await db.roles.findFirst({ where: { code: 'instructor', scope: 'organization' } }))) await db.roles.create({ data: { code: 'instructor', name: 'Instructor', scope: 'organization' } });
    orgId = (await db.organizations.create({ data: { name: orgName, type: 'institution', segment: 'education' } })).id;
  });
  afterAll(async () => { delete process.env.STAFF_TEMP_PASSWORD_ENABLED; await db.$disconnect(); });

  it('creates the first and a second School Administrator in the same organization, and an instructor', async () => {
    const service = makeService({ hook: false });
    expect((await service.create(actor, orgId, { method: 'direct', role: 'school_admin', fullName: 'First Admin', email: emails('a1') })).accountState).toBe('password_change_required');
    expect((await service.create(actor, orgId, { method: 'direct', role: 'school_admin', fullName: 'Second Admin', email: emails('a2') })).accountState).toBe('password_change_required');
    expect((await service.create(actor, orgId, { method: 'direct', role: 'instructor', fullName: 'Teacher', email: emails('t1'), employeeCode: `E-${suffix}` })).accountState).toBe('password_change_required');
    expect(await counts(emails('a2'))).toEqual({ users: 1, memberships: 1 });
  });

  it('succeeds when an Auth-side hook already created public.users for the new identity (exactly one user and one membership)', async () => {
    const service = makeService({ hook: true });
    const result = await service.create(actor, orgId, { method: 'direct', role: 'school_admin', fullName: 'Hooked Admin', email: emails('h1') });
    expect(result.accountState).toBe('password_change_required');
    expect(await counts(emails('h1'))).toEqual({ users: 1, memberships: 1 });
    const row = (await db.$queryRaw<Array<{ password_change_required: boolean; status: string; full_name: string }>>`SELECT password_change_required,status,full_name FROM public.users WHERE lower(email)=${emails('h1')}`)[0];
    expect(row).toMatchObject({ password_change_required: true, status: 'active', full_name: 'Hooked Admin' });
  });

  it('invitations tolerate the same hook (exactly one user and one membership)', async () => {
    const service = makeService({ hook: true });
    await service.create(actor, orgId, { method: 'invite', role: 'instructor', fullName: 'Invited Teacher', email: emails('i1'), employeeCode: `I-${suffix}` });
    expect(await counts(emails('i1'))).toEqual({ users: 1, memberships: 1 });
  });

  it('duplicate e-mail is a clean 409 and creates nothing', async () => {
    await expect(makeService({ hook: false }).create(actor, orgId, { method: 'direct', role: 'school_admin', fullName: 'Dup', email: emails('a1').toUpperCase() })).rejects.toBeInstanceOf(ConflictException);
    expect(await counts(emails('a1'))).toEqual({ users: 1, memberships: 1 });
  });

  it('a persistence failure after identity creation removes the Auth identity and the hook row, leaves nothing behind, and a retry succeeds with exactly one account', async () => {
    const before = authIdentities.size;
    await expect(makeService({ hook: true, failAfterIdentity: true }).create(actor, orgId, { method: 'direct', role: 'school_admin', fullName: 'Retry Admin', email: emails('r1') })).rejects.toBeInstanceOf(BadRequestException);
    expect(authIdentities.size).toBe(before);
    expect(await counts(emails('r1'))).toEqual({ users: 0, memberships: 0 });
    const retry = await makeService({ hook: true }).create(actor, orgId, { method: 'direct', role: 'school_admin', fullName: 'Retry Admin', email: emails('r1') });
    expect(retry.accountState).toBe('password_change_required');
    expect(await counts(emails('r1'))).toEqual({ users: 1, memberships: 1 });
  });

  it('never overwrites a pre-existing user row that already belongs to an organization', async () => {
    const owner = await db.users.create({ data: { full_name: 'Existing Member', email: emails('own'), signup_method: 'admin_created', status: 'active', auth_user_id: randomUUID() } });
    const role = await db.roles.findFirstOrThrow({ where: { code: 'school_admin', scope: 'organization' } });
    await db.memberships.create({ data: { user_id: owner.id, organization_id: orgId, role_id: role.id, status: 'active' } });
    const supabase = { createStaffIdentity: async () => ({ user: { id: owner.auth_user_id! }, created: true }), deleteStudentIdentity: async () => undefined };
    const service = new StaffAccountService(db as never, new LearningScopeService(db as never), supabase as never, undefined, { get: () => 'https://skynex.test' } as never);
    await expect(service.create(actor, orgId, { method: 'direct', role: 'school_admin', fullName: 'Overwrite Attempt', email: emails('new') })).rejects.toBeInstanceOf(BadRequestException);
    const still = await db.users.findUniqueOrThrow({ where: { id: owner.id } });
    expect(still.full_name).toBe('Existing Member');
    expect(still.email).toBe(emails('own'));
  });
});
