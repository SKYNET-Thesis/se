import { NotFoundException } from '@nestjs/common';
import { LabSessionService } from './lab-session.service';

/** Who may read the robots of a classroom. The Lab Session panel of a School Admin reads this list and the session list together. */
describe('LabSessionService.classroomRobots access', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';
  const ROOM = '22222222-2222-4222-8222-222222222222';

  /** The caller is not a classroom member and has no organization-wide delivery permission. */
  const build = (denial: Error = new NotFoundException('Classroom was not found.')) => {
    let calls = 0;
    const prisma = { $queryRaw: jest.fn(async () => (calls++ === 0 ? [{ organization_id: ORG }] : [])) };
    const scope = { assertClassroomAccess: jest.fn(async () => { throw denial; }) };
    return new LabSessionService(prisma as never, scope as never, {} as never);
  };
  const caller = (organizationId: string, permissions: string[], status = 'active') =>
    ({ vistaUserId: 'u1', status: 'active', memberships: [{ organizationId, status, permissions }] }) as never;

  it("lists them for the School Admin of the classroom's school, who may allocate its robots", async () => {
    await expect(build().classroomRobots(caller(ORG, ['education.classroom.resource.allocate']), ROOM)).resolves.toEqual([]);
  });

  it('does not treat a failed access check (for example a database error) as a reason to use the School Admin rule', async () => {
    const service = build(new Error('connection lost'));
    await expect(service.classroomRobots(caller(ORG, ['education.classroom.resource.allocate']), ROOM)).rejects.toThrow('connection lost');
  });

  it.each([
    ['a School Admin of another school', caller('33333333-3333-4333-8333-333333333333', ['education.classroom.resource.allocate'])],
    ['a member of the school without the allocation permission', caller(ORG, ['learning.course.author'])],
    ['a revoked School Admin', caller(ORG, ['education.classroom.resource.allocate'], 'revoked')],
    ['a School Admin of a suspended school', caller(ORG, ['education.classroom.resource.allocate'], 'suspended')],
  ])('still answers "not found" to %s', async (_who, user) => {
    await expect(build().classroomRobots(user, ROOM)).rejects.toThrow('Classroom was not found.');
  });
});
