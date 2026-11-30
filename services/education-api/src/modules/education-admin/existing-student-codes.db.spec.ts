import { randomUUID } from 'node:crypto';
import { createDb, describeDb, schoolAdminUser, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { EducationAdminService } from './education-admin.service';

/** Real PostgreSQL: the import preview's duplicate check sees only students of the caller's own school. */
describeDb('existing student codes (PostgreSQL)', () => {
  const db: Db = createDb();
  let service: EducationAdminService;
  beforeAll(async () => { await db.$connect(); service = new EducationAdminService(db as never, new LearningScopeService(db as never), {} as never, {} as never, {} as never); });
  afterAll(async () => { await db.$disconnect(); });

  const school = async () => db.organizations.create({ data: { name: `codes ${randomUUID().slice(0, 8)}`, type: 'institution', segment: 'education' } });
  const student = async (organizationId: string, code: string) => {
    const user = await db.users.create({ data: { full_name: 'S', signup_method: 'admin_created', status: 'active' } });
    await db.$executeRaw`INSERT INTO public.education_school_user_profiles(organization_id,user_id,person_type,student_code,account_state)
      VALUES(${organizationId}::uuid,${user.id}::uuid,'student',${code},'account_setup_pending')`;
  };

  it('returns the codes of this school only, ignoring case', async () => {
    const [mine, other] = [await school(), await school()];
    await student(mine.id, 'ABC-1');
    await student(other.id, 'ABC-2');
    const admin = { ...schoolAdminUser(mine.id), memberships: [{ id: 'm', organizationId: mine.id, roleCode: 'school_admin', status: 'active', permissions: ['education.members.provision'] }] } as never;
    await expect(service.existingStudentCodes(admin, mine.id, ['abc-1', 'ABC-2', 'ABC-3'])).resolves.toEqual({ existing: ['abc-1'] });
  });
});
