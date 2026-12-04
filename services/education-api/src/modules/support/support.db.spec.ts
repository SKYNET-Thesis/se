import { randomUUID } from 'node:crypto';
import { createDb, createClassroom, createStudent, createWorld, describeDb, joinClassroom, type Db, type World } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { DeviceSupportService } from './device-support.service';
import { LearningQuestionsService } from './learning-questions.service';

/** Technical support + warranty + Student "Ask instructor" on real PostgreSQL (migration W): authorisation, isolation, lifecycle, audit, rate limits. */
describeDb('device support and ask-instructor (migration W)', () => {
  let db: Db; let support: DeviceSupportService; let questions: LearningQuestionsService;
  beforeAll(() => { db = createDb(); support = new DeviceSupportService(db as never); questions = new LearningQuestionsService(db as never, new LearningScopeService(db as never)); });
  afterAll(async () => { await db.$disconnect(); });

  const user = (id: string, memberships: unknown[] = [], systemPermissions: string[] = []) => ({ authUserId: 'a', vistaUserId: id, email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions, memberships }) as never;
  const adminOf = async (orgId: string) => {
    const u = await db.users.create({ data: { full_name: 'School admin', signup_method: 'admin_created', status: 'active' } });
    return user(u.id, [{ id: 'm', organizationId: orgId, roleCode: 'school_admin', status: 'active', permissions: ['education.devices.manage'] }]);
  };
  const operator = async () => { const u = await db.users.create({ data: { full_name: 'Operator', signup_method: 'admin_created', status: 'active' } }); return user(u.id, [], ['org.manage']); };
  const device = async (orgId: string, createdBy: string) => (await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices (organization_id, name, device_kind, created_by_user_id) VALUES (${orgId}::uuid, ${'dev-' + randomUUID().slice(0, 6)}, 'edge_runtime', ${createdBy}::uuid) RETURNING id`)[0].id;
  const body = { category: 'HARDWARE', title: 'Servo noise', description: 'Joint 3 grinds when moving.' };
  const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return (e as { getStatus?: () => number }).getStatus?.() ?? 'error'; } };

  describe('technical support', () => {
    it('school admin reports for own device; lifecycle, audit trail, assignment and warranty UNKNOWN by default', async () => {
      const w = await createWorld(db); const admin = await adminOf(w.org.id); const op = await operator();
      const dev = await device(w.org.id, (admin as { vistaUserId: string }).vistaUserId);
      const created = await support.create(admin, dev, body);
      expect(created.status).toBe('OPEN'); expect(created.warranty).toEqual({ status: 'UNKNOWN', verified: false });   // never inferred from enrollment date
      expect(await code(support.transition(admin, created.id, 'RESOLVED'))).toBe(409);                                // illegal jump
      expect(await code(support.transition(admin, created.id, 'IN_PROGRESS'))).toBe(403);                             // only the operator starts work
      await support.assignToMe(op, created.id);
      expect((await support.transition(op, created.id, 'IN_PROGRESS')).status).toBe('IN_PROGRESS');
      await support.transition(op, created.id, 'WAITING_FOR_USER');
      await support.comment(admin, created.id, 'Photo of the joint attached to the ticket thread.');
      expect((await support.transition(admin, created.id, 'IN_PROGRESS')).status).toBe('IN_PROGRESS');
      await support.transition(op, created.id, 'RESOLVED');
      const closed = await support.transition(admin, created.id, 'CLOSED');
      expect(closed.status).toBe('CLOSED'); expect(closed.closedAt).not.toBeNull();
      expect(await code(support.comment(admin, created.id, 'late'))).toBe(409);
      const kinds = closed.events.map((e: { kind: string }) => e.kind);
      expect(kinds[0]).toBe('CREATED'); expect(kinds).toContain('ASSIGNED'); expect(kinds.filter((k: string) => k === 'STATUS').length).toBe(5);
      expect(JSON.stringify(closed)).not.toMatch(/secret|token|key_fingerprint|password/i);                          // no credentials in the view
    });

    it('another school, a student, a user without devices.manage and an unauthenticated-style user cannot see or touch it (404, not 403)', async () => {
      const w = await createWorld(db), other = await createWorld(db);
      const admin = await adminOf(w.org.id), foreign = await adminOf(other.org.id);
      const dev = await device(w.org.id, (admin as { vistaUserId: string }).vistaUserId);
      const created = await support.create(admin, dev, body);
      const student = (await createStudent(db, w)).user;
      const studentUser = user(student.id, [{ id: 'm', organizationId: w.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }]);
      for (const actor of [foreign, studentUser]) {
        expect(await code(support.get(actor, created.id))).toBe(404);
        expect(await code(support.comment(actor, created.id, 'hi'))).toBe(404);
        expect(await code(support.transition(actor, created.id, 'CLOSED'))).toBe(404);
        expect(await code(support.create(actor, dev, body))).toBe(404);
        expect(await code(support.listForOrganization(actor, w.org.id, {}))).toBe(404);
        expect(await code(support.warranty(actor, dev))).toBe(404);
        expect(await code(support.listAll(actor, {}))).toBe(403);
      }
      expect((await support.listForOrganization(foreign, other.org.id, {})).total).toBe(0);                          // the foreign admin's own list never contains it
    });

    it('validation, pagination, rate limit and operator-only warranty with verifier', async () => {
      const w = await createWorld(db); const admin = await adminOf(w.org.id); const op = await operator();
      const dev = await device(w.org.id, (admin as { vistaUserId: string }).vistaUserId);
      expect(await code(support.create(admin, dev, { ...body, category: 'WARRANTY_FRAUD' }))).toBe(400);
      expect(await code(support.create(admin, dev, { ...body, description: '' }))).toBe(400);
      expect(await code(support.create(admin, dev, { ...body, title: 'x'.repeat(161) }))).toBe(400);
      expect(await code(support.create(admin, randomUUID(), body))).toBe(404);
      const clean = await support.create(admin, dev, { ...body, description: 'a\u0000b\u0007c' });
      expect(clean.description).toBe('abc');                                                                         // control characters stripped
      for (let i = 0; i < 8; i++) await support.create(admin, dev, body);                                            // 9 so far
      expect(await code(support.create(admin, dev, body))).toBe('ok');                                               // 10th allowed
      expect(await code(support.create(admin, dev, body))).toBe(429);                                                // 11th refused
      const page = await support.listForOrganization(admin, w.org.id, { page: 1, pageSize: 4 });
      expect(page.items.length).toBe(4); expect(page.total).toBe(10);
      expect(await code(support.setWarranty(admin, dev, { status: 'ACTIVE' }))).toBe(403);                           // school admin cannot self-declare coverage
      expect(await code(support.setWarranty(op, dev, { status: 'LIFETIME' }))).toBe(400);
      expect(await code(support.setWarranty(op, dev, { status: 'ACTIVE', validFrom: '2026-02-01', validUntil: '2026-01-01' }))).toBe(400);
      const w2 = await support.setWarranty(op, dev, { status: 'ACTIVE', provider: 'Supplier X', reference: 'PO-1', validFrom: '2026-01-01', validUntil: '2027-01-01' });
      expect(w2.status).toBe('ACTIVE'); expect(w2.verified).toBe(true);
      expect((await support.warranty(admin, dev)).status).toBe('ACTIVE');
      expect((await support.setWarranty(op, dev, { status: 'UNKNOWN' })).status).toBe('UNKNOWN');
    });
  });

  describe('ask instructor', () => {
    async function scene(x: World) {
      const student = await createStudent(db, x);
      const room = x.room;
      await joinClassroom(db, student, room.id);
      await db.learning_enrollments.create({ data: { course_id: x.course.id, learner_user_id: student.user.id, classroom_id: room.id, offering_id: x.offering.id } });
      const permission = await db.permissions.upsert({ where: { code: 'learning.delivery.manage' }, create: { code: 'learning.delivery.manage' }, update: {} });
      const trole = await db.roles.create({ data: { code: `teacher-${randomUUID().slice(0, 8)}`, name: 'Teacher', scope: 'organization' } });
      await db.role_permissions.create({ data: { role_id: trole.id, permission_id: permission.id } });
      const t = await db.users.create({ data: { full_name: 'Teacher', signup_method: 'admin_created', status: 'active' } });
      const tm = await db.memberships.create({ data: { user_id: t.id, organization_id: x.org.id, role_id: trole.id, status: 'active' } });
      await db.learning_classroom_members.create({ data: { classroom_id: room.id, user_id: t.id, membership_id: tm.id, classroom_role: 'teacher', status: 'active' } });
      const asStudent = user(student.user.id, [{ id: student.membership.id, organizationId: x.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }]);
      return { student, room, asStudent, teacher: user(t.id, [{ id: tm.id, organizationId: x.org.id, roleCode: 'teacher', status: 'active', permissions: ['learning.delivery.manage'] }]) };
    }
    const ask = { title: 'Why does my loop stop?', body: 'I wrote while True but the arm halts.', lessonRef: 'lesson-2' };

    it('full flow: ask -> instructor reply -> student sees it -> follow-up -> resolve; isolation between students, classrooms and schools', async () => {
      const w = await createWorld(db), other = await createWorld(db);
      const s = await scene(w), s2 = await scene(other);
      const q = await questions.ask(s.asStudent, s.room.id, ask);
      expect(q.status).toBe('OPEN'); expect(q.messages.length).toBe(1);
      expect((await questions.listForClassroom(s.teacher, s.room.id, {})).items.map((i) => i.id)).toContain(q.id);
      const replied = await questions.reply(s.teacher, q.id, 'Check the loop exit condition.');
      expect(replied.status).toBe('ANSWERED');
      const mine = await questions.listMine(s.asStudent, {});
      expect(mine.awaitingReply).toBe(1); expect(mine.items[0].awaitingStudent).toBe(true);                          // in-app notification source
      expect((await questions.getMine(s.asStudent, q.id)).messages.map((m) => m.authorRole)).toEqual(['student', 'instructor']);
      expect((await questions.followUp(s.asStudent, q.id, 'Thanks, one more thing')).status).toBe('OPEN');
      await questions.reply(s.teacher, q.id, 'Sure.');
      expect((await questions.resolveMine(s.asStudent, q.id)).status).toBe('RESOLVED');
      expect(await code(questions.reply(s.teacher, q.id, 'late'))).toBe(409);
      expect((await questions.followUp(s.asStudent, q.id, 'Reopening')).status).toBe('OPEN');                         // student can reopen
      // isolation
      const peer = await createStudent(db, w); await joinClassroom(db, peer, s.room.id);
      await db.learning_enrollments.create({ data: { course_id: w.course.id, learner_user_id: peer.user.id, classroom_id: s.room.id, offering_id: w.offering.id } });
      const asPeer = user(peer.user.id, [{ id: peer.membership.id, organizationId: w.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }]);
      expect(await code(questions.getMine(asPeer, q.id))).toBe(404);                                                  // no cross-student private reads
      expect(await code(questions.followUp(asPeer, q.id, 'x'))).toBe(404);
      expect(await code(questions.getForInstructor(asPeer, q.id))).toBe(404);                                         // a student is not an instructor
      expect(await code(questions.listForClassroom(asPeer, s.room.id, {}))).toBe(404);
      expect(await code(questions.getForInstructor(s2.teacher, q.id))).toBe(404);                                     // another school's teacher
      expect(await code(questions.listForClassroom(s2.teacher, s.room.id, {}))).toBe(404);
      expect(await code(questions.ask(s2.asStudent, s.room.id, ask))).toBe(404);                                      // cannot ask in a classroom they are not enrolled in
      const otherRoom = await createClassroom(db, w.org.id, w.offering.id, `b-${w.suffix}`);
      expect(await code(questions.listForClassroom(s.teacher, otherRoom.id, {}))).toBe(404);                          // teacher of room A cannot read room B
    });

    it('revoked or expired membership is denied; unenrolled and non-student cannot ask; validation and rate limits hold', async () => {
      const w = await createWorld(db); const s = await scene(w);
      const q = await questions.ask(s.asStudent, s.room.id, ask);
      expect(await code(questions.ask(s.asStudent, s.room.id, { ...ask, body: '' }))).toBe(400);
      expect(await code(questions.ask(s.asStudent, s.room.id, { ...ask, title: 'ab' }))).toBe(400);
      const injected = await questions.ask(s.asStudent, s.room.id, { ...ask, body: '<img src=x onerror=alert(1)>\u0000' });
      expect(injected.messages[0].body).toBe('<img src=x onerror=alert(1)>');                                        // stored as text; the web client renders it escaped
      await db.memberships.update({ where: { id: s.student.membership.id }, data: { starts_at: new Date(Date.now() - 2 * 86_400_000), ends_at: new Date(Date.now() - 1000) } });
      expect(await code(questions.getMine(s.asStudent, q.id))).toBe(404);
      expect(await code(questions.ask(s.asStudent, s.room.id, ask))).toBe(404);
      expect((await questions.listMine(s.asStudent, {})).items.length).toBe(0);
      await db.memberships.update({ where: { id: s.student.membership.id }, data: { ends_at: null, status: 'revoked' } });
      expect(await code(questions.getMine(s.asStudent, q.id))).toBe(404);
      await db.memberships.update({ where: { id: s.student.membership.id }, data: { status: 'active' } });
      expect(await code(questions.getMine(s.asStudent, q.id))).toBe('ok');                                           // preserved history is readable again once access is valid
      const dropped = await createStudent(db, w); await joinClassroom(db, dropped, s.room.id);                       // member but NOT enrolled
      const asDropped = user(dropped.user.id, [{ id: dropped.membership.id, organizationId: w.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }]);
      expect(await code(questions.ask(asDropped, s.room.id, ask))).toBe(404);
      for (let i = 0; i < 8; i++) await questions.ask(s.asStudent, s.room.id, ask);                                  // 10 total so far
      expect(await code(questions.ask(s.asStudent, s.room.id, ask))).toBe(429);
    });
  });
});
