import { createHash, randomUUID } from 'node:crypto';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { CodingStudioService } from './coding-studio.service';
import { NotificationEvents } from '../notifications/notification-events.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RobotExecutionService } from './robot-execution.service';
import { generatePythonFromBlockly } from './blockly-program';

/**
 * Coding Studio requests on real PostgreSQL (migration AD): Student -> MuJoCo simulation -> Instructor review -> Instructor approval -> Operator queue -> result.
 * No Course, Lesson or Assignment is created for any request below: the whole point of the feature is that none is needed.
 */
describeDb('real PostgreSQL Coding Studio notifications and review badge', () => {
  jest.setTimeout(180_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let requests: CodingStudioService;
  let executions: RobotExecutionService;
  let present = false; let events: NotificationEvents;

  beforeAll(async () => {
    await db.$connect();
    present = (await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.coding_studio_requests') IS NOT NULL AS ok`)[0]!.ok;
    if (process.env.CI && !present) throw new Error('CI must bootstrap migration AD (coding_studio_requests): these tests may not pass by doing nothing');
    const notifications = new NotificationsService(db as never); events = new NotificationEvents(db as never, notifications);
    requests = new CodingStudioService(db as never, events);
    executions = new RobotExecutionService(db as never, new LearningScopeService(db as never), events, requests);
    process.env.ROBOT_EXECUTION_ENABLED = 'true';
  });
  afterAll(async () => { delete process.env.ROBOT_EXECUTION_ENABLED; await db.$disconnect(); });

  const STEPS = [{ op: 'home' }, { op: 'move_joint', joint: 'shoulder_pan', degrees: 30, duration_s: 2 }, { op: 'wait', seconds: 1 }, { op: 'home' }];
  const PY = 'robot.home()\nrobot.move_joint("shoulder_pan", 30, 2)\nrobot.wait(1)\nrobot.home()\n';
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const BLOCKS = { blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', next: { block: { type: 'so101_home', next: { block: { type: 'so101_move_joint', fields: { JOINT: 'shoulder_pan', ANGLE: 30, SECONDS: 2 }, next: { block: { type: 'so101_wait', fields: { SECONDS: 1 }, next: { block: { type: 'so101_home' } } } } } } } } }] } };

  async function world() {
    const x = await createWorld(db);
    const permissions = await Promise.all(['learning.work.review', 'education.lab_session.manage'].map((code) => db.permissions.upsert({ where: { code }, create: { code }, update: {} })));
    const role = await db.roles.create({ data: { code: `cs-instr-${randomUUID().slice(0, 8)}`, name: 'Instructor', scope: 'organization' } });
    for (const p of permissions) await db.role_permissions.create({ data: { role_id: role.id, permission_id: p.id } });
    const teacherRow = async (classroomId = x.room.id, organizationId = x.org.id, name = 'Instructor') => {
      const user = await db.users.create({ data: { full_name: name, signup_method: 'admin_created', status: 'active' } });
      const membership = await db.memberships.create({ data: { user_id: user.id, organization_id: organizationId, role_id: role.id, status: 'active' } });
      await db.learning_classroom_members.create({ data: { classroom_id: classroomId, user_id: user.id, membership_id: membership.id, classroom_role: 'teacher', status: 'active' } });
      return { id: user.id, auth: { authUserId: 'a', vistaUserId: user.id, email: 't@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [] } as never };
    };
    const teacher = await teacherRow();
    const student = async () => {
      const s = await createStudent(db, x);
      await joinClassroom(db, s, x.room.id);
      return { id: s.user.id, auth: { authUserId: 'a', vistaUserId: s.user.id, email: 's@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [{ id: s.membership.id, organizationId: x.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }] } as never };
    };
    const robot = await db.robots.create({ data: { name: 'R', serial_no: `CS-${randomUUID().slice(0, 8)}`, model_name: 'SO-101' } });
    await db.org_entitlements.create({ data: { organization_id: x.org.id, resource_type: 'robot', robot_id: robot.id } });
    await db.learning_classroom_robot_allocations.create({ data: { classroom_id: x.room.id, robot_id: robot.id, created_by_user_id: teacher.id } });
    const device = async () => {
      const [d] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,robot_id,created_by_user_id) VALUES(${x.org.id}::uuid,${`edge-${randomUUID().slice(0, 6)}`},'edge_runtime','pending',${robot.id}::uuid,${teacher.id}::uuid) RETURNING id`;
      return { id: d!.id, organizationId: x.org.id, name: 'edge', deviceKind: 'edge_runtime', robotId: robot.id } as never;
    };
    const startSession = (classroomId = x.room.id) => db.$executeRaw`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,state,expires_at) VALUES(${x.org.id}::uuid,${classroomId}::uuid,${robot.id}::uuid,${teacher.id}::uuid,'active',now()+interval '2 hours')`;
    return { x, teacher, teacherRow, student, robot, device, startSession };
  }
  type W = Awaited<ReturnType<typeof world>>;

  /** A simulation run as the Edge leaves it: the SERVER-stored job a request is built from. */
  async function job(w: W, studentId: string, o: { engine?: string; state?: string; ok?: boolean; source?: string; steps?: unknown[]; extra?: Record<string, unknown>; classroomId?: string | null } = {}) {
    const source = o.source ?? PY; const state = o.state ?? 'COMPLETED';
    const result = JSON.stringify({ simulation: { ok: o.ok ?? true, engine: o.engine ?? 'mujoco', steps: 4, duration_s: 6 }, evaluation: { verdict: 'PASS' }, ...(o.extra ?? {}) });
    const plan = JSON.stringify({ schema: 'vista.so101-plan', schemaVersion: '1.0', steps: o.steps ?? STEPS });
    const [j] = await db.$queryRaw<Array<{ id: string }>>`
      INSERT INTO public.python_lab_jobs(organization_id, learner_user_id, classroom_id, state, source_code, source_sha256, idempotency_key, plan, result, finished_at)
      VALUES (${w.x.org.id}::uuid, ${studentId}::uuid, ${o.classroomId === undefined ? null : o.classroomId}::uuid, ${state}, ${source}, ${sha(source)}, ${`cs-${randomUUID()}`}, ${plan}::jsonb, ${result}::jsonb,
              CASE WHEN ${state} IN ('COMPLETED','FAILED','CANCELLED','TIMED_OUT') THEN now() ELSE NULL END) RETURNING id::text AS id`;
    return j!.id;
  }
  const dto = (w: W, jobId: string, o: Record<string, unknown> = {}) => ({ jobId, sourceSha256: sha(PY), classroomId: w.x.room.id, title: 'Wave the arm', description: 'My own program', idempotencyKey: `k-${randomUUID()}`, ...o });
  const reason = (p: Promise<unknown>) => p.then(() => 'ok', (e) => (e as { response?: { code?: string } }).response?.code ?? String(e));


  type Row = { event_type: string; severity: string; title: string; message: string; action_url: string | null; read_at: Date | null; metadata: Record<string, unknown> };
  const inbox = (id: string) => db.$queryRaw<Row[]>`SELECT event_type, severity, title, message, action_url, read_at, metadata FROM public.notifications WHERE recipient_user_id=${id}::uuid ORDER BY created_at, event_type`;
  const settle = async (id: string, count: number) => { for (let i = 0; i < 80; i++) { const rows = await inbox(id); if (rows.length >= count) return rows; await new Promise((r) => setTimeout(r, 50)); } return inbox(id); };
  /** Requests made before an Instructor had to be named carry none: they stay reviewable by the class's reviewers, and nothing about them is widened. */
  const asLegacyRequest = (id: string) => db.$executeRawUnsafe('UPDATE public.coding_studio_requests SET instructor_user_id = NULL WHERE id = $1::uuid', id);
  const quiet = () => new Promise((r) => setTimeout(r, 400));
  const types = (rows: Row[]) => rows.map((r) => r.event_type);

  it('the whole life of a request tells the right people, once, with a link that opens that request', async () => {
    if (!present || !(await new NotificationsService(db as never).schemaReady())) return;
    const w = await world(); const s = await w.student(); const other = await w.teacherRow(w.x.room.id, w.x.org.id, 'Second instructor');

    // 1) With two Instructors in the class the Student must choose one (nothing is sent to "whoever"); only the CHOSEN Instructor is told, the Student is not
    expect(await requests.submit(s.auth, dto(w, await job(w, s.id))).catch((e: { response?: { code?: string } }) => e.response?.code)).toBe('INSTRUCTOR_REQUIRED');
    const sent = await requests.submit(s.auth, dto(w, await job(w, s.id), { instructorUserId: w.teacher.id })) as unknown as { id: string };
    const first = await settle(w.teacher.id, 1);
    expect(types(first)).toEqual(['coding.submitted']);
    await quiet(); expect(await inbox(other.id)).toEqual([]);
    expect(first[0]).toMatchObject({ severity: 'info', action_url: `/teacher/coding-studio/${sent.id}`, read_at: null, title: 'New Coding Studio request' });
    expect(first[0]!.message).toContain('Wave the arm'); expect(first[0]!.metadata).toMatchObject({ program: 'Wave the arm', student: 'Learner' });
    await quiet(); expect(await inbox(s.id)).toEqual([]);

    // a retry of the very same submission (same idempotency key) reports nothing new, and the same event is stored once even if emitted again
    events.codingSubmitted(sent.id); events.codingSubmitted(sent.id); await quiet();
    expect((await inbox(w.teacher.id)).length).toBe(1);

    // 2) saving a draft assessment tells the Student nothing; publishing tells exactly once, with the score, and links to THEIR request
    await requests.saveAssessment(w.teacher.auth, sent.id, { score: 90, feedback: 'Nice.' }); await quiet();
    expect(await inbox(s.id)).toEqual([]);
    await requests.publish(w.teacher.auth, sent.id, { score: 90, feedback: 'Nice.' });
    const published = await settle(s.id, 1);
    expect(types(published)).toEqual(['coding.reviewed']);
    expect(published[0]).toMatchObject({ severity: 'success', action_url: `/coding-requests/${sent.id}`, title: 'Feedback published' });
    expect(published[0]!.message).toContain('90 / 100'); expect(published[0]!.metadata).toMatchObject({ score: 90, maxScore: 100 });
    events.codingReviewed(sent.id); events.codingReviewed(sent.id); await quiet();
    expect((await inbox(s.id)).length).toBe(1);                                                              // no duplicate for the same decision

    // 3) approval for a robot run tells the Student (and the Instructor who did it); the link is the Student's page, never the Instructor's
    await w.startSession();
    const approved = await executions.approveCodingStudio(w.teacher.auth, sent.id, { robotId: w.robot.id }) as unknown as { id: string };
    const afterApproval = await settle(s.id, 2);
    expect(types(afterApproval)).toEqual(['coding.reviewed', 'execution.approved']);
    expect(afterApproval[1]).toMatchObject({ action_url: `/coding-requests/${sent.id}`, severity: 'success' });
    await executions.approveCodingStudio(w.teacher.auth, sent.id, { robotId: w.robot.id }); await quiet();   // double click: same waiting approval
    expect((await inbox(s.id)).length).toBe(2);

    // 4) the Operator's result reaches the Student AND the Instructors of the class, each once, each with their own link
    const device = await w.device();
    await executions.claim(device, approved.id);
    await executions.result(device, approved.id, { state: 'COMPLETED', stepsDone: 4, engine: 'fake-follower', physical: false });
    const studentRows = await settle(s.id, 3); expect(types(studentRows)).toEqual(['coding.reviewed', 'execution.approved', 'execution.completed']);
    expect(studentRows[2]).toMatchObject({ severity: 'success', action_url: `/coding-requests/${sent.id}` });
    const teacherRows = await settle(w.teacher.id, 3);
    expect(types(teacherRows)).toEqual(expect.arrayContaining(['coding.submitted', 'execution.approved', 'execution.completed']));
    expect(teacherRows.find((r) => r.event_type === 'execution.completed')!.action_url).toBe(`/teacher/coding-studio/${sent.id}`);
    const colleagueRows = types(await settle(other.id, 1));   // a colleague of the class hears the result, never the submission that was not theirs
    expect(colleagueRows).toContain('execution.completed'); expect(colleagueRows).not.toContain('coding.submitted');
    await executions.result(device, approved.id, { state: 'COMPLETED', stepsDone: 4, engine: 'fake-follower', physical: false }).catch(() => undefined); await quiet();
    expect((await inbox(s.id)).filter((r) => r.event_type === 'execution.completed').length).toBe(1);

    // a Student never gets a notification about somebody else's request
    const stranger = await w.student(); await quiet(); expect(await inbox(stranger.id)).toEqual([]);
  });

  it('request changes, reject, robot declined and a failed execution each tell the Student once', async () => {
    if (!present || !(await new NotificationsService(db as never).schemaReady())) return;
    const w = await world(); const s = await w.student();
    const a = await requests.submit(s.auth, dto(w, await job(w, s.id), { title: 'Needs work' })) as unknown as { id: string };
    await requests.requestChanges(w.teacher.auth, a.id, { feedback: 'Add a wait.' });
    const changes = await settle(s.id, 1);
    expect(changes[0]).toMatchObject({ event_type: 'coding.changes_requested', severity: 'warning', action_url: `/coding-requests/${a.id}` });

    // the corrected revision is a NEW request: the Instructor hears about it as a resubmission
    const b = await requests.submit(s.auth, dto(w, await job(w, s.id), { title: 'Needs work', previousRequestId: a.id })) as unknown as { id: string };
    const rows = await settle(w.teacher.id, 2); expect(types(rows)).toEqual(['coding.submitted', 'coding.submitted']);
    expect(rows[1]).toMatchObject({ title: 'Coding Studio request resubmitted', action_url: `/teacher/coding-studio/${b.id}` });
    await requests.reject(w.teacher.auth, b.id, { feedback: 'Not safe.' });
    expect(types(await settle(s.id, 2))).toEqual(['coding.changes_requested', 'coding.rejected']);

    // a robot demonstration the Instructor declines
    const c = await requests.submit(s.auth, dto(w, await job(w, s.id), { title: 'Third' })) as unknown as { id: string };
    await requests.publish(w.teacher.auth, c.id, { score: 70, feedback: 'OK.' }); await settle(s.id, 3);
    await w.startSession();
    await executions.rejectCodingStudio(w.teacher.auth, c.id, { robotId: w.robot.id });
    const declined = (await settle(s.id, 4)).filter((r) => r.event_type === 'execution.declined');
    expect(declined).toHaveLength(1); expect(declined[0]).toMatchObject({ severity: 'warning', action_url: `/coding-requests/${c.id}` });

    // a failed run
    const d = await requests.submit(s.auth, dto(w, await job(w, s.id), { title: 'Fourth' })) as unknown as { id: string };
    await requests.publish(w.teacher.auth, d.id, { score: 80, feedback: 'Fine.' });
    const exec = await executions.approveCodingStudio(w.teacher.auth, d.id, { robotId: w.robot.id }) as unknown as { id: string };
    const device = await w.device(); await executions.claim(device, exec.id);
    await executions.result(device, exec.id, { state: 'FAILED', stepsDone: 1, engine: 'fake-follower', physical: false, resultCode: 'ERROR' } as never);
    const failed = (await settle(s.id, 8)).filter((r) => r.event_type === 'execution.failed');
    expect(failed).toHaveLength(1); expect(failed[0]).toMatchObject({ severity: 'error', action_url: `/coding-requests/${d.id}` });
    expect((await settle(w.teacher.id, 1)).some((r) => r.event_type === 'execution.failed')).toBe(true);
  });

  it('the review badge counts only the newest revisions still waiting, only for people who may review them', async () => {
    if (!present) return;
    const w = await world(); const s = await w.student(); const outsiderWorld = await world();
    const count = async (auth: never) => (await requests.pendingReviewCount(auth)).pending;
    expect(await count(w.teacher.auth)).toBe(0);
    const a = await requests.submit(s.auth, dto(w, await job(w, s.id), { title: 'A' })) as unknown as { id: string };
    const b = await requests.submit(s.auth, dto(w, await job(w, s.id), { title: 'B' })) as unknown as { id: string };
    expect(await count(w.teacher.auth)).toBe(2);                                                              // a new submission raises it
    await requests.saveAssessment(w.teacher.auth, a.id, { score: 50, feedback: 'draft' });
    expect(await count(w.teacher.auth)).toBe(2);                                                              // a draft is still waiting
    await requests.publish(w.teacher.auth, a.id, { score: 50, feedback: 'done' });
    expect(await count(w.teacher.auth)).toBe(1);                                                              // publishing lowers it
    await requests.requestChanges(w.teacher.auth, b.id, { feedback: 'again' });
    expect(await count(w.teacher.auth)).toBe(0);                                                              // so does asking for changes
    const b2 = await requests.submit(s.auth, dto(w, await job(w, s.id), { title: 'B', previousRequestId: b.id })) as unknown as { id: string };
    await asLegacyRequest(b2.id);    // an old request with no named Instructor
    expect(await count(w.teacher.auth)).toBe(1);                                                              // the revision is one waiting request, not two
    const c = await requests.submit(s.auth, dto(w, await job(w, s.id), { title: 'C', instructorUserId: w.teacher.id })) as unknown as { id: string };
    const second = await w.teacherRow(w.x.room.id, w.x.org.id, 'Other');
    expect(await count(second.auth)).toBe(1);                                                                 // C is addressed to someone else: only the old, unnamed b2 is theirs to see
    expect(await count(outsiderWorld.teacher.auth)).toBe(0);                                                  // another school sees nothing
    await requests.reject(w.teacher.auth, c.id, { feedback: 'no' }); await requests.reject(w.teacher.auth, b2.id, { feedback: 'no' });
    expect(await count(w.teacher.auth)).toBe(0);
  });
});
