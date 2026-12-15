import { randomUUID } from 'node:crypto';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { planSha256, RobotExecutionService } from './robot-execution.service';
import { createSubmissionWithSimulation } from './robot-execution-seed';

/** Real PostgreSQL: needs migration AA (python_robot_executions) on the disposable database; skipped without it. */
describeDb('real PostgreSQL WF-03 robot execution', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let service: RobotExecutionService;
  let present = false;

  beforeAll(async () => {
    await db.$connect();
    present = (await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.python_robot_executions') IS NOT NULL AS ok`)[0]!.ok;
    if (process.env.CI && !present) throw new Error('CI must bootstrap migration AA (python_robot_executions): these tests may not pass by doing nothing');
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

  it('submit -> Instructor approval (needs a Lab Session) -> own-school device claims -> result visible to the student', async () => {
    if (!present) return;
    const w = await world();
    await expect(service.approve(w.teacher, w.submission.id, { robotId: w.robot.id })).rejects.toMatchObject({ response: { code: 'LAB_SESSION_REQUIRED' } });
    await w.session();
    await expect(service.approve(w.student, w.submission.id, { robotId: w.robot.id })).rejects.toBeDefined();   // submitting never lets a student start anything
    await expect(service.approve(w.stranger, w.submission.id, { robotId: w.robot.id })).rejects.toBeDefined();
    const approved = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id });
    expect(approved).toMatchObject({ state: 'APPROVED', physical: false });
    await expect(service.approve(w.teacher, w.submission.id, { robotId: w.robot.id })).rejects.toMatchObject({ response: { code: 'ALREADY_APPROVED' } });
    const foreign = await createWorld(db);
    const otherDevice = await w.device(foreign.org.id); const mine = await w.device(w.x.org.id);
    expect(await service.pending(otherDevice)).toEqual([]);
    await expect(service.claim(otherDevice, approved.id)).rejects.toBeDefined();
    const [waiting] = await service.pending(mine);
    expect(waiting!.planSha256).toBe(planSha256(waiting!.plan));
    expect(waiting!.context).toMatchObject({ assignmentTitle: 'Py', classroomName: expect.any(String), courseTitle: expect.any(String), studentName: expect.any(String), robot: { name: 'R' }, approvedBy: 'T', simulation: { state: 'COMPLETED', ok: true, engine: 'mujoco' } });   // the Desktop sees the MuJoCo run the submission was frozen with
    await service.claim(mine, approved.id);
    await expect(service.claim(mine, approved.id)).resolves.toMatchObject({ state: 'CLAIMED' });                  // same device, lost response
    const second = await w.device(w.x.org.id);
    await expect(service.claim(second, approved.id)).rejects.toMatchObject({ response: { code: 'NOT_CLAIMABLE' } });
    await expect(service.heartbeat(second, approved.id)).rejects.toBeDefined();
    expect(await service.heartbeat(mine, approved.id)).toEqual({ stop: false });
    await expect(service.result(mine, approved.id, { ...done, physical: true })).rejects.toMatchObject({ response: { code: 'PHYSICAL_EXECUTION_BLOCKED' } });
    await service.result(mine, approved.id, done);
    await service.result(mine, approved.id, { ...done, state: 'FAILED' });                                       // duplicate report changes nothing
    expect(await service.mine(w.student)).toEqual([expect.objectContaining({ state: 'COMPLETED', stepsDone: 2, engine: 'fake-follower' })]);
  });

  it('Stop and the end of the Lab Session reach the device; an unclaimed approval is cancelled and an old one cannot start', async () => {
    if (!present) return;
    const w = await world(); await w.session();
    const mine = await w.device(w.x.org.id);
    const first = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id });
    expect((await service.stop(w.teacher, first.id)).state).toBe('CANCELLED');
    await expect(service.claim(mine, first.id)).rejects.toBeDefined();
    const second = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id });
    await service.claim(mine, second.id); await service.heartbeat(mine, second.id);
    await service.stop(w.teacher, second.id);
    expect(await service.heartbeat(mine, second.id)).toEqual({ stop: true });
    await service.result(mine, second.id, { ...done, state: 'STOPPED' });
    const third = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id });
    await db.$executeRaw`UPDATE public.classroom_lab_sessions SET state='released', ended_at=now() WHERE classroom_id=${w.x.room.id}::uuid`;
    expect((await service.pending(mine)).map((e) => e.id)).not.toContain(third.id);   // P2-2: not offered once its Lab Session has ended
    await expect(service.claim(mine, third.id)).rejects.toMatchObject({ response: { code: 'LAB_SESSION_REQUIRED' } });
    await db.$executeRaw`UPDATE public.python_robot_executions SET start_before=now()-interval '1 second' WHERE id=${third.id}::uuid`;
    await expect(service.claim(mine, third.id)).rejects.toMatchObject({ response: { code: 'NOT_CLAIMABLE' } });
  });

  it('a device that disappears does not keep the robot busy forever', async () => {
    if (!present) return;
    const w = await world(); await w.session();
    const mine = await w.device(w.x.org.id);
    const first = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id });
    await service.claim(mine, first.id); await service.heartbeat(mine, first.id);
    await db.$executeRaw`UPDATE public.python_robot_executions SET updated_at=now()-interval '10 minutes' WHERE id=${first.id}::uuid`;
    await expect(service.approve(w.teacher, w.submission.id, { robotId: w.robot.id })).resolves.toMatchObject({ state: 'APPROVED' });
    const rows = await service.forSubmission(w.teacher, w.submission.id);
    expect(rows.find((r) => r.id === first.id)).toMatchObject({ state: 'FAILED', resultCode: 'DEVICE_LOST' });
    expect(await service.heartbeat(mine, first.id)).toEqual({ stop: true });                                       // if it comes back it is told to stop
  });

  it('REL-1: a late or repeated result never rewrites a final state, and a report that does not belong is refused', async () => {
    if (!present) return;
    const w = await world(); await w.session();
    const mine = await w.device(w.x.org.id);
    const other = await w.device(w.x.org.id);                                                                      // same school, bound to the same robot, but not the claimant
    const run = async () => { const e = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id }); await service.claim(mine, e.id); await service.heartbeat(mine, e.id); return e; };
    // COMPLETED then a duplicate (also a different) report: 200, unchanged
    const a = await run();
    await expect(service.result(mine, a.id, done)).resolves.toMatchObject({ id: a.id, state: 'COMPLETED' });
    await expect(service.result(mine, a.id, done)).resolves.toMatchObject({ state: 'COMPLETED' });
    await expect(service.result(mine, a.id, { ...done, state: 'FAILED', code: 'X' })).resolves.toMatchObject({ state: 'COMPLETED', resultCode: null });
    // wrong device / wrong execution / invalid result
    await expect(service.result(other, a.id, done)).rejects.toMatchObject({ response: { code: 'EXECUTION_NOT_FOUND' } });
    await expect(service.result(mine, randomUUID(), done)).rejects.toMatchObject({ response: { code: 'EXECUTION_NOT_FOUND' } });
    const b = await run();
    await expect(service.result(mine, b.id, { ...done, state: 'RUNNING' })).rejects.toMatchObject({ response: { code: 'RESULT_INVALID' } });
    await expect(service.result(mine, b.id, { ...done, physical: true, engine: 'so101-follower' })).rejects.toMatchObject({ response: { code: 'PHYSICAL_EXECUTION_BLOCKED' } });
    await expect(service.result(mine, b.id, { ...done, engine: 'mock' })).rejects.toMatchObject({ response: { code: 'PHYSICAL_EXECUTION_BLOCKED' } });
    // the Instructor's STOP is a request (the device decides what happened); once the device has reported STOPPED, a stale COMPLETED can not replace it
    await service.stop(w.teacher, b.id);
    expect(await service.heartbeat(mine, b.id)).toEqual({ stop: true });
    await expect(service.result(mine, b.id, { ...done, state: 'STOPPED' })).resolves.toMatchObject({ id: b.id, state: 'STOPPED' });
    await expect(service.result(mine, b.id, done)).resolves.toMatchObject({ id: b.id, state: 'STOPPED' });
    // silent for longer than the DEVICE_LOST window, then a late COMPLETED: the server keeps FAILED/DEVICE_LOST, the Edge keeps its own report in its outbox
    const c = await run();
    await db.$executeRaw`UPDATE public.python_robot_executions SET updated_at=now()-interval '10 minutes' WHERE id=${c.id}::uuid`;
    await expect(service.result(mine, c.id, done)).resolves.toMatchObject({ id: c.id, state: 'FAILED', resultCode: 'DEVICE_LOST' });
    await expect(service.result(mine, c.id, done)).resolves.toMatchObject({ state: 'FAILED', resultCode: 'DEVICE_LOST' });
    // a late FAILED/TIMED_OUT after DEVICE_LOST cannot turn it into anything else either
    await expect(service.result(mine, c.id, { ...done, state: 'TIMED_OUT' })).resolves.toMatchObject({ state: 'FAILED', resultCode: 'DEVICE_LOST' });
    const [row] = await db.$queryRaw<Array<{ state: string; result_code: string | null }>>`SELECT state, result_code FROM public.python_robot_executions WHERE id=${c.id}::uuid`;
    expect(row).toEqual({ state: 'FAILED', result_code: 'DEVICE_LOST' });
  });

  it('a real-robot approval needs its own switch, and the report must match what was approved', async () => {
    if (!present) return;
    const w = await world(); await w.session();
    const mine = await w.device(w.x.org.id);
    delete process.env.ROBOT_PHYSICAL_EXECUTION_ENABLED;
    expect(await service.capabilities()).toEqual({ physicalEnabled: false });
    await expect(service.approve(w.teacher, w.submission.id, { robotId: w.robot.id, physical: true })).rejects.toMatchObject({ response: { code: 'PHYSICAL_EXECUTION_BLOCKED' } });
    process.env.ROBOT_PHYSICAL_EXECUTION_ENABLED = 'true';
    const approved = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id, physical: true });
    expect(approved).toMatchObject({ physical: true });
    delete process.env.ROBOT_PHYSICAL_EXECUTION_ENABLED;                                                          // switched off again before the device starts
    await expect(service.claim(mine, approved.id)).rejects.toMatchObject({ response: { code: 'PHYSICAL_EXECUTION_BLOCKED' } });
    process.env.ROBOT_PHYSICAL_EXECUTION_ENABLED = 'true';
    await service.claim(mine, approved.id);
    await expect(service.result(mine, approved.id, done)).rejects.toMatchObject({ response: { code: 'PHYSICAL_EXECUTION_BLOCKED' } });
    await expect(service.result(mine, approved.id, { ...done, engine: 'so101-follower', physical: true })).resolves.toMatchObject({ state: 'COMPLETED', engine: 'so101-follower', physical: true });
    delete process.env.ROBOT_PHYSICAL_EXECUTION_ENABLED;
  });

  it('a robot owned by another school can neither be approved nor claimed, whatever this school still holds', async () => {
    if (!present) return;
    const w = await world(); await w.session();
    const mine = await w.device(w.x.org.id);
    const approved = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id });
    const owner = await createWorld(db);
    await db.robots.update({ where: { id: w.robot.id }, data: { owner_organization_id: owner.org.id } });
    await expect(service.claim(mine, approved.id)).rejects.toMatchObject({ response: { code: 'LAB_SESSION_REQUIRED' } });
    await expect(service.approve(w.teacher, w.submission.id, { robotId: w.robot.id })).rejects.toMatchObject({ response: { code: 'LAB_SESSION_REQUIRED' } });
    await db.robots.update({ where: { id: w.robot.id }, data: { owner_organization_id: w.x.org.id } });
    await expect(service.claim(mine, approved.id)).resolves.toMatchObject({ state: 'CLAIMED' });
  });

  it('is off unless the server enables it', async () => {
    const w = await world();
    delete process.env.ROBOT_EXECUTION_ENABLED;
    await expect(service.mine(w.student)).rejects.toMatchObject({ response: { code: 'ROBOT_EXECUTION_NOT_AVAILABLE' } });
    process.env.ROBOT_EXECUTION_ENABLED = 'true';
  });

  it('SEC-1 (F-B): a device claims only the robot it is bound to; an unbound or differently bound device sees and claims nothing, and a re-bound device is told to stop', async () => {
    const w = await world(); await w.session();
    const approved = await service.approve(w.teacher, w.submission.id, { robotId: w.robot.id });
    const other = await db.robots.create({ data: { name: 'Other', serial_no: `O-${randomUUID().slice(0, 6)}`, model_name: 'SO-101', status: 'available', owner_organization_id: w.x.org.id } });
    const unbound = await w.device(w.x.org.id, null); const wrongRobot = await w.device(w.x.org.id, other.id); const bound = await w.device(w.x.org.id);
    // same school, wrong or no binding: the approval is neither listed nor claimable (404-style, no hint that it exists)
    for (const d of [unbound, wrongRobot]) {
      expect(await service.pending(d)).toEqual([]);
      await expect(service.claim(d, approved.id)).rejects.toMatchObject({ response: { code: 'EXECUTION_NOT_FOUND' } });
    }
    expect((await db.$queryRaw<Array<{ state: string }>>`SELECT state FROM public.python_robot_executions WHERE id=${approved.id}::uuid`)[0]!.state).toBe('APPROVED');   // nothing changed
    expect((await service.pending(bound)).map((e) => e.id)).toEqual([approved.id]);
    await expect(service.claim(bound, approved.id)).resolves.toMatchObject({ state: 'CLAIMED' });
    expect(await service.heartbeat(bound, approved.id)).toEqual({ stop: false });
    // the live binding changed while the program runs: the claimant is told to stop and the execution is no longer renewed
    const before = (await db.$queryRaw<Array<{ updated_at: Date }>>`SELECT updated_at FROM public.python_robot_executions WHERE id=${approved.id}::uuid`)[0]!.updated_at;
    expect(await service.heartbeat({ ...bound, robotId: other.id }, approved.id)).toEqual({ stop: true });
    expect((await db.$queryRaw<Array<{ updated_at: Date }>>`SELECT updated_at FROM public.python_robot_executions WHERE id=${approved.id}::uuid`)[0]!.updated_at).toEqual(before);
    // a device of another school never sees it, even when bound to the same robot id
    const foreign = await createWorld(db);
    const alien = await w.device(foreign.org.id, w.robot.id);
    expect(await service.pending(alien)).toEqual([]);
    await expect(service.claim(alien, approved.id)).rejects.toBeDefined();
  });
});
