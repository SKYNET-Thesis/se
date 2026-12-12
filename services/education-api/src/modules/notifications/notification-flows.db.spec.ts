import { randomUUID } from 'node:crypto';
import { SchoolAiModelService } from '../education-admin/school-ai-model.service';
import { findCatalogModel } from '../education-admin/ai-model-catalog';
import { DeviceProvisioningService } from '../devices/device-provisioning.service';
import { AssessmentService } from '../learning/assessment.service';
import { AssignmentConfigService } from '../learning/assignment-config.service';
import { createDb, createStudent, createSystemAdmin, createWorld, describeDb, joinClassroom, type Db, type World } from '../learning/db-test-support';
import { EnrollmentDeliveryService } from '../learning/enrollment-delivery.service';
import { LearningScopeService } from '../learning/learning-scope.service';
import { LearningService } from '../learning/learning.service';
import { ProgrammingService } from '../learning/programming.service';
import { ProgressionService } from '../learning/progression.service';
import { NotificationEvents } from './notification-events.service';
import { NotificationSweeper } from './notification-sweeper.service';
import { NotificationsService } from './notifications.service';

const PIN = findCatalogModel('evo1-so101')!.checksumSha256;
const program = { schemaVersion: 1, kind: 'robot_program', steps: [{ type: 'wait', durationMs: 100 }] };

