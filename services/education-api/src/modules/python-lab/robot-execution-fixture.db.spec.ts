import { randomUUID } from 'node:crypto';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { planSha256, RobotExecutionService } from './robot-execution.service';
import { createSubmissionWithSimulation } from './robot-execution-seed';

/**
 * PR-FIX-WF03: the submission fixture follows the production lifecycle (simulation job first, then the final submission row that already carries its
 * workspace). These tests pin the properties the fixture must never weaken: finalized submissions stay immutable at the database, the simulation job is linked
 * to its submission, and Instructor approval freezes exactly the submitted plan and refuses a missing / unfinished / non-MuJoCo / foreign run.
 */
describeDb('real PostgreSQL WF-03 submission fixture and approval provenance', () => {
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
  const PROGRAM = { schemaVersion: 1, kind: 'so101_plan', planVersion: '1.0', steps: STEPS };

  async function world(seed: { engine?: string; state?: string } = {}) {
    const x = await createWorld(db);
    const student = await createStudent(db, x);
    await joinClassroom(db, student, x.room.id);
    const permission = await db.permissions.upsert({ where: { code: 'education.lab_session.manage' }, create: { code: 'education.lab_session.manage' }, update: {} });
    const role = await db.roles.create({ data: { code: `lab-i-${randomUUID().slice(0, 8)}`, name: 'Lab instructor', scope: 'organization' } });
    await db.role_permissions.create({ data: { role_id: role.id, permission_id: permission.id } });
    const teacher = await db.users.create({ data: { full_name: 'T', signup_method: 'admin_created', status: 'active' } });
    const membership = await db.memberships.create({ data: { user_id: teacher.id, organization_id: x.org.id, role_id: role.id, status: 'active' } });
    await db.learning_classroom_members.create({ data: { classroom_id: x.room.id, user_id: teacher.id, membership_id: membership.id, classroom_role: 'teacher', status: 'active' } });
    const robot = await db.robots.create({ data: { name: 'R', serial_no: `FX-${randomUUID().slice(0, 8)}`, model_name: 'SO-101' } });
    await db.org_entitlements.create({ data: { organization_id: x.org.id, resource_type: 'robot', robot_id: robot.id } });
    await db.learning_classroom_robot_allocations.create({ data: { classroom_id: x.room.id, robot_id: robot.id, created_by_user_id: teacher.id } });
    const assignment = await db.learning_assignments.create({ data: { lesson_id: x.lesson.id, title: 'Py', constraints: { language: 'python' } } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: x.room.id, assignment_id: assignment.id, status: 'published' } });
    const attempt = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: delivery.id, learner_user_id: student.user.id, attempt_number: 1, status: 'submitted' } });
    const { submission, jobId } = await createSubmissionWithSimulation(db, { organizationId: x.org.id, learnerUserId: student.user.id, classroomId: x.room.id, assignmentId: assignment.id, attemptId: attempt.id, submittedProgram: PROGRAM, ...seed });
    const session = () => db.$executeRaw`INSERT INTO public.classroom_lab_sessions(organization_id,classroom_id,robot_id,instructor_user_id,state,expires_at) VALUES(${x.org.id}::uuid,${x.room.id}::uuid,${robot.id}::uuid,${teacher.id}::uuid,'active',now()+interval '1 hour')`;
    return { x, robot, submission, jobId, assignment, attempt, student, teacherUser: user(teacher.id), studentUser: user(student.user.id), session };
  }

  it('a submitted submission cannot change its workspace or program (trigger untouched); only the submitted -> reviewed step is allowed', async () => {
    if (!present) return;
    const w = await world();
    const before = await db.learning_submissions.findUniqueOrThrow({ where: { id: w.submission.id } });
    await expect(db.$executeRaw`UPDATE public.learning_submissions SET submitted_workspace = jsonb_build_object('language','python','jobId',${randomUUID()}::text) WHERE id=${w.submission.id}::uuid`).rejects.toThrow(/a finalized submission is immutable/);
    await expect(db.$executeRaw`UPDATE public.learning_submissions SET submitted_program = '{"kind":"so101_plan","steps":[]}'::jsonb WHERE id=${w.submission.id}::uuid`).rejects.toThrow(/a finalized submission is immutable/);
    const after = await db.learning_submissions.findUniqueOrThrow({ where: { id: w.submission.id } });
    expect(after.submitted_workspace).toEqual(before.submitted_workspace);
    expect(after.submitted_program).toEqual(before.submitted_program);
    await expect(db.$executeRaw`UPDATE public.learning_submissions SET status='reviewed' WHERE id=${w.submission.id}::uuid`).resolves.toBe(1);
  });

  it('the submission is frozen with the simulation job it came from, and the job belongs to the same learner and classroom', async () => {
    if (!present) return;
    const w = await world();
    const saved = await db.learning_submissions.findUniqueOrThrow({ where: { id: w.submission.id } });
    expect(saved.submitted_workspace).toMatchObject({ language: 'python', jobId: w.jobId, source: 'robot.home()' });
    const [job] = await db.$queryRaw<Array<{ learner: string; classroom: string; state: string; engine: string; sha: string }>>`
      SELECT learner_user_id::text AS learner, classroom_id::text AS classroom, state, result->'simulation'->>'engine' AS engine, source_sha256 AS sha FROM public.python_lab_jobs WHERE id=${w.jobId}::uuid`;
    expect(job).toMatchObject({ learner: w.student.user.id, classroom: w.x.room.id, state: 'COMPLETED', engine: 'mujoco' });
    expect((saved.submitted_workspace as { sourceSha256: string }).sourceSha256).toBe(job!.sha);
    expect(await service.eligibility(w.teacherUser, w.submission.id)).toMatchObject({ eligible: true, problems: [], simulation: { engine: 'mujoco', state: 'COMPLETED' } });
  });

  it('approval is refused without a finished MuJoCo run of the same learner behind the submission', async () => {
    if (!present) return;
    const mock = await world({ engine: 'mock' });
    expect(await service.eligibility(mock.teacherUser, mock.submission.id)).toMatchObject({ eligible: false, problems: [{ code: 'SIMULATION_NOT_MUJOCO' }] });
    await mock.session();
    await expect(service.approve(mock.teacherUser, mock.submission.id, { robotId: mock.robot.id })).rejects.toMatchObject({ response: { code: 'SIMULATION_NOT_MUJOCO' } });

    const unfinished = await world({ state: 'FAILED' });
    await unfinished.session();
    await expect(service.approve(unfinished.teacherUser, unfinished.submission.id, { robotId: unfinished.robot.id })).rejects.toMatchObject({ response: { code: 'SIMULATION_NOT_COMPLETED' } });

    // A job that belongs to ANOTHER learner is not this submission's run.
    const foreign = await world();
    const other = await createStudent(db, foreign.x); await joinClassroom(db, other, foreign.x.room.id);
    const [otherJob] = await db.$queryRaw<Array<{ id: string }>>`
      INSERT INTO public.python_lab_jobs(organization_id, learner_user_id, classroom_id, state, source_code, source_sha256, idempotency_key, result, finished_at)
      VALUES (${foreign.x.org.id}::uuid, ${other.user.id}::uuid, ${foreign.x.room.id}::uuid, 'COMPLETED', 'robot.home()', repeat('b', 64), ${`seed-${randomUUID()}`}, '{"simulation":{"ok":true,"engine":"mujoco"}}'::jsonb, now()) RETURNING id::text AS id`;
    const delivery = await db.learning_classroom_assignments.findFirstOrThrow({ where: { assignment_id: foreign.assignment.id } });
    const attempt2 = await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: delivery.id, learner_user_id: other.user.id, attempt_number: 1, status: 'submitted' } });
    const stolen = await db.learning_submissions.create({ data: { assignment_id: foreign.assignment.id, learner_user_id: other.user.id, attempt_id: attempt2.id, status: 'submitted', submitted_at: new Date(), submitted_program: PROGRAM, submitted_workspace: { language: 'python', jobId: foreign.jobId } } });
    expect(otherJob!.id).not.toBe(foreign.jobId);
    expect(await service.eligibility(foreign.teacherUser, stolen.id)).toMatchObject({ eligible: false, problems: [{ code: 'SIMULATION_MISSING' }] });
  });

  it('Instructor approval freezes exactly the submitted plan; a later review of the submission does not change it, and the program cannot be edited', async () => {
    if (!present) return;
    const w = await world(); await w.session();
    const approved = await service.approve(w.teacherUser, w.submission.id, { robotId: w.robot.id });
    const [row] = await db.$queryRaw<Array<{ plan: { schema: string; steps: unknown }; plan_sha256: string; student_user_id: string; submission_id: string }>>`
      SELECT plan, plan_sha256, student_user_id::text AS student_user_id, submission_id::text AS submission_id FROM public.python_robot_executions WHERE id=${approved.id}::uuid`;
    expect(row).toMatchObject({ student_user_id: w.student.user.id, submission_id: w.submission.id });
    expect(row!.plan).toMatchObject({ schema: 'vista.so101-plan', steps: STEPS });
    expect(row!.plan_sha256).toBe(planSha256(row!.plan));
    await db.$executeRaw`UPDATE public.learning_submissions SET status='reviewed' WHERE id=${w.submission.id}::uuid`;
    await expect(db.$executeRaw`UPDATE public.learning_submissions SET submitted_program = '{"kind":"so101_plan","steps":[{"op":"home"}]}'::jsonb WHERE id=${w.submission.id}::uuid`).rejects.toThrow(/immutable/);
    const [again] = await db.$queryRaw<Array<{ plan_sha256: string }>>`SELECT plan_sha256 FROM public.python_robot_executions WHERE id=${approved.id}::uuid`;
    expect(again!.plan_sha256).toBe(row!.plan_sha256);
  });

  it('a Student can neither approve nor stop a robot execution, and nothing is created by trying', async () => {
    if (!present) return;
    const w = await world(); await w.session();
    await expect(service.approve(w.studentUser, w.submission.id, { robotId: w.robot.id })).rejects.toBeDefined();
    const approved = await service.approve(w.teacherUser, w.submission.id, { robotId: w.robot.id });
    await expect(service.stop(w.studentUser, approved.id)).rejects.toBeDefined();
    await expect(service.approve(w.studentUser, w.submission.id, { robotId: w.robot.id, physical: true })).rejects.toBeDefined();
    const [count] = await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.python_robot_executions WHERE submission_id=${w.submission.id}::uuid`;
    expect(count!.n).toBe(1);
    expect((await service.forSubmission(w.teacherUser, w.submission.id)).find((r) => r.id === approved.id)).toMatchObject({ state: 'APPROVED', physical: false });
  });
});
