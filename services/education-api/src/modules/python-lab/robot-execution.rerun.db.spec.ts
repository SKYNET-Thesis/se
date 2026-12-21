import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { planSha256, RobotExecutionService } from './robot-execution.service';
import { createSubmissionWithSimulation } from './robot-execution-seed';

/** Real PostgreSQL: needs migration AA (python_robot_executions) on the disposable database; skipped without it. */
describeDb('real PostgreSQL: running an approved program again (migration AE)', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let service: RobotExecutionService;
  let present = false;

  beforeAll(async () => {
    await db.$connect();
    present = (await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.python_robot_executions') IS NOT NULL AS ok`)[0]!.ok;
    if (process.env.CI && !present) throw new Error('CI must bootstrap migration AA (python_robot_executions): these tests may not pass by doing nothing');
    // AE is not registered in the release manifest yet, so the bootstrap does not apply it: apply its (additive, idempotent) statements to this disposable database
    if (present) {
      const sql = readFileSync(join(__dirname, '../../../../../database/migrations/20261222_ae_robot_execution_rerun.sql'), 'utf8');
      for (const statement of sql.split('\n').filter((line) => /^(ALTER TABLE|CREATE( UNIQUE)? INDEX) /.test(line))) await db.$executeRawUnsafe(statement);
    }
    service = new RobotExecutionService(db as never, new LearningScopeService(db as never));
    process.env.ROBOT_EXECUTION_ENABLED = 'true';
  });
  afterAll(async () => { delete process.env.ROBOT_EXECUTION_ENABLED; await db.$disconnect(); });

  const user = (id: string) => ({ authUserId: 'a', vistaUserId: id, email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [] }) as never;
  const STEPS = [{ op: 'home' }, { op: 'move_joint', joint: 'shoulder_pan', degrees: 30, duration_s: 2 }];

  async function world() {
    const x = await createWorld(db);
    const student = await createStudent(db, x);
    await joinClassroom(db, student, x.room.id);
    const permission = await db.permissions.upsert({ where: { code: 'education.lab_session.manage' }, create: { code: 'education.lab_session.manage' }, update: {} });
    const role = await db.roles.create({ data: { code: `lab-i-${randomUUID().slice(0, 8)}`, name: 'Lab instructor', scope: 'organization' } });
    await db.role_permissions.create({ data: { role_id: role.id, permission_id: permission.id } });
    const teacher = await db.users.create({ data: { full_name: 'T', signup_method: 'admin_created', status: 'active' } });
    const membership = await db.memberships.create({ data: { user_id: teacher.id, organization_id: x.org.id, role_id: role.id, status: 'active' } });
    await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: teacher.id, membership_id: membership.id, classroom_role: 'teacher', status: 'active' } });
    const robot = await db.robots.create({ data: { name: 'R', serial_no: `EX-${randomUUID().slice(0, 8)}`, model_name: 'SO-101' } });
    await db.org_entitlements.create({ data: { organization_id: x.org.id, resource_type: 'robot', robot_id: robot.id } });
    await db.learning_classroom_robot_allocations.create({ data: { classroom_id: x.room.id, robot_id: robot.id, created_by_user_id: teacher.id } });
    const assignment = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, title: 'Py', constraints: { language: 'python' } } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: assignment.id, status: 'published' } });
    const attempt = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: delivery.id, learner_user_id: student.user.id, attempt_number: 1, status: 'submitted' } });
    const { submission } = await createSubmissionWithSimulation(db, { organizationId: x.org.id, learnerUserId: student.user.id, classroomId: x.room.id, assignmentId: assignment.id, attemptId: attempt.id, submittedProgram: { schemaVersion: 1, kind: 'so101_plan', planVersion: '1.0', steps: STEPS } });
    // SEC-1: a device claims only the robot it is bound to (robot_devices.robot_id). By default the test device is bound to this world's robot; pass null for an unbound one.
    const device = async (organizationId: string, robotId: string | null = robot.id) => {
      const [d] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,robot_id,created_by_user_id) VALUES(${organizationId}::uuid,${`edge-${randomUUID().slice(0, 6)}`},'edge_runtime','pending',${robotId}::uuid,${teacher.id}::uuid) RETURNING id`;
      return { id: d!.id, organizationId, name: 'edge', deviceKind: 'edge_runtime', robotId };
    };
    const session = async () => db.$executeRaw`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,state,expires_at) VALUES(${x.org.id}::uuid,${x.room.id}::uuid,${robot.id}::uuid,${teacher.id}::uuid,'active',now()+interval '1 hour')`;
    return { x, robot, submission, teacher: user(teacher.id), student: user(student.user.id), stranger: user(randomUUID()), device, session };
  }

  const done = { state: 'COMPLETED', stepsDone: 2, engine: 'fake-follower', physical: false };

  const operator = (id: string, organizationId: string, permissions = ['robot.control']) => ({ vistaUserId: id, memberships: [{ organizationId, status: 'active', roleCode: 'instructor', permissions }] }) as never;
  const rows = (submissionId: string) => db.$queryRaw<Array<{ id: string; state: string; rerun_of: string | null; plan_sha256: string }>>`SELECT id, state, rerun_of, plan_sha256 FROM public.python_robot_executions WHERE submission_id=${submissionId}::uuid ORDER BY created_at`;
  const code = (value: string) => ({ response: { code: value } });

  async function ran(state = 'COMPLETED') {
    const w = await world(); await w.session();
    const approved = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id });
    const device = await w.device(w.x.org.id);
    await service.claim(device, approved.id);
    await service.result(device, approved.id, { ...done, state });
    const who = operator((w.teacher as { vistaUserId: string }).vistaUserId, w.x.org.id);
    return { ...w, approved, station: device, newStation: w.device, who };
  }

  it('a plain approval runs once: no grant, no rerun', async () => {
    if (!present) return;
    const w = await ran();
    await expect(service.rerun(w.station, w.who, w.approved.id)).rejects.toMatchObject(code('RERUN_NOT_GRANTED'));
    expect(await rows(w.submission.id)).toHaveLength(1);
  });

  it('with a grant each run is a new execution and the earlier ones never change', async () => {
    if (!present) return;
    const w = await ran('FAILED');
    await expect(service.setRerunGrant(w.student, w.approved.id, true)).rejects.toBeDefined();
    await service.setRerunGrant(w.teacher, w.approved.id, true);
    const grades = () => db.learning_submissions.findUnique({ where: { id: w.submission.id } });
    const before = await grades();
    const [first, twice] = await Promise.all([service.rerun(w.station, w.who, w.approved.id), service.rerun(w.station, w.who, w.approved.id)]);
    expect(twice.id).toBe(first.id);                                    // double click: one queued run
    expect(first.id).not.toBe(w.approved.id);
    expect(await service.pending(w.station)).toHaveLength(1);
    await service.claim(w.station, first.id);
    await expect(service.rerun(w.station, w.who, w.approved.id)).rejects.toMatchObject(code('ROBOT_BUSY'));
    await service.result(w.station, first.id, done);
    const second = await service.rerun(w.station, w.who, first.id);       // from any run of the chain
    const all = await rows(w.submission.id);
    expect(all.map((r) => r.state)).toEqual(['FAILED', 'COMPLETED', 'APPROVED']);
    expect(new Set(all.map((r) => r.plan_sha256)).size).toBe(1);
    expect(all[2]).toMatchObject({ id: second.id, rerun_of: w.approved.id });
    expect(await grades()).toEqual(before);
    const view = await service.labSession(w.station, w.who);
    expect(view.executions).toEqual(expect.arrayContaining([expect.objectContaining({ id: w.approved.id, runCount: 2, rerunAllowed: false, rerunBlockedReason: 'ALREADY_APPROVED' })]));
  });

  it('refuses another school, a missing permission, a withdrawn grant, an Instructor stop and an ended session', async () => {
    if (!present) return;
    const w = await ran();
    await service.setRerunGrant(w.teacher, w.approved.id, true);
    const foreign = await createWorld(db);
    await expect(service.rerun(await w.newStation(foreign.org.id), operator(randomUUID(), foreign.org.id), w.approved.id)).rejects.toBeDefined();
    await expect(service.rerun(w.station, operator((w.teacher as { vistaUserId: string }).vistaUserId, w.x.org.id, []), w.approved.id)).rejects.toMatchObject(code('OPERATOR_NOT_AUTHORIZED'));
    const queued = await service.rerun(w.station, w.who, w.approved.id);
    await service.setRerunGrant(w.teacher, w.approved.id, false);        // withdrawing also cancels what is queued
    await expect(service.claim(w.station, queued.id)).rejects.toMatchObject(code('NOT_CLAIMABLE'));
    await expect(service.rerun(w.station, w.who, w.approved.id)).rejects.toMatchObject(code('RERUN_NOT_GRANTED'));
    await service.setRerunGrant(w.teacher, w.approved.id, true);
    const again = await service.rerun(w.station, w.who, w.approved.id);
    await service.stop(w.teacher, again.id);
    await expect(service.rerun(w.station, w.who, w.approved.id)).rejects.toMatchObject(code('RERUN_NOT_GRANTED'));
    await service.setRerunGrant(w.teacher, w.approved.id, true);
    await db.$executeRaw`UPDATE public.classroom_lab_sessions SET state='released', ended_at=now() WHERE robot_id=${w.robot.id}::uuid`;
    await expect(service.rerun(w.station, w.who, w.approved.id)).rejects.toMatchObject(code('LAB_SESSION_REQUIRED'));
    await expect(service.setRerunGrant(w.teacher, w.approved.id, true)).rejects.toMatchObject(code('LAB_SESSION_REQUIRED'));
    await w.session();                                                   // a new session does not revive an old approval
    await expect(service.rerun(w.station, w.who, w.approved.id)).rejects.toMatchObject(code('LAB_SESSION_REQUIRED'));
  });
});