/** The REAL domain services (not hand-called emitters) on real PostgreSQL: each transition must leave exactly the right notification for exactly the right people. */
describeDb('real PostgreSQL notification flows through the real domain services', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let present = false; let notifications: NotificationsService; let events: NotificationEvents; let sweeper: NotificationSweeper;
  let learning: LearningService; let programming: ProgrammingService; let assessment: AssessmentService; let config: AssignmentConfigService; let enrollments: EnrollmentDeliveryService;
  const build = () => {
    const scope = new LearningScopeService(db as never); notifications = new NotificationsService(db as never); events = new NotificationEvents(db as never, notifications); sweeper = new NotificationSweeper(db as never, notifications, events);
    enrollments = new EnrollmentDeliveryService(db as never);
    learning = new LearningService(db as never, scope, new ProgressionService(db as never, scope), enrollments, events);
    programming = new ProgrammingService(db as never, scope, undefined, undefined, undefined, events);
    assessment = new AssessmentService(db as never, scope, undefined, events); config = new AssignmentConfigService(db as never, scope);
  };
  beforeAll(async () => {
    await db.$connect();
    present = (await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.notifications') IS NOT NULL AS ok`)[0]!.ok;
    if (process.env.CI && !present) throw new Error('CI must apply migration AC (notifications)');
    process.env.DEVICE_PROVISIONING_ENABLED = 'true'; process.env.DEVICE_TOKEN_SECRET = 'notification-flow-test-secret-0123456789abcdef'; build();
  });
  afterAll(async () => { delete process.env.DEVICE_PROVISIONING_ENABLED; delete process.env.DEVICE_TOKEN_SECRET; await db.$disconnect(); });

  type Row = { event_type: string; severity: string; title: string; message: string; action_url: string | null; read_at: Date | null; organization_id: string; metadata: Record<string, unknown> };
  const mine = (id: string) => db.$queryRaw<Row[]>`SELECT event_type, severity, title, message, action_url, read_at, organization_id, metadata FROM public.notifications WHERE recipient_user_id=${id}::uuid ORDER BY created_at, id`;
  const settle = async (id: string, count: number) => { for (let i = 0; i < 60; i++) { const rows = await mine(id); if (rows.length >= count) return rows; await new Promise((r) => setTimeout(r, 50)); } return mine(id); };
  const quiet = () => new Promise((r) => setTimeout(r, 400));
  const caller = (id: string, org: string, role: string, permissions: string[]) => ({ authUserId: 'a', vistaUserId: id, email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [{ id: 'm', organizationId: org, roleCode: role, status: 'active', permissions }] }) as never;
  async function staff(x: World, code: string) {
    const user = await db.users.create({ data: { full_name: `${code} person`, signup_method: 'admin_created', status: 'active' } });
    const role = (await db.roles.findFirst({ where: { code, scope: 'organization' } })) ?? await db.roles.create({ data: { code, name: code, scope: 'organization' } });
    const membership = await db.memberships.create({ data: { user_id: user.id, organization_id: x.org.id, role_id: role.id, status: 'active' } });
    return { user, membership };
  }

  async function school() {
    const x = await createWorld(db); const admin = await createSystemAdmin(db);
    const teacher = await staff(x, 'instructor'); await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: teacher.user.id, membership_id: teacher.membership.id, classroom_role: 'teacher', status: 'active' } });
    const head = await staff(x, 'school_admin');
    const s = await createStudent(db, x); await joinClassroom(db, s, x.room.id); await enrollments.synchronizeClassroom(x.room.id);
    const student = caller(s.user.id, x.org.id, 'student', ['learning.work.write']);
    const assignment = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, title: 'Gripper', instructions: 'Do it', allowed_blocks: ['wait'], constraints: { kind: 'symbolic_program' }, grading_method: 'manual' } as never });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: assignment.id, status: 'draft' } });
    return { x, admin, teacher, head, s, student, assignment, delivery };
  }

  it('Student + Instructor: assignment published, submission received/new, grade published with feedback; right people, right organization, once, read state per person', async () => {
    if (!present) return;
    const w = await school(); const org = w.x.org.id; const stranger = await school();
    await learning.publishAssignment(w.admin, w.x.room.id, w.assignment.id);
    const a = await settle(w.s.user.id, 1);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ event_type: 'assignment.assigned', severity: 'info', organization_id: org, action_url: `/my-learning/${w.delivery.id}`, read_at: null });
    expect(a[0]!.message).toContain('Gripper');
    await learning.publishAssignment(w.admin, w.x.room.id, w.assignment.id);        // republishing an already published delivery announces nothing
    await quiet(); expect(await mine(w.s.user.id)).toHaveLength(1);
    expect(await mine(w.teacher.user.id)).toHaveLength(0); expect(await mine(w.head.user.id)).toHaveLength(0); expect(await mine(stranger.s.user.id)).toHaveLength(0);

    const attempt = await learning.startAttempt(w.student, w.delivery.id) as { id: string };
    const created = await programming.createProgram(w.student, attempt.id, { title: 'P', workspaceJson: { blocks: [] }, robotProgram: program });
    const version = await programming.createVersion(w.student, created.id, { changeSummary: 'v' });
    const submission = await programming.submit(w.student, attempt.id, { programVersionId: version.id }) as { id: string };
    const s = await settle(w.s.user.id, 2);
    expect(s[1]).toMatchObject({ event_type: 'submission.received', severity: 'success', organization_id: org, action_url: `/my-learning/${w.delivery.id}` });
    const t = await settle(w.teacher.user.id, 1);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ event_type: 'submission.new', severity: 'info', organization_id: org, action_url: `/teacher/classes/${w.x.room.id}/submissions/${submission.id}` });
    await quiet(); expect(await mine(w.head.user.id)).toHaveLength(0); expect(await mine(stranger.teacher.user.id)).toHaveLength(0);

    const [c1, c2] = (await config.replaceRubric(w.admin, w.x.room.id, w.assignment.id, { criteria: [{ title: 'Sequence', maxPoints: 6 }, { title: 'Safety', maxPoints: 4 }] } as never)).criteria;
    await assessment.assess(w.admin, submission.id, { overallFeedback: 'Clean sequence.', scores: [{ criterionId: c1.id, awardedPoints: 5 }, { criterionId: c2.id, awardedPoints: 4 }] } as never);
    await quiet(); expect(await mine(w.s.user.id)).toHaveLength(2);                 // grading is invisible, and so is its notification, until release
    await assessment.releaseSubmission(w.admin, submission.id);
    const g = await settle(w.s.user.id, 4);
    expect(g.slice(2).map((n) => [n.event_type, n.severity, n.organization_id, n.action_url])).toEqual([['grade.published', 'success', org, `/my-learning/${w.delivery.id}`], ['feedback.available', 'info', org, `/my-learning/${w.delivery.id}`]]);
    expect(g[2]!.message).toContain('9 / 10');
    await quiet(); expect(await mine(w.s.user.id)).toHaveLength(4);

    // the API view: own rows only, unread count, read one, read all
    const list = await notifications.list(w.student, {});
    expect(list.items).toHaveLength(4); expect(list.unreadCount).toBe(4);
    expect(list.items.every((n) => n.organizationId === org)).toBe(true);
    await notifications.markRead(w.student, list.items[0]!.id);
    expect((await notifications.list(w.student, {})).unreadCount).toBe(3);
    expect((await notifications.list(caller(w.teacher.user.id, org, 'instructor', []), {})).unreadCount).toBe(1);   // the instructor's own state is untouched
    expect(await notifications.list(caller(stranger.s.user.id, stranger.x.org.id, 'student', []), {})).toMatchObject({ items: [], unreadCount: 0 });
  });

  it('Student: deadline warning and overdue (sweeper, once each); Instructor: pending grading (sweeper, once per day)', async () => {
    if (!present) return;
    const w = await school(); const org = w.x.org.id;
    await db.learning_classroom_assignments.update({ where: { id: w.delivery.id }, data: { status: 'published', due_at: new Date(Date.now() + 20 * 3600_000) } });
    await sweeper.deadlines(); await sweeper.deadlines();
    const soon = await mine(w.s.user.id);
    expect(soon.map((n) => [n.event_type, n.severity, n.organization_id, n.action_url])).toEqual([['assignment.deadline_soon', 'warning', org, `/my-learning/${w.delivery.id}`]]);
    await db.learning_classroom_assignments.update({ where: { id: w.delivery.id }, data: { due_at: new Date(Date.now() - 3600_000) } });
    await sweeper.deadlines(); await sweeper.deadlines();
    expect((await mine(w.s.user.id)).map((n) => n.event_type)).toEqual(['assignment.deadline_soon', 'assignment.overdue']);
    expect((await mine(w.s.user.id))[1]!.severity).toBe('warning');
    // a student who already submitted is not nagged
    const done = await createStudent(db, w.x); await joinClassroom(db, done, w.x.room.id);
    await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: w.delivery.id, learner_user_id: done.user.id, attempt_number: 1, status: 'submitted', submitted_at: new Date(Date.now() - 3 * 24 * 3600_000) } });
    await sweeper.deadlines(); expect(await mine(done.user.id)).toHaveLength(0);
    await sweeper.pendingGrading(); await sweeper.pendingGrading();
    const pending = await mine(w.teacher.user.id);
    expect(pending).toHaveLength(1); expect(pending[0]).toMatchObject({ event_type: 'submission.pending_grading', severity: 'warning', organization_id: org });
    expect(pending[0]!.action_url).toBe(`/teacher/submissions?classroomId=${w.x.room.id}`);
  });

  it('School admin: members registered and access changed (sweeper), device registered (real service), AI model registered / failed / activated (real service); once each, only admins of that school', async () => {
    if (!present) return;
    const w = await school(); const org = w.x.org.id; const other = await school();
    const newcomer = await staff(w.x, 'instructor'); const foreign = await staff(other.x, 'instructor');
    await sweeper.members(); await sweeper.members();
    const heard = async () => (await mine(w.head.user.id)).filter((n) => n.event_type.startsWith('member.'));
    const joined = (await heard()).filter((n) => n.event_type === 'member.registered');
    expect(joined.filter((n) => n.message.includes('instructor person'))).toHaveLength(2);          // the classroom teacher and the newcomer, each announced once even though swept twice
    expect(joined[0]).toMatchObject({ severity: 'info', action_url: '/school/users', organization_id: org });
    expect((await mine(other.head.user.id)).filter((n) => n.organization_id === org)).toHaveLength(0);   // another school's admin hears nothing about this school
    const baseline = (await heard()).length;

    // ordinary updates are NOT access changes: touching the row, rewriting the same values, unrelated columns
    await db.$executeRaw`UPDATE public.memberships SET updated_at=now()+interval '1 hour' WHERE id=${newcomer.membership.id}::uuid`;
    await db.$executeRaw`UPDATE public.memberships SET status='active', role_id=role_id WHERE id=${newcomer.membership.id}::uuid`;
    await db.$executeRaw`UPDATE public.memberships SET created_at=created_at - interval '2 days' WHERE id=${newcomer.membership.id}::uuid`;
    await sweeper.members(); await sweeper.members();
    expect(await heard()).toHaveLength(baseline);

    // suspension and reactivation through the real service: one notification each, in order, no duplicates
    const profile = new (await import('../education-admin/school-profile.service')).SchoolProfileService(db as never, new LearningScopeService(db as never), undefined as never);
    const manager = caller(w.head.user.id, org, 'school_admin', ['education.members.provision']);
    await profile.setMemberStatus(manager, org, newcomer.user.id, 'suspended');
    await sweeper.members(); await sweeper.members();
    let changes = (await heard()).filter((n) => n.event_type === 'member.access_changed');
    expect(changes).toHaveLength(1); expect(changes[0]).toMatchObject({ severity: 'warning', action_url: '/school/users', organization_id: org }); expect(changes[0]!.message).toContain('now suspended');
    await profile.setMemberStatus(manager, org, newcomer.user.id, 'active');
    await sweeper.members(); await sweeper.members();
    changes = (await heard()).filter((n) => n.event_type === 'member.access_changed');
    expect(changes.map((n) => n.message.includes('reactivated'))).toContain(true); expect(changes).toHaveLength(2);
    await profile.setMemberStatus(manager, org, newcomer.user.id, 'suspended');                   // the same transition again is a new event, not a duplicate of the first
    await sweeper.members();
    expect((await heard()).filter((n) => n.event_type === 'member.access_changed')).toHaveLength(3);

    // a role change (no domain service changes roles in this codebase: detected from the data) and a change to the role's permissions
    const teachingAssistant = (await db.roles.findFirst({ where: { code: 'teaching_assistant', scope: 'organization' } })) ?? await db.roles.create({ data: { code: 'teaching_assistant', name: 'TA', scope: 'organization' } });
    await db.memberships.update({ where: { id: newcomer.membership.id }, data: { role_id: teachingAssistant.id } });
    await sweeper.members(); await sweeper.members();
    const roleChange = (await heard()).filter((n) => n.event_type === 'member.access_changed' && n.message.includes('role changed'));
    expect(roleChange).toHaveLength(1); expect(roleChange[0]!.message).toContain('from instructor to teaching assistant');
    const perm = await db.permissions.upsert({ where: { code: `education.test.${randomUUID().slice(0, 6)}` }, create: { code: `education.test.${randomUUID().slice(0, 6)}` }, update: {} });
    await db.role_permissions.create({ data: { role_id: teachingAssistant.id, permission_id: perm.id } });
    await sweeper.members(); await sweeper.members();
    expect((await heard()).filter((n) => n.message.includes('permissions of the role changed')).length).toBeGreaterThanOrEqual(1);   // possibly one per holder of that shared role
    // the other school: its own staff member was announced to its own admin only, and none of the above reached it
    expect((await mine(other.head.user.id)).filter((n) => n.organization_id === org)).toHaveLength(0);
    expect((await mine(other.head.user.id)).filter((n) => n.event_type === 'member.registered' && n.message.includes('instructor person'))).toHaveLength(2);
    expect(foreign.user.id).toBeTruthy();
    // a change nobody else could hear: the member themself is never told about their own change
    expect((await mine(newcomer.user.id)).filter((n) => n.event_type.startsWith('member.'))).toHaveLength(0);

    const adminUser = caller(w.head.user.id, org, 'school_admin', ['org.devices.manage', 'education.ai_model.manage', 'education.ai_model.view']);
    (adminUser as { systemPermissions: string[] }).systemPermissions = ['org.manage'];
    const devices = new DeviceProvisioningService(db as never, events);
    const registered = await devices.register(adminUser, org, { name: `Lab PC ${randomUUID().slice(0, 4)}`, deviceKind: 'edge_runtime' } as never);
    const device = (await settle(w.head.user.id, (await heard()).length + 1)).filter((n) => n.event_type === 'device.registered');
    expect(device).toHaveLength(1); expect(device[0]).toMatchObject({ severity: 'info', action_url: '/school/devices', organization_id: org });
    expect((registered as { device: { id: string } }).device.id).toBeTruthy();
    expect((await mine(other.head.user.id)).filter((n) => n.organization_id === org)).toHaveLength(0);

    await db.robots.create({ data: { serial_no: `AI-${org.slice(0, 8)}`, name: 'Rig', owner_organization_id: org } });
    const models = new SchoolAiModelService(db as never, events);
    const m = await models.register(adminUser, org, { catalogKey: 'evo1-so101', version: 'final-40k' } as never);
    await models.validate(adminUser, org, m.id, { artifactSha256: 'f'.repeat(64) } as never);          // wrong checksum: validation FAILED
    await models.validate(adminUser, org, m.id, { artifactSha256: PIN } as never);
    await models.activate(adminUser, org, m.id);
    let ai: Row[] = [];
    for (let i = 0; i < 60 && ai.length < 3; i++) { ai = (await mine(w.head.user.id)).filter((n) => n.event_type.startsWith('ai_model.')); await new Promise((r) => setTimeout(r, 50)); }
    expect(ai.map((n) => [n.event_type, n.severity]).sort()).toEqual([['ai_model.activated', 'success'], ['ai_model.activation_failed', 'error'], ['ai_model.registered', 'info']]);
    expect(ai.every((n) => n.action_url === '/school/ai-models' && n.organization_id === org)).toBe(true);
    expect(JSON.stringify(ai)).not.toMatch(/checksum|sha256|artifact/i);
    await quiet(); expect((await mine(other.head.user.id)).filter((n) => n.organization_id === org)).toHaveLength(0);
  });

  it('missing notification storage never breaks the domain operations; the endpoints say 503', async () => {
    if (!present) return;
    const w = await school();
    await db.$executeRaw`ALTER TABLE public.notifications RENAME TO notifications_off_for_test`;
    try {
      build();                                                                          // fresh service instances: no cached "table exists"
      await expect(learning.publishAssignment(w.admin, w.x.room.id, w.assignment.id)).resolves.toMatchObject({ status: 'published' });
      const attempt = await learning.startAttempt(w.student, w.delivery.id) as { id: string };
      const created = await programming.createProgram(w.student, attempt.id, { title: 'P', workspaceJson: { blocks: [] }, robotProgram: program });
      const version = await programming.createVersion(w.student, created.id, { changeSummary: 'v' });
      await expect(programming.submit(w.student, attempt.id, { programVersionId: version.id })).resolves.toBeTruthy();
      await expect(notifications.list(w.student, {})).rejects.toMatchObject({ response: { code: 'NOTIFICATIONS_NOT_AVAILABLE' } });
      await sweeper.runOnce();                                                          // the sweeper is silent too
    } finally { await db.$executeRaw`ALTER TABLE public.notifications_off_for_test RENAME TO notifications`; build(); }
  });
});
