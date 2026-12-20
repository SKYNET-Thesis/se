import { createHash, randomUUID } from 'node:crypto';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from '../learning/db-test-support';
import { LearningScopeService } from '../learning/learning-scope.service';
import { CodingStudioService } from './coding-studio.service';
import { RobotExecutionService } from './robot-execution.service';
import { generatePythonFromBlockly } from './blockly-program';

/**
 * Coding Studio requests on real PostgreSQL (migration AD): Student -> MuJoCo simulation -> Instructor review -> Instructor approval -> Operator queue -> result.
 * No Course, Lesson or Assignment is created for any request below: the whole point of the feature is that none is needed.
 */
describeDb('real PostgreSQL Coding Studio requests', () => {
  jest.setTimeout(180_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let requests: CodingStudioService;
  let executions: RobotExecutionService;
  let present = false;

  beforeAll(async () => {
    await db.$connect();
    present = (await db.$queryRaw<Array<{ ok: boolean }>>`SELECT to_regclass('public.coding_studio_requests') IS NOT NULL AS ok`)[0]!.ok;
    if (process.env.CI && !present) throw new Error('CI must bootstrap migration AD (coding_studio_requests): these tests may not pass by doing nothing');
    requests = new CodingStudioService(db as never);
    executions = new RobotExecutionService(db as never, new LearningScopeService(db as never), undefined, requests);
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

  it('C + A: a Student with NO assignment, module or lab sends a Python program; the Instructor reviews, scores, publishes and approves it; the Operator queue carries it as CODING_STUDIO', async () => {
    if (!present) return;
    const w = await world(); const s = await w.student();
    const assignmentsBefore = await db.learning_assignments.count();
    const classrooms = await requests.eligibleClassrooms(s.auth) as unknown as Array<{ classroomId: string; instructors: Array<{ userId: string }> }>;
    expect(classrooms.map((c) => c.classroomId)).toEqual([w.x.room.id]);
    expect(classrooms[0]!.instructors.map((i) => i.userId)).toEqual([w.teacher.id]);
    const sent = await requests.submit(s.auth, dto(w, await job(w, s.id))) as unknown as { id: string; reviewStatus: string; language: string; alreadySubmitted: boolean; sourceSha256: string };
    expect(sent).toMatchObject({ reviewStatus: 'SUBMITTED', language: 'python', alreadySubmitted: false, sourceSha256: sha(PY) });
    expect(await db.learning_assignments.count()).toBe(assignmentsBefore);                                  // nothing was invented to carry the request
    expect(await db.learning_submissions.count({ where: { learner_user_id: s.id } })).toBe(0);                // not a submission either

    // the Student cannot see a score or feedback before it is published, and another Student cannot see the request at all
    const other = await w.student();
    await expect(requests.getMine(other.auth, sent.id)).rejects.toMatchObject({ response: { code: 'REQUEST_NOT_FOUND' } });
    expect((await requests.listMine(other.auth) as unknown as { total: number }).total).toBe(0);

    const detail = await requests.detailForInstructor(w.teacher.auth, sent.id) as unknown as { source: string; planSha256: string; simulation: { ok: boolean; engine: string }; execution: { status: string } };
    expect(detail).toMatchObject({ source: PY, simulation: { ok: true, engine: 'mujoco' }, execution: { status: 'NOT_REQUESTED' } });
    await requests.saveAssessment(w.teacher.auth, sent.id, { score: 87.5, feedback: 'Clean sequence.' });
    expect(await requests.getMine(s.auth, sent.id)).toMatchObject({ reviewStatus: 'UNDER_REVIEW', score: null, feedback: null });   // saved, not published
    await expect(requests.publish(w.teacher.auth, sent.id, { score: 87.5, feedback: '' })).rejects.toMatchObject({ response: { code: 'ASSESSMENT_INCOMPLETE' } });
    await requests.publish(w.teacher.auth, sent.id, { score: 87.5, feedback: 'Clean sequence.' });
    expect(await requests.getMine(s.auth, sent.id)).toMatchObject({ reviewStatus: 'REVIEWED', score: 87.5, scoreMax: 100, feedback: 'Clean sequence.' });
    await expect(requests.saveAssessment(w.teacher.auth, sent.id, { score: 10 })).rejects.toMatchObject({ response: { code: 'REVIEW_STATE_INVALID' } });   // a published review is never rewritten

    // the review never touched the Gradebook, progression or any assignment table
    expect(await db.learning_assessments.count({ where: { reviewer_user_id: w.teacher.id } })).toBe(0);
    expect(await db.learning_enrollments.count({ where: { learner_user_id: s.id } })).toBe(0);

    // physical approval is a SEPARATE decision: a high score alone queued nothing
    expect((await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.python_robot_executions WHERE coding_studio_request_id=${sent.id}::uuid`)[0]!.n).toBe(0);
    await expect(reason(executions.approveCodingStudio(w.teacher.auth, sent.id, { robotId: w.robot.id }))).resolves.toBe('LAB_SESSION_REQUIRED');   // D: no Lab Session
    await w.startSession();
    const approved = await executions.approveCodingStudio(w.teacher.auth, sent.id, { robotId: w.robot.id }) as unknown as { id: string; sourceType: string; submissionId: string | null; alreadyApproved: boolean };
    expect(approved).toMatchObject({ sourceType: 'CODING_STUDIO', submissionId: null, alreadyApproved: false });
    // double click / API retry: the same waiting approval comes back, no second execution
    await expect(executions.approveCodingStudio(w.teacher.auth, sent.id, { robotId: w.robot.id })).resolves.toMatchObject({ id: approved.id, alreadyApproved: true });
    await expect(Promise.all([1, 2, 3].map(() => executions.approveCodingStudio(w.teacher.auth, sent.id, { robotId: w.robot.id })))).resolves.toHaveLength(3);
    expect((await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.python_robot_executions WHERE coding_studio_request_id=${sent.id}::uuid`)[0]!.n).toBe(1);

    const device = await w.device();
    expect((await executions.queue(device, {})).total).toBe(0);                                              // an old Desktop (asks for no source) never receives it
    expect((await executions.queue(device, { sources: 'ASSIGNMENT' })).total).toBe(0);
    const queue = await executions.queue(device, { sources: 'ASSIGNMENT,CODING_STUDIO' });
    expect(queue.total).toBe(1);
    expect(queue.executions[0]).toMatchObject({ sourceType: 'CODING_STUDIO', codingStudioRequestId: sent.id, submissionId: null });
    expect(queue.executions[0]!.context).toMatchObject({ sourceType: 'CODING_STUDIO', programTitle: 'Wave the arm', programDescription: 'My own program', language: 'python', studentName: 'Learner', sourceSha256: sha(PY),
      instructorReview: { status: 'REVIEWED', score: 87.5, scoreMax: 100 }, simulation: { engine: 'mujoco', ok: true } });
    expect((queue.executions[0]!.context as { assignmentTitle: unknown }).assignmentTitle).toBeNull();
    expect((await executions.queue(device, { sources: 'CODING_STUDIO', q: 'wave' })).total).toBe(1);
    expect((await executions.queue(device, { sources: 'CODING_STUDIO', q: 'zzz-nothing' })).total).toBe(0);
    const lab = await executions.labSession(device as never, { memberships: [{ organizationId: w.x.org.id, status: 'active', roleCode: 'instructor', permissions: ['robot.control'] }] } as never, 'ASSIGNMENT,CODING_STUDIO') as unknown as { executions: Array<{ source: string }> };
    expect(lab.executions).toHaveLength(1); expect(lab.executions[0]!.source).toBe(PY);

    // claim -> result reaches the right request and the Student sees it, in words
    await executions.claim(device, approved.id);
    expect(await requests.getMine(s.auth, sent.id)).toMatchObject({ execution: { status: 'QUEUED' } });
    await executions.result(device, approved.id, { state: 'COMPLETED', stepsDone: 4, engine: 'fake-follower', physical: false });
    const finished = await requests.getMine(s.auth, sent.id) as unknown as { execution: { status: string; history: Array<Record<string, unknown>> } };
    expect(finished.execution.status).toBe('COMPLETED');
    expect(Object.keys(finished.execution.history[0]!)).not.toEqual(expect.arrayContaining(['robotId', 'planSha256']));   // robot and plan hash stay with staff
    expect((await requests.detailForInstructor(w.teacher.auth, sent.id) as unknown as { execution: { status: string } }).execution.status).toBe('COMPLETED');
    expect((await requests.detailForInstructor(w.teacher.auth, sent.id) as unknown as { history: Array<{ action: string }> }).history.map((e) => e.action)).toEqual(['SUBMITTED', 'ASSESSMENT_SAVED', 'FEEDBACK_PUBLISHED', 'ROBOT_APPROVED']);
    expect((await executions.mine(s.auth)).length).toBe(0);                                                    // the assignment-era "my executions" list never carries it
  });

  it('B: a Blockly program needs its blocks, and the blocks must regenerate exactly the simulated Python', async () => {
    if (!present) return;
    const w = await world(); const s = await w.student();
    const generated = generatePythonFromBlockly(BLOCKS);
    expect(generated.ok).toBe(true);
    const python = (generated as { python: string }).python;
    const id = await job(w, s.id, { source: python, steps: STEPS });
    await expect(reason(requests.submit(s.auth, { ...dto(w, id, { sourceSha256: sha(python) }), blocklyWorkspace: { blocks: { languageVersion: 0, blocks: [{ type: 'so101_start', next: { block: { type: 'so101_home' } } }] } } }))).resolves.toBe('WORKSPACE_SOURCE_MISMATCH');
    const sent = await requests.submit(s.auth, { ...dto(w, id, { sourceSha256: sha(python) }), blocklyWorkspace: BLOCKS }) as unknown as { id: string; language: string };
    expect(sent.language).toBe('blockly');
    expect(await requests.detailForInstructor(w.teacher.auth, sent.id)).toMatchObject({ language: 'blockly', generatedPython: python, blocklyWorkspace: BLOCKS });
    await w.startSession();
    await expect(executions.approveCodingStudio(w.teacher.auth, sent.id, { robotId: w.robot.id })).resolves.toMatchObject({ sourceType: 'CODING_STUDIO', state: 'APPROVED' });
  });

  it('D: validation of the submission', async () => {
    if (!present) return;
    const w = await world(); const s = await w.student(); const other = await w.student();
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, s.id, { state: 'SIMULATING' }))))).toBe('SIMULATION_NOT_COMPLETED');           // not simulated yet
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, s.id, { ok: false }))))).toBe('SIMULATION_FAILED');                        // simulation FAIL
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, s.id, { engine: 'mock' }))))).toBe('SIMULATION_NOT_MUJOCO');
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, s.id), { sourceSha256: sha('robot.home()\nrobot.wait(5)\n') })))).toBe('SOURCE_CHANGED_AFTER_SIMULATION');   // edited after the run
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, other.id))))).toBe('PYTHON_JOB_NOT_FOUND');                                // another Student's simulation
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, s.id, { extra: { submission: { submissionId: 'x' } } }))))).toBe('JOB_ALREADY_SUBMITTED');
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, s.id, { extra: { assignmentContext: { classroomAssignmentId: 'x' } } }))))).toBe('JOB_BELONGS_TO_ASSIGNMENT');
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, s.id), { title: '   ' })))).toBe('TITLE_INVALID');
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, s.id), { classroomId: randomUUID() })))).toBe('CLASSROOM_NOT_ELIGIBLE');
    expect(await reason(requests.submit(s.auth, dto(w, await job(w, s.id), { instructorUserId: other.id })))).toBe('INSTRUCTOR_NOT_ELIGIBLE');   // a Student is not an Instructor
    expect(await reason(requests.submit({ ...(s.auth as object), memberships: [] } as never, dto(w, await job(w, s.id))))).toBe('CODING_STUDIO_FORBIDDEN');
    expect((await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.coding_studio_requests WHERE organization_id=${w.x.org.id}::uuid`)[0]!.n).toBe(0);               // nothing was stored by any refusal

    // a classroom with no Instructor tells the Student to ask the School Admin and refuses the request
    const lonely = await world(); const ls = await lonely.student();
    await db.learning_classroom_members.updateMany({ where: { classroom_id: lonely.x.room.id, classroom_role: 'teacher' }, data: { status: 'removed' } });
    expect(((await requests.eligibleClassrooms(ls.auth)) as unknown as Array<{ contactSchoolAdmin: string | null }>)[0]!.contactSchoolAdmin).toMatch(/School Admin/);
    expect(await reason(requests.submit(ls.auth, dto(lonely, await job(lonely, ls.id), { classroomId: lonely.x.room.id })))).toBe('NO_INSTRUCTOR_AVAILABLE');

    // idempotency: the same key returns the same request; the same simulation cannot become two requests
    const id = await job(w, s.id); const key = `k-${randomUUID()}`;
    const first = await requests.submit(s.auth, dto(w, id, { idempotencyKey: key })) as unknown as { id: string };
    await expect(requests.submit(s.auth, dto(w, id, { idempotencyKey: key }))).resolves.toMatchObject({ id: first.id, alreadySubmitted: true });
    expect(await reason(requests.submit(s.auth, dto(w, id, { idempotencyKey: `k-${randomUUID()}` })))).toBe('JOB_ALREADY_SUBMITTED');
    const parallel = await Promise.allSettled(Array.from({ length: 4 }, () => requests.submit(s.auth, dto(w, id, { idempotencyKey: `p-${randomUUID()}` }))));
    expect(parallel.every((r) => r.status === 'rejected')).toBe(true);
  });

  it('D: authorization, approval expiry, robot allocation, and no reuse of an approval by a new revision', async () => {
    if (!present) return;
    const w = await world(); const s = await w.student();
    const first = await requests.submit(s.auth, dto(w, await job(w, s.id))) as unknown as { id: string };

    // an Instructor of another classroom and school, and a Student, can neither read, review nor approve it
    const alien = await world(); const alienTeacher = alien.teacher.auth;
    for (const act of [() => requests.detailForInstructor(alienTeacher, first.id), () => requests.saveAssessment(alienTeacher, first.id, { score: 1 }), () => requests.publish(alienTeacher, first.id, { score: 1, feedback: 'x' }),
      () => requests.reject(alienTeacher, first.id, { feedback: 'x' }), () => executions.approveCodingStudio(alienTeacher, first.id, { robotId: w.robot.id }), () => executions.eligibilityCodingStudio(alienTeacher, first.id),
      () => requests.detailForInstructor(s.auth, first.id)]) expect(await reason(act())).toBe('REQUEST_NOT_FOUND');
    expect(((await requests.listForInstructor(alienTeacher)) as unknown as { total: number }).total).toBe(0);
    expect(((await requests.listForInstructor(w.teacher.auth)) as unknown as { total: number }).total).toBe(1);

    // an assigned Instructor: a colleague of the same classroom cannot act on it
    await db.$executeRawUnsafe('UPDATE public.coding_studio_requests SET instructor_user_id = NULL WHERE id = $1::uuid', first.id);   // an old request with no named Instructor
    const colleague = await w.teacherRow(w.x.room.id, w.x.org.id, 'Colleague');
    const assigned = await requests.submit(s.auth, dto(w, await job(w, s.id), { instructorUserId: w.teacher.id })) as unknown as { id: string };
    expect(await reason(requests.detailForInstructor(colleague.auth, assigned.id))).toBe('REQUEST_NOT_FOUND');
    expect(((await requests.listForInstructor(colleague.auth)) as unknown as { total: number }).total).toBe(1);          // only the old request that names nobody

    // a robot not allocated to this classroom is refused
    await w.startSession();
    const stranger = await db.robots.create({ data: { name: 'S', serial_no: `X-${randomUUID().slice(0, 8)}`, model_name: 'SO-101' } });
    expect(await reason(executions.approveCodingStudio(w.teacher.auth, first.id, { robotId: stranger.id }))).toBe('LAB_SESSION_REQUIRED');
    const approval = await executions.approveCodingStudio(w.teacher.auth, first.id, { robotId: w.robot.id }) as unknown as { id: string };
    const device = await w.device();
    expect((await executions.queue(await (async () => ({ ...(device as object), robotId: stranger.id }))() as never, { sources: 'CODING_STUDIO' })).total).toBe(0);   // never in another robot's queue

    // a NEW revision supersedes the old one: the old approval never runs, and the new revision has no approval of its own
    const revision = await requests.submit(s.auth, dto(w, await job(w, s.id), { previousRequestId: first.id, instructorUserId: w.teacher.id })) as unknown as { id: string; revisionNumber: number; previousRequestId: string };
    expect(revision).toMatchObject({ revisionNumber: 2, previousRequestId: first.id });
    expect(await executions.eligibilityCodingStudio(w.teacher.auth, first.id)).toMatchObject({ eligible: false });
    expect(await reason(executions.claim(device, approval.id))).toBe('SUBMISSION_SUPERSEDED');
    expect((await db.$queryRaw<Array<{ state: string }>>`SELECT state FROM public.python_robot_executions WHERE id=${approval.id}::uuid`)[0]!.state).toBe('CANCELLED');
    expect((await db.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM public.python_robot_executions WHERE coding_studio_request_id=${revision.id}::uuid`)[0]!.n).toBe(0);
    expect(await reason(executions.approveCodingStudio(w.teacher.auth, first.id, { robotId: w.robot.id }))).toBe('REVISION_SUPERSEDED');

    // the snapshot is immutable (database trigger), whatever the API does
    await expect(db.$executeRaw`UPDATE public.coding_studio_requests SET source_code='robot.home()' WHERE id=${revision.id}::uuid`).rejects.toThrow(/immutable/);
    await expect(db.$executeRaw`UPDATE public.coding_studio_requests SET title='x' WHERE id=${revision.id}::uuid`).rejects.toThrow(/immutable/);

    // an approval whose Lab Session ended expires and is never queued
    const second = await requests.submit(s.auth, dto(w, await job(w, s.id), { instructorUserId: w.teacher.id })) as unknown as { id: string };
    const ok = await executions.approveCodingStudio(w.teacher.auth, second.id, { robotId: w.robot.id }) as unknown as { id: string };
    await db.$executeRaw`UPDATE public.classroom_lab_sessions SET started_at=now()-interval '3 hours', expires_at=now()-interval '1 minute' WHERE classroom_id=${w.x.room.id}::uuid`;
    await db.$executeRaw`UPDATE public.python_robot_executions SET start_before=now()-interval '1 minute' WHERE id=${ok.id}::uuid`;
    expect((await executions.queue(device, { sources: 'CODING_STUDIO' })).total).toBe(0);
    expect(await reason(executions.claim(device, ok.id))).not.toBe('ok');
    expect(await requests.getMine(s.auth, second.id)).toMatchObject({ execution: { status: 'EXPIRED' } });
  });

  it('review decisions: request changes and reject need feedback, close the review, and block robot approval; a corrected revision starts a fresh review', async () => {
    if (!present) return;
    const w = await world(); const s = await w.student();
    const a = await requests.submit(s.auth, dto(w, await job(w, s.id))) as unknown as { id: string };
    await expect(requests.requestChanges(w.teacher.auth, a.id, {})).rejects.toMatchObject({ response: { code: 'FEEDBACK_REQUIRED' } });
    await requests.requestChanges(w.teacher.auth, a.id, { feedback: 'Slow the second move down.' });
    expect(await requests.getMine(s.auth, a.id)).toMatchObject({ reviewStatus: 'CHANGES_REQUESTED', feedback: 'Slow the second move down.' });   // visible without a score
    await w.startSession();
    expect(await reason(executions.approveCodingStudio(w.teacher.auth, a.id, { robotId: w.robot.id }))).toBe('REVIEW_NOT_APPROVABLE');
    expect(await reason(requests.publish(w.teacher.auth, a.id, { score: 50, feedback: 'late' }))).toBe('REVIEW_STATE_INVALID');
    const b = await requests.submit(s.auth, dto(w, await job(w, s.id), { previousRequestId: a.id })) as unknown as { id: string; reviewStatus: string; revisionNumber: number };
    expect(b).toMatchObject({ reviewStatus: 'SUBMITTED', revisionNumber: 2 });
    await requests.reject(w.teacher.auth, b.id, { feedback: 'Not safe to demonstrate.' });
    expect(await requests.getMine(s.auth, b.id)).toMatchObject({ reviewStatus: 'REJECTED' });
    expect(await reason(executions.approveCodingStudio(w.teacher.auth, b.id, { robotId: w.robot.id }))).toBe('REVIEW_NOT_APPROVABLE');
    const list = await requests.listForInstructor(w.teacher.auth, { status: 'REJECTED', language: 'python', q: 'wave' }) as unknown as { total: number; requests: Array<{ id: string }> };
    expect(list.total).toBe(1); expect(list.requests[0]!.id).toBe(b.id);
    expect(((await requests.listForInstructor(w.teacher.auth, { language: 'blockly' })) as unknown as { total: number }).total).toBe(0);
    expect(((await requests.listMine(s.auth, { limit: 1, offset: 1 })) as unknown as { total: number; requests: unknown[] }).requests).toHaveLength(1);   // pagination
  });

  it('Instructor rejecting physical execution is recorded, never queued, and the program stays reviewable', async () => {
    if (!present) return;
    const w = await world(); const s = await w.student(); await w.startSession();
    const a = await requests.submit(s.auth, dto(w, await job(w, s.id))) as unknown as { id: string };
    await expect(executions.rejectCodingStudio(w.teacher.auth, a.id, { robotId: w.robot.id })).resolves.toMatchObject({ state: 'CANCELLED', resultCode: 'REJECTED_BY_INSTRUCTOR', sourceType: 'CODING_STUDIO' });
    expect((await executions.queue(await w.device(), { sources: 'CODING_STUDIO' })).total).toBe(0);
    expect(await requests.getMine(s.auth, a.id)).toMatchObject({ execution: { status: 'NOT_REQUESTED' } });
    await expect(executions.approveCodingStudio(w.teacher.auth, a.id, { robotId: w.robot.id })).resolves.toMatchObject({ state: 'APPROVED' });   // a later decision is still possible
  });

  it('the Student sees the whole hand-in: who it went to, who reviewed it, the program, the simulation, the review history and every revision', async () => {
    if (!present) return;
    const w = await world(); const s = await w.student();
    const a = await requests.submit(s.auth, dto(w, await job(w, s.id))) as unknown as { id: string; instructorUserId?: string };
    const sentOnly = await requests.getMine(s.auth, a.id) as unknown as Record<string, any>;
    expect(sentOnly.instructorName).toBe('Instructor');           // the one Instructor of the class was chosen for the Student: never "any instructor"
    expect(sentOnly.reviewerName ?? null).toBeNull();                          // nobody has reviewed it yet
    await requests.requestChanges(w.teacher.auth, a.id, { feedback: 'Slower, please.' });
    const b = await requests.submit(s.auth, dto(w, await job(w, s.id), { previousRequestId: a.id })) as unknown as { id: string };
    await requests.publish(w.teacher.auth, b.id, { score: 85, feedback: 'Good.' });
    const detail = await requests.getMine(s.auth, b.id) as unknown as Record<string, any>;
    expect(detail).toMatchObject({ revisionNumber: 2, score: 85, feedback: 'Good.', reviewerName: 'Instructor', source: PY });
    expect(typeof detail.simulationEvidence?.simulation).toBe('object');
    expect(detail.history.map((h: { action: string }) => h.action)).toEqual(expect.arrayContaining(['SUBMITTED', 'FEEDBACK_PUBLISHED']));
    expect(detail.history.some((h: { actorName: string | null; actorRole: string }) => h.actorRole === 'student' && h.actorName)).toBe(false);   // the Student's own name is not repeated back
    expect(detail.revisions.map((r: { revisionNumber: number; current: boolean }) => [r.revisionNumber, r.current])).toEqual([[1, false], [2, true]]);
    expect(detail.revisions[0].score).toBeNull();                              // revision 1 was sent back for changes: it never had a published score
    const old = await requests.getMine(s.auth, a.id) as unknown as Record<string, any>;
    expect(old).toMatchObject({ revisionNumber: 1, feedback: 'Slower, please.', superseded: true });   // the old snapshot is untouched
    const stranger = await w.student();
    expect(await requests.getMine(stranger.auth, b.id).then(() => 'OPENED', (e: { response?: { code?: string } }) => e.response?.code)).toBe('REQUEST_NOT_FOUND');
  });
});
