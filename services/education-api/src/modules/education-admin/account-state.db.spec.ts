import { PrismaClient } from '@prisma/client';
import { SchoolAdminQueryService } from './school-admin-query.service';
import { LearningScopeService } from '../learning/learning-scope.service';
import { isIsolatedIntegrationDatabase } from '../learning/isolated-db-target';

const requested = process.env.RUN_POSTGRES_INTEGRATION === '1';
const configuredUrl = process.env.VISTA_INTEGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const isolatedIdentity = isIsolatedIntegrationDatabase(configuredUrl);
if (requested && !isolatedIdentity) throw new Error('PostgreSQL integration tests require the exact disposable loopback target named by VISTA_TEST_DATABASE_NAME/VISTA_TEST_DATABASE_PORT.');
const describeDb = requested && isolatedIdentity ? describe : describe.skip;

describeDb('D08: an instructor\'s account state follows the server-side status, not email_verified_at', () => {
  const db = new PrismaClient({ datasources: { db: { url: configuredUrl ?? 'postgresql://disabled:disabled@127.0.0.1:1/disabled' } } });
  const admin = { vistaUserId: '00000000-0000-4000-8000-000000000001', status: 'active', systemPermissions: ['org.manage'], memberships: [] };
  const service = new SchoolAdminQueryService(db as never, new LearningScopeService(db as never) as never);
  beforeAll(async () => db.$connect());
  afterAll(async () => db.$disconnect());

  async function instructor(org: string, name: string, status: string, verified: boolean) {
    const user = await db.users.create({ data: { auth_user_id: crypto.randomUUID(), full_name: name, email: `${name}.${org.slice(0, 8)}@d08.test`, status, signup_method: 'admin_created', email_verified_at: verified ? new Date() : null } });
    const role = await db.roles.findFirstOrThrow({ where: { code: 'instructor' } });
    await db.memberships.create({ data: { user_id: user.id, organization_id: org, role_id: role.id, status: 'active' } });
    await db.education_school_user_profiles.create({ data: { organization_id: org, user_id: user.id, person_type: 'teacher', employee_code: `E-${name}`, account_state: status === 'invited' ? 'invited' : 'active' } });
    return user;
  }

  it('shows invited only while the account is invited; an active account that was pre-created (email not verified) is Active', async () => {
    const org = await db.organizations.create({ data: { name: `d08 ${crypto.randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } });
    await instructor(org.id, 'pending', 'invited', false);
    await instructor(org.id, 'precreated', 'active', false);   // pre-created identity that has signed in: status active, email_verified_at still null
    await instructor(org.id, 'verified', 'active', true);
    const result = await service.people(admin as never, org.id, { page: 1, pageSize: 50, role: 'instructor' } as never) as unknown as { items: Array<{ displayName: string; accountState: string }> };
    const states = Object.fromEntries(result.items.map((p) => [p.displayName, p.accountState]));
    expect(states).toEqual({ pending: 'invited', precreated: 'active', verified: 'active' });
  });
});
