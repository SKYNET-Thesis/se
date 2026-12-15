import { randomUUID } from 'node:crypto';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { RobotExecutionService } from './robot-execution.service';
import { createSubmissionWithSimulation } from './robot-execution-seed';

/** Real PostgreSQL, fake follower: five students of one classroom share one robot. */
describeDb('real PostgreSQL WF-03 one classroom, five students, one robot', () => {
  jest.setTimeout(120_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let service: RobotExecutionService;

  beforeAll(async () => {
    await db.$connect();
    service = new RobotExecutionService(db as never, new LearningScopeService(db as never));
    process.env.ROBOT_EXECUTION_ENABLED = 'true';
  });
  afterAll(async () => { delete process.env.ROBOT_EXECUTION_ENABLED; await db.$disconnect(); });

  const user = (id: string) => ({ authUserId: 'a', vistaUserId: id, email: 'x@test', status: 'active', systemRoleCodes: [], systemPermissions: [], memberships: [] }) as never;

  it('runs approved programs one at a time and keeps every result with its own student', async () => {
    const x = await createWorld(db);
    const permission = await db.permissions.upsert({ where: { code: 'education.lab_session.manage' }, create: { code: 'education.lab_session.manage' }, update: {} });
    const role = await db.roles.create({ data: { code: `cls-i-${randomUUID().slice(0, 8)}`, name: 'Lab instructor', scope: 'organization' } });
    await db.role_permissions.create({ data: { role_id: role.id, permission_id: permission.id } });
    const teacher = await db.users.create({ data: { full_name: 'T', signup_method: 'admin_created', status: 'active' } });
    const membership = await db.memberships.create({ data: { user_id: teacher.id, organization_id: x.org.id, role_id: role.id, status: 'active' } });
    await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: teacher.id, membership_id: membership.id, classroom_role: 'teacher', status: 'active' } });
    const robot = await db.robots.create({ data: { name: 'R', serial_no: `CLS-${randomUUID().slice(0, 8)}`, model_name: 'SO-101' } });
    await db.org_entitlements.create({ data: { organization_id: x.org.id, resource_type: 'robot', robot_id: robot.id } });
    await db.learning_classroom_robot_allocations.create({ data: { classroom_id: x.room.id, robot_id: robot.id, created_by_user_id: teacher.id } });
    const assignment = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, title: 'Py', constraints: { language: 'python' } } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: assignment.id, status: 'published' } });

    const students: Array<{ id: string; submissionId: string; degrees: number }> = [];
    for (let i = 0; i < 5; i += 1) {
      const student = await createStudent(db, x);
      await db.users.update({ where: { id: student.user.id }, data: { full_name: `Student ${i + 1}` } });
      await joinClassroom(db, student, x.room.id);
      const attempt = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: delivery.id, learner_user_id: student.user.id, attempt_number: 1, status: 'submitted' } });
      const steps = [{ op: 'move_joint', joint: 'shoulder_pan', degrees: 10 + i, duration_s: 2 }];
      const { submission } = await createSubmissionWithSimulation(db, { organizationId: x.org.id, learnerUserId: student.user.id, classroomId: x.room.id, assignmentId: assignment.id, attemptId: attempt.id, submittedProgram: { schemaVersion: 1, kind: 'so101_plan', planVersion: '1.0', steps } });
      students.push({ id: student.user.id, submissionId: submission.id, degrees: 10 + i });
    }
    const device = async () => {
      const [d] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,robot_id,created_by_user_id) VALUES(${x.org.id}::uuid,${`edge-${randomUUID().slice(0, 6)}`},'edge_runtime','pending',${robot.id}::uuid,${teacher.id}::uuid) RETURNING id`;   // both devices are bound to the robot (SEC-1): they compete for ONE execution
      return { id: d!.id, organizationId: x.org.id, name: 'edge', deviceKind: 'edge_runtime', robotId: robot.id };
    };
    const station = await device(); const intruder = await device();
    await db.$executeRaw`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,state,expires_at) VALUES(${x.org.id}::uuid,${x.room.id}::uuid,${robot.id}::uuid,${teacher.id}::uuid,'active',now()+interval '1 hour')`;
    const instructor = user(teacher.id);
    const approve = (i: number) => service.approve(instructor, students[i]!.submissionId, { robotId: robot.id });

    // Five approvals at once: all five wait in the Operator queue (migration AC); only ONE may be claimed or running for this robot.
    const attempts = await Promise.allSettled(students.map((_, i) => approve(i)));
    expect(attempts.filter((a) => a.status === 'fulfilled')).toHaveLength(5);
    expect((await service.queue(station)).total).toBe(5);
    const order: number[] = [];

    for (let turn = 0; turn < 5; turn += 1) {
      const waiting = await service.pending(station);
      expect(waiting).toHaveLength(5 - turn);
      // The Operator chooses; here the oldest. What the Operator sees to identify the run: the submission and the student's name, assignment and classroom.
      const i = students.findIndex((st) => st.submissionId === waiting[0]!.submissionId);
      expect(i).toBeGreaterThanOrEqual(0); order.push(i);
      expect(waiting[0]).toMatchObject({ submissionId: students[i]!.submissionId, context: { studentName: `Student ${i + 1}`, assignmentTitle: 'Py', approvedBy: 'T' } });
      expect((waiting[0]!.plan as { steps: Array<{ degrees: number }> }).steps[0]!.degrees).toBe(students[i]!.degrees);
      const id = waiting[0]!.id;
      const claims = await Promise.allSettled([service.claim(station, id), service.claim(intruder, id)]);
      expect(claims.filter((c) => c.status === 'fulfilled')).toHaveLength(1);
      const owner = claims[0]!.status === 'fulfilled' ? station : intruder;
      expect(await service.pending(station)).toHaveLength(4 - turn);   // the claimed program left the queue; the others wait
      await service.heartbeat(owner, id);
      if (turn < 4) {
        const next = (await service.pending(station))[0]!;
        await expect(service.claim(station, next.id)).rejects.toMatchObject({ response: { code: 'ROBOT_BUSY' } });   // nothing else starts while it runs; it stays queued
        await expect(approve(i)).rejects.toMatchObject({ response: { code: 'ALREADY_APPROVED' } });   // a running submission is never queued again
      }
      // The third run is stopped by the Instructor: the robot stays reserved until the device reports.
      if (turn === 2) {
        await service.stop(instructor, id);
        expect(await service.heartbeat(owner, id)).toEqual({ stop: true });
        const next = (await service.pending(station))[0]!;
        await expect(service.claim(station, next.id)).rejects.toMatchObject({ response: { code: 'ROBOT_BUSY' } });
      }
      await service.result(owner, id, { state: turn === 2 ? 'STOPPED' : 'COMPLETED', stepsDone: turn === 2 ? 0 : 1, engine: 'fake-follower', physical: false });
    }

    for (const [turn, i] of order.entries()) {
      const mine = await service.mine(user(students[i]!.id));
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ submissionId: students[i]!.submissionId, state: turn === 2 ? 'STOPPED' : 'COMPLETED', engine: 'fake-follower', physical: false });
      expect(await service.forSubmission(instructor, students[i]!.submissionId)).toHaveLength(1);
      await expect(service.forSubmission(user(students[(i + 1) % 5]!.id), students[i]!.submissionId)).rejects.toBeDefined();
    }
    const [trace] = await db.$queryRaw<Array<Record<string, unknown>>>`
      SELECT count(*)::int AS runs, count(*) FILTER (WHERE organization_id=${x.org.id}::uuid AND classroom_id=${x.room.id}::uuid AND robot_id=${robot.id}::uuid
        AND lab_session_id IS NOT NULL AND approved_by_user_id=${teacher.id}::uuid AND device_id IS NOT NULL AND finished_at IS NOT NULL)::int AS traceable
      FROM public.python_robot_executions WHERE classroom_id=${x.room.id}::uuid`;
    expect(trace).toEqual({ runs: 5, traceable: 5 });
  });
});
