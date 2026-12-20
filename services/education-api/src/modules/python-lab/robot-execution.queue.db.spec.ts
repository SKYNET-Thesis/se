import { randomUUID } from 'node:crypto';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { RobotExecutionService } from './robot-execution.service';
import { createSubmissionWithSimulation } from './robot-execution-seed';

/**
 * F3.6 on real PostgreSQL (migration AC): a class of 10 students, 6 approved / 2 rejected / 2 pending. The Operator's queue is exactly the 6 approved programs,
 * paged without loss or repeats, kept past the old 600 s window, and the robot still runs ONE program at a time.
 */
describeDb('real PostgreSQL F3.6 Operator approved-programs queue', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let service: RobotExecutionService;
  let present = false;

  beforeAll(async () => {
    await db.$connect();
    present = (await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.ux_python_robot_executions_one_active_per_robot') IS NOT NULL AS ok`)[0]!.ok;
    if (process.env.CI && !present) throw new Error('CI must bootstrap migration AC (ux_python_robot_executions_one_active_per_robot): these tests may not pass by doing nothing');
    service = new RobotExecutionService(db as never, new LearningScopeService(db as never));
    process.env.ROBOT_EXECUTION_ENABLED = 'true';
  });
  afterAll(async () => { delete process.env.ROBOT_EXECUTION_ENABLED; await db.$disconnect(); });

  const user = (id: string) => ({ authUserId: 'a', vistaUserId: id, email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [] }) as never;
  const STEPS = [{ op: 'home' }, { op: 'move_joint', joint: 'shoulder_pan', degrees: 30, duration_s: 2 }];

  async function classOfTen() {
    const x = await createWorld(db);
    const permission = await db.permissions.upsert({ where: { code: 'education.lab_session.manage' }, create: { code: 'education.lab_session.manage' }, update: {} });
    const role = await db.roles.create({ data: { code: `lab-q-${randomUUID().slice(0, 8)}`, name: 'Lab instructor', scope: 'organization' } });
    await db.role_permissions.create({ data: { role_id: role.id, permission_id: permission.id } });
    const teacher = await db.users.create({ data: { full_name: 'T', signup_method: 'admin_created', status: 'active' } });
    const membership = await db.memberships.create({ data: { user_id: teacher.id, organization_id: x.org.id, role_id: role.id, status: 'active' } });
    await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: teacher.id, membership_id: membership.id, classroom_role: 'teacher', status: 'active' } });
    const robot = await db.robots.create({ data: { name: 'R', serial_no: `Q-${randomUUID().slice(0, 8)}`, model_name: 'SO-101' } });
    await db.org_entitlements.create({ data: { organization_id: x.org.id, resource_type: 'robot', robot_id: robot.id } });
    await db.learning_classroom_robot_allocations.create({ data: { classroom_id: x.room.id, robot_id: robot.id, created_by_user_id: teacher.id } });
    const assignment = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, title: 'Py', constraints: { language: 'python' } } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: assignment.id, status: 'published' } });
    const submissions: Array<{ id: string }> = [];
    for (let i = 0; i < 10; i += 1) {
      const student = await createStudent(db, x);
      await joinClassroom(db, student, x.room.id);
      const attempt = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: delivery.id, learner_user_id: student.user.id, attempt_number: 1, status: 'submitted' } });
      const { submission } = await createSubmissionWithSimulation(db, { organizationId: x.org.id, learnerUserId: student.user.id, classroomId: x.room.id, assignmentId: assignment.id, attemptId: attempt.id, submittedProgram: { schemaVersion: 1, kind: 'so101_plan', planVersion: '1.0', steps: STEPS } });
      submissions.push(submission);
    }
    await db.$executeRaw`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,state,expires_at) VALUES(${x.org.id}::uuid,${x.room.id}::uuid,${robot.id}::uuid,${teacher.id}::uuid,'active',now()+interval '2 hours')`;
    const [d] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,robot_id,created_by_user_id) VALUES(${x.org.id}::uuid,${`edge-${randomUUID().slice(0, 6)}`},'edge_runtime','pending',${robot.id}::uuid,${teacher.id}::uuid) RETURNING id`;
    const device = { id: d!.id, organizationId: x.org.id, name: 'edge', deviceKind: 'edge_runtime', robotId: robot.id };
    return { x, robot, teacher: user(teacher.id), submissions, device };
  }

  it('the Operator queue is exactly the 6 approved of 10, paged without loss, kept past 600 s, and the robot runs one program at a time', async () => {
    if (!present) return;
    const w = await classOfTen();
    const approve = (i: number) => service.approve(w.teacher, w.submissions[i]!.id, { robotId: w.robot.id });
    const approvedIdx = [0, 1, 3, 5, 6, 9]; const rejectedIdx = [2, 7]; const pendingIdx = [4, 8];
    const approved = [];
    for (const i of approvedIdx) approved.push(await approve(i));   // several approvals wait for ONE robot (the old one-open-per-robot index refused the second)
    for (const i of rejectedIdx) await expect(service.reject(w.teacher, w.submissions[i]!.id, { robotId: w.robot.id })).resolves.toMatchObject({ state: 'CANCELLED', resultCode: 'REJECTED_BY_INSTRUCTOR' });
    await expect(approve(0)).rejects.toMatchObject({ response: { code: 'ALREADY_APPROVED' } });   // the same submission is never queued twice
    await expect(service.reject(w.teacher, w.submissions[0]!.id, { robotId: w.robot.id })).rejects.toMatchObject({ response: { code: 'ALREADY_APPROVED' } });

    // an approval older than the former 600 s window is still in the queue: it lives as long as its Lab Session
    await db.$executeRaw`UPDATE public.python_robot_executions SET created_at=created_at - interval '2 hours' WHERE id=${approved[0]!.id}::uuid`;

    const everything = await service.queue(w.device, { limit: 100 });
    expect(everything.total).toBe(6);
    expect(everything.executions.map((e) => e.submissionId).sort()).toEqual(approvedIdx.map((i) => w.submissions[i]!.id).sort());
    for (const i of [...rejectedIdx, ...pendingIdx]) expect(everything.executions.map((e) => e.submissionId)).not.toContain(w.submissions[i]!.id);
    expect(everything.executions.every((e) => e.context?.simulation && (e.context.simulation as { engine: string }).engine === 'mujoco')).toBe(true);

    // keyset paging: 4 + 2, nothing skipped or repeated, "Refresh" returns the same 6
    const first = await service.queue(w.device, { limit: 4 });
    expect(first.executions).toHaveLength(4); expect(first.nextCursor).toEqual(expect.any(String));
    const second = await service.queue(w.device, { limit: 4, cursor: first.nextCursor! });
    expect(second.executions).toHaveLength(2); expect(second.nextCursor).toBeNull();
    expect([...first.executions, ...second.executions].map((e) => e.id).sort()).toEqual(everything.executions.map((e) => e.id).sort());
    expect((await service.queue(w.device, { limit: 100 })).executions).toHaveLength(6);
    expect((await service.queue(w.device, { cursor: 'not-a-cursor' })).executions).toHaveLength(6);   // an unreadable cursor never hides rows

    // search and classroom filter
    expect((await service.queue(w.device, { classroomId: w.x.room.id })).total).toBe(6);
    expect((await service.queue(w.device, { classroomId: randomUUID() })).total).toBe(0);
    expect((await service.queue(w.device, { q: 'zzz-no-such-student' })).total).toBe(0);

    // exclusivity: one program claimed/running per robot; the others stay queued and are not lost
    await service.claim(w.device, approved[0]!.id);
    await expect(service.claim(w.device, approved[1]!.id)).rejects.toMatchObject({ response: { code: 'ROBOT_BUSY' } });
    expect((await service.queue(w.device)).total).toBe(5);                                       // the claimed one left the queue, the other five wait
    expect((await service.queue(w.device)).executions.map((e) => e.id)).toContain(approved[1]!.id);
    await service.result(w.device, approved[0]!.id, { state: 'COMPLETED', stepsDone: 2, engine: 'fake-follower', physical: false });
    await expect(service.claim(w.device, approved[1]!.id)).resolves.toMatchObject({ state: 'CLAIMED' });   // the Operator chooses the next one; nothing started by itself
    expect((await service.queue(w.device)).total).toBe(4);

    // revoking a waiting approval removes it from the queue only
    await service.stop(w.teacher, approved[2]!.id);
    expect((await service.queue(w.device)).total).toBe(3);

    // a device bound to no robot sees nothing
    expect(await service.queue({ ...w.device, robotId: null } as never)).toEqual({ executions: [], nextCursor: null, total: 0 });
  });
  it('an approval only runs while it is still the approved one: revoked, tampered, student removed and ended session are all refused and never silently re-queued', async () => {
    if (!present) return;
    const w = await classOfTen();
    const approve = (i: number) => service.approve(w.teacher, w.submissions[i]!.id, { robotId: w.robot.id });
    const [revoked, tampered, removed, expired, ok] = [await approve(0), await approve(1), await approve(2), await approve(3), await approve(4)];

    await service.stop(w.teacher, revoked.id);
    await expect(service.claim(w.device, revoked.id)).rejects.toMatchObject({ response: { code: 'NOT_CLAIMABLE' } });

    // the stored plan hash no longer matches the immutable submission: the approval is cancelled, not run
    await db.$executeRaw`UPDATE public.python_robot_executions SET plan_sha256=repeat('0',64) WHERE id=${tampered.id}::uuid`;
    await expect(service.claim(w.device, tampered.id)).rejects.toMatchObject({ response: { code: 'SUBMISSION_CHANGED' } });
    expect(await db.$queryRaw`SELECT state, result_code FROM public.python_robot_executions WHERE id=${tampered.id}::uuid`).toEqual([{ state: 'CANCELLED', result_code: 'SUBMISSION_CHANGED' }]);

    // the student left the classroom after approval
    await db.$executeRaw`UPDATE public.learning_classroom_members SET status='removed' WHERE user_id=(SELECT student_user_id FROM public.python_robot_executions WHERE id=${removed.id}::uuid) AND classroom_id=${w.x.room.id}::uuid`;
    await expect(service.claim(w.device, removed.id)).rejects.toMatchObject({ response: { code: 'STUDENT_NOT_ACTIVE' } });

    // a newer version of the same assignment by the same student replaces the approved one: it is not offered and never runs
    const old = await approve(5);
    const [info] = await db.$queryRaw<Array<{ learner: string; attempt: string; ca: string; assignment: string }>>`SELECT s.learner_user_id AS learner, s.attempt_id AS attempt, a.classroom_assignment_id AS ca, s.assignment_id AS assignment FROM public.learning_submissions s JOIN public.learning_assignment_attempts a ON a.id=s.attempt_id WHERE s.id=${w.submissions[5]!.id}::uuid`;
    expect((await service.queue(w.device, { limit: 100 })).executions.find((e) => e.id === old.id)?.context).toMatchObject({ grade: { score: null, released: false }, attemptNumber: 1, studentName: expect.any(String) });
    const attempt2 = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: info!.ca, learner_user_id: info!.learner, attempt_number: 2, status: 'submitted' } });
    await createSubmissionWithSimulation(db, { organizationId: w.x.org.id, learnerUserId: info!.learner, classroomId: w.x.room.id, assignmentId: info!.assignment, attemptId: attempt2.id, submittedProgram: { schemaVersion: 1, kind: 'so101_plan', planVersion: '1.0', steps: [{ op: 'home' }] } });
    expect((await service.queue(w.device, { limit: 100 })).executions.map((e) => e.id)).not.toContain(old.id);
    await expect(service.claim(w.device, old.id)).rejects.toMatchObject({ response: { code: 'SUBMISSION_SUPERSEDED' } });
    expect(await db.$queryRaw`SELECT state, result_code FROM public.python_robot_executions WHERE id=${old.id}::uuid`).toEqual([{ state: 'CANCELLED', result_code: 'SUBMISSION_SUPERSEDED' }]);

    // none of the refused ones is offered again; the claim retry of a good one is idempotent and a second device cannot take it
    expect((await service.queue(w.device)).executions.map((e) => e.id).sort()).toEqual([expired.id, ok.id].sort());
    const first = await service.claim(w.device, ok.id);
    expect(await service.claim(w.device, ok.id)).toMatchObject({ id: first.id, state: 'CLAIMED' });
    await expect(service.claim({ ...w.device, id: randomUUID() } as never, ok.id)).rejects.toBeDefined();

    // Stop of a running program reaches the device, and the final states land on the execution the student reads
    await service.heartbeat(w.device, ok.id);
    await service.stop(w.teacher, ok.id);
    expect(await service.heartbeat(w.device, ok.id)).toEqual({ stop: true });
    await service.result(w.device, ok.id, { state: 'STOPPED', code: 'STOPPED_BY_INSTRUCTOR', stepsDone: 1, engine: 'fake-follower', physical: false });
    await service.result(w.device, ok.id, { state: 'COMPLETED', stepsDone: 2, engine: 'fake-follower', physical: false });   // a late duplicate never rewrites it
    expect(await service.forSubmission(w.teacher, w.submissions[4]!.id)).toEqual([expect.objectContaining({ state: 'STOPPED' })]);

    // the Lab Session ends: whatever still waits can no longer be claimed or listed
    await db.$executeRaw`UPDATE public.classroom_lab_sessions SET state='released', ended_at=now(), ended_by_role='instructor' WHERE classroom_id=${w.x.room.id}::uuid`;
    expect((await service.queue(w.device)).total).toBe(0);
    await expect(service.claim(w.device, expired.id)).rejects.toMatchObject({ response: { code: 'LAB_SESSION_REQUIRED' } });
  });

  it('the Lab Session view keeps a finished program listed, hides rejected ones and empties when the session ends', async () => {
    if (!present) return;
    const w = await classOfTen();
    const operator = { memberships: [{ organizationId: w.x.org.id, status: 'active', roleCode: 'instructor', permissions: ['robot.control'] }] } as never;
    const first = await service.approve(w.teacher, w.submissions[0]!.id, { robotId: w.robot.id });
    await service.approve(w.teacher, w.submissions[1]!.id, { robotId: w.robot.id });
    await service.reject(w.teacher, w.submissions[2]!.id, { robotId: w.robot.id });
    await db.$executeRaw`UPDATE public.python_robot_executions SET state='COMPLETED', steps_done=2, finished_at=now() WHERE id=${first.id}::uuid`;

    const view = await service.labSession(w.device, operator);
    expect(view.sessions).toHaveLength(1);
    expect((view.executions as Array<{ state: string }>).map((e) => e.state).sort()).toEqual(['APPROVED', 'COMPLETED']);
    expect((view.executions as Array<{ source: string | null; context: { studentName: string } }>).every((e) => Boolean(e.source) && Boolean(e.context?.studentName))).toBe(true);
    expect((await service.queue(w.device, {})).total).toBe(1);   // the queue still offers only what is waiting

    await db.$executeRaw`UPDATE public.classroom_lab_sessions SET state='released', ended_at=now() WHERE robot_id=${w.robot.id}::uuid`;
    await expect(service.labSession(w.device, operator)).resolves.toMatchObject({ sessions: [], executions: [] });
  });

  it('the history keeps ended runs after the Lab Session closed, only for a classroom this Operator manages', async () => {
    if (!present) return;
    const w = await classOfTen();
    const robotControl = (vistaUserId: string) => ({ ...(w.teacher as object), vistaUserId, memberships: [{ organizationId: w.x.org.id, status: 'active', roleCode: 'instructor', permissions: ['robot.control'] }] }) as never;
    const teacher = robotControl((w.teacher as unknown as { vistaUserId: string }).vistaUserId);
    // managing a classroom is the delivery permission of the teacher's role, the same one the Web uses
    const delivery = await db.permissions.upsert({ where: { code: 'learning.delivery.manage' }, create: { code: 'learning.delivery.manage' }, update: {} });
    const [{ role_id }] = await db.$queryRaw<Array<{ role_id: string }>>`SELECT role_id FROM public.memberships WHERE user_id=${(w.teacher as unknown as { vistaUserId: string }).vistaUserId}::uuid`;
    await db.role_permissions.create({ data: { role_id, permission_id: delivery.id } });
    const done = await service.approve(w.teacher, w.submissions[0]!.id, { robotId: w.robot.id });
    await service.approve(w.teacher, w.submissions[1]!.id, { robotId: w.robot.id });   // still waiting: never part of the history
    await db.$executeRaw`UPDATE public.python_robot_executions SET state='COMPLETED', steps_done=2, finished_at=now() WHERE id=${done.id}::uuid`;
    await db.$executeRaw`UPDATE public.classroom_lab_sessions SET state='released', ended_at=now() WHERE robot_id=${w.robot.id}::uuid`;

    const view = await service.history(w.device, teacher);
    expect((view.executions as Array<{ id: string; state: string; started: boolean }>).map((e) => [e.id, e.state, e.started])).toEqual([[done.id, 'COMPLETED', false]]);
    await expect(service.history(w.device, robotControl(randomUUID()))).resolves.toEqual({ executions: [], truncated: false });
  });
});
