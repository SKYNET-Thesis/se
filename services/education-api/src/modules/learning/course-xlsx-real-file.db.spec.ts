import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ConflictException } from '@nestjs/common';
import { PythonLabService } from '../python-lab/python-lab.service';
import { ActivityProgressService } from './activity-progress.service';
import { CourseExportService } from './course-export.service';
import { CourseImportService } from './course-import.service';
import { convertCourseWorkbook } from './course-xlsx';
import { createDb, createStudent, createWorld, describeDb, joinClassroom, type Db } from './db-test-support';
import { EnrollmentDeliveryService } from './enrollment-delivery.service';
import { LearningScopeService } from './learning-scope.service';
import { LearningService } from './learning.service';
import { LessonPracticeService } from './lesson-practice.service';
import { ProgressionService } from './progression.service';

/**
 * The reported production defect, reproduced with the REAL workbook (not mock data): SO101_Blockly_Python_thuc_hanh.xlsx
 * imports completely, but its Guided Practice activities could not be opened or completed from the Lesson (no classroom delivery exists
 * before an Instructor assigns one), so Module 1 never completed and Module 2 (prerequisite M01, minimum score 60) stayed locked.
 * Nothing here names a course, activity, title or count: everything is read back from the imported data.
 */
describeDb('real PostgreSQL: the real course workbook, lesson practice and progression', () => {
  jest.setTimeout(180_000);
  const db: Db = createDb();
  const FILE = `${__dirname}/__fixtures__/SO101_Blockly_Python_thuc_hanh.xlsx`;
  let progression: ProgressionService; let activities: ActivityProgressService; let learning: LearningService; let practice: LessonPracticeService; let lab: PythonLabService;
  beforeAll(async () => {
    await db.$connect();
    const scope = new LearningScopeService(db as never);
    progression = new ProgressionService(db as never, scope);
    activities = new ActivityProgressService(db as never, progression);
    learning = new LearningService(db as never, scope, progression, new EnrollmentDeliveryService(db as never), undefined, activities);
    practice = new LessonPracticeService(db as never, progression);
    lab = new PythonLabService(db as never, progression, undefined, practice);
  });
  afterAll(async () => { await db.$disconnect(); });

  /** A plan and MuJoCo report that satisfy the criteria of a template, derived from the criteria themselves. */
  function passingRun(criteria: Record<string, unknown>) {
    const steps: Array<Record<string, unknown>> = [];
    const ops = new Set<string>(Array.isArray(criteria.requiredOps) ? (criteria.requiredOps as string[]) : []);
    if (ops.has('home')) steps.push({ op: 'home' });
    if (ops.has('move_joint')) steps.push({ op: 'move_joint', joint: 'shoulder_lift', degrees: 10, duration_s: 2 });
    if (ops.has('wait')) steps.push({ op: 'wait', seconds: 1 });
    if (ops.has('gripper') || criteria.gripperFinal) steps.push({ op: 'gripper', percent: criteria.gripperFinal === 'open' ? 100 : 0, duration_s: 1 });
    if (!steps.length) steps.push({ op: 'home' });
    const finalPose: Record<string, number> = { shoulder_pan: 0, shoulder_lift: 0, elbow_flex: 0, wrist_flex: 0, wrist_roll: 0, gripper: 0 };
    for (const [joint, v] of Object.entries((criteria.finalPose as Record<string, { target: number }> | undefined) ?? {})) finalPose[joint] = v.target;
    const hex = (c: string) => c.repeat(64);
    return { plan: { schema: 'vista.so101-plan', schemaVersion: '1.0', steps }, simulation: { engine: 'mujoco', ok: true, modelSha256: hex('a'), stateDigest: hex('b'), mjSteps: 100, simTime: 3, collisions: [], duration_s: 3, finalPose } };
  }

  it('imports the workbook completely, runs it from the Lesson without any classroom assignment, and unlocks Module 2', async () => {
    const world = await createWorld(db);
    const author = { authUserId: 'a', vistaUserId: (await db.users.create({ data: { full_name: 'Author', signup_method: 'admin_created', status: 'active' } })).id, email: 'a@t', status: 'active', systemRoleCodes: [], systemPermissions: [],
      memberships: [{ id: randomUUID(), organizationId: world.org.id, roleCode: 'teacher', status: 'active', permissions: ['learning.course.author', 'learning.course.publish'] }] } as never;
    const scope = new LearningScopeService(db as never);
    const importer = new CourseImportService(db as never, scope, new CourseExportService(db as never, scope));
    const conversion = convertCourseWorkbook(readFileSync(FILE));
    expect(conversion.issues).toEqual([]);
    const imported = await importer.importCourse(author, { package: conversion.package as never, expectedSha256: conversion.package!.contentSha256 });

    // ---- P0: what the importer persisted ----
    const templates = await db.$queryRawUnsafe<Array<{ id: string; instructions: string; constraints: Record<string, unknown>; rubric: number }>>(
      `SELECT a.id,a.instructions,a.constraints,(SELECT count(*)::int FROM public.learning_rubric_criteria r WHERE r.assignment_id=a.id) AS rubric
       FROM public.learning_assignments a JOIN public.learning_lessons l ON l.id=a.lesson_id WHERE l.course_id=$1::uuid`, imported.courseId);
    expect(templates.length).toBeGreaterThan(0);
    for (const t of templates) {
      expect(t.instructions.length).toBeGreaterThan(0);
      expect(['python', 'blockly']).toContain(t.constraints.language);
      expect(t.constraints.simulationCriteria).toBeTruthy();
      expect(t.constraints.hints).toEqual(expect.any(Array));
      expect(t.constraints.language === 'blockly' ? t.constraints.starterWorkspace : t.constraints.starterCode).toBeTruthy();
    }
    expect(templates.some((t) => t.rubric > 0)).toBe(true);
    const defined = await db.$queryRawUnsafe<Array<{ id: string; type: string; required: boolean; template: string | null; lesson_id: string; ordinal: number }>>(
      `SELECT a.id,a.type,a.required,a.content_ref->>'id' AS template,l.id AS lesson_id,l.ordinal FROM public.learning_activities a JOIN public.learning_sections s ON s.id=a.section_id JOIN public.learning_lessons l ON l.id=s.lesson_id
       WHERE l.course_id=$1::uuid ORDER BY l.ordinal,s.ordinal,a.ordinal`, imported.courseId);
    const evaluated = defined.filter((a) => ['guided_practice', 'simulation'].includes(a.type));
    expect(evaluated.length).toBeGreaterThan(0);
    for (const a of evaluated) expect(templates.some((t) => t.id === a.template)).toBe(true);   // every activity is linked to its practical template
    expect(defined.every((a) => a.required)).toBe(true);
    const prerequisite = (await db.$queryRawUnsafe<Array<{ required: boolean; minimum_score: string }>>(`SELECT p.required,p.minimum_score FROM public.learning_lesson_prerequisites p JOIN public.learning_lessons l ON l.id=p.lesson_id WHERE l.course_id=$1::uuid`, imported.courseId))[0]!;
    expect(prerequisite).toMatchObject({ required: true }); expect(Number(prerequisite.minimum_score)).toBe(60);

    // ---- publish, offering, classroom, enroll a student ----
    await learning.publishCourse(author, imported.courseId);
    const offering = await db.learning_course_offerings.create({ data: { course_id: imported.courseId, organization_id: world.org.id, code: `o-${world.suffix}-x`, status: 'active' } });
    const room = await db.learning_classrooms.create({ data: { organization_id: world.org.id, offering_id: offering.id, name: 'Room', code: `r-${world.suffix}` } });
    const s = await createStudent(db, world); await joinClassroom(db, s, room.id);
    await db.learning_enrollments.create({ data: { course_id: imported.courseId, offering_id: offering.id, classroom_id: room.id, learner_user_id: s.user.id, status: 'active' } });
    const learner = { authUserId: 'l', vistaUserId: s.user.id, email: 'l@t', status: 'active', systemRoleCodes: [], systemPermissions: [],
      memberships: [{ id: s.membership.id, organizationId: world.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }] } as never;
    const robot = await db.robots.create({ data: { name: 'R', serial_no: `RF-${randomUUID().slice(0, 8)}`, model_name: 'SO-101' } });
    const [dev] = await db.$queryRaw<Array<{ id: string }>>`INSERT INTO public.robot_devices(organization_id,name,device_kind,status,robot_id,created_by_user_id) VALUES(${world.org.id}::uuid,${`edge-${randomUUID().slice(0, 6)}`},'edge_runtime','pending',${robot.id}::uuid,${(author as { vistaUserId: string }).vistaUserId}::uuid) RETURNING id`;
    const device = { id: dev!.id, organizationId: world.org.id, name: 'edge', deviceKind: 'edge_runtime', robotId: robot.id } as never;
    const statuses = async () => (await activities.courseProgress(learner, imported.courseId)).activities;
    const done = async () => (await statuses()).filter((a) => a.status === 'completed').length;
    const lessonsOf = async () => (await progression.coursePath(learner, imported.courseId)).lessons;

    // ---- P2: two Readings -> activity progress 2/N, no module complete, Module 2 locked ----
    const readings = defined.filter((a) => a.type === 'reading' && a.ordinal === 1);
    for (const r of readings) await activities.completeSelfReport(learner, r.id);
    expect(await done()).toBe(readings.length);
    expect((await lessonsOf()).map((l) => l.status)).toEqual(['in_progress', 'locked']);
    // one formula for every surface: activities completed / required activities (not modules completed / modules)
    const decorated = await activities.coursePathWithProgress(learner, imported.courseId);
    const requiredTotal = defined.filter((x) => x.required).length;
    const firstLessonTotal = defined.filter((x) => x.required && x.lesson_id === defined[0]!.lesson_id).length;
    expect(decorated).toMatchObject({ status: 'in_progress', progressPercent: Math.round((readings.length / requiredTotal) * 1000) / 10,
      progress: { basis: 'activities', completedActivities: readings.length, totalActivities: requiredTotal, completedModules: 0, totalModules: 2 } });
    expect(decorated.lessons[0]).toMatchObject({ progressPercent: Math.round((readings.length / firstLessonTotal) * 1000) / 10, activityProgress: { completed: readings.length, total: firstLessonTotal } });
    const pathCard = (await learning.learningPath(learner)).courses.find((c) => c.id === imported.courseId)!;
    expect(pathCard).toMatchObject({ progressPercent: decorated.progressPercent, completedActivities: readings.length, totalActivities: requiredTotal, completedLessons: 0, totalLessons: 2, state: 'in_progress' });

    // ---- P1: the practice opens from the template alone ----
    const requiredFirst = defined.filter((a) => a.ordinal === 1);
    const practiceFirst = requiredFirst.filter((a) => a.type === 'guided_practice');
    expect(practiceFirst.length).toBeGreaterThan(0);
    const languages = new Set<string>();
    for (const a of practiceFirst) {
      const p = await practice.forActivity(learner, a.id);
      const template = templates.find((t) => t.id === a.template)!;
      languages.add(p.template.language);
      expect(p).toMatchObject({ activityId: a.id, graded: false, mode: 'lesson_practice', completesActivity: true, delivery: { delivered: false, classroomAssignmentId: null }, assignment: { id: a.template }, template: { language: template.constraints.language } });
      expect(p.assignment.instructions).toBe(template.instructions);
      expect(p.template.simulationCriteria).toEqual(template.constraints.simulationCriteria);
      expect(p.template.hints).toEqual(template.constraints.hints);
      expect(p.template.starterCode ?? p.template.starterWorkspace).toBeTruthy();
    }
    // a practical of a locked module cannot be opened or run (Module 2 prerequisite is enforced)
    const lockedPractice = defined.find((a) => a.ordinal === 2 && a.type === 'guided_practice')!;
    await expect(practice.forActivity(learner, lockedPractice.id)).rejects.toBeInstanceOf(ConflictException);

    // ---- a failing run completes nothing; a passing MuJoCo run completes the activity ----
    const runOnce = async (activityId: string, pass: boolean) => {
      const p = await practice.forActivity(learner, activityId);
      const created = await lab.create(learner, { organizationId: p.organizationId, activityId, source: 'robot.home()\n', idempotencyKey: `k-${randomUUID()}` }) as { id: string };
      const claimed = await lab.claim(device);
      expect(claimed?.id).toBe(created.id);
      await lab.progress(device, created.id, 'SIMULATING');
      const run = passingRun(pass ? p.template.simulationCriteria as Record<string, unknown> : { requiredOps: ['home'] });
      const reported = await lab.result(device, created.id, { status: 'completed', plan: run.plan, simulation: run.simulation }) as unknown as { result: { evaluation: { verdict: string } } };
      return reported.result.evaluation.verdict;
    };
    const failingTarget = practiceFirst[0]!;
    // (a criteria set the run cannot satisfy: an op the plan never uses)
    const failing = await practice.forActivity(learner, failingTarget.id);
    const bad = await lab.create(learner, { organizationId: failing.organizationId, activityId: failingTarget.id, source: 'robot.home()\n', idempotencyKey: `k-${randomUUID()}` }) as { id: string };
    await lab.claim(device); await lab.progress(device, bad.id, 'SIMULATING');
    const wrong = passingRun({ requiredOps: ['home'] }); wrong.plan.steps = [{ op: 'wait', seconds: 1 }];
    await lab.result(device, bad.id, { status: 'completed', plan: wrong.plan, simulation: wrong.simulation });
    expect((await statuses()).find((a) => a.activityId === failingTarget.id)!.status).toBe('not_started');

    for (const a of practiceFirst) expect(await runOnce(a.id, true)).toBe('PASS');
    expect(await done()).toBe(readings.length + practiceFirst.length);

    // ---- no graded record, no Gradebook row, no classroom assignment was created ----
    for (const table of ['learning_assignment_attempts', 'learning_submissions']) {
      const [{ n }] = await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int n FROM public.${table} WHERE ${table === 'learning_submissions' ? 'learner_user_id' : 'learner_user_id'}=$1::uuid`, s.user.id);
      expect(n).toBe(0);
    }
    const [{ n: deliveries }] = await db.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int n FROM public.learning_classroom_assignments WHERE classroom_id=$1::uuid`, room.id);
    expect(deliveries).toBe(0);

    // ---- Module 1 complete -> Module 2 opens (prerequisite M01 with minimum score 60 still in force) ----
    const afterFirst = await lessonsOf();
    expect(afterFirst[0]).toMatchObject({ status: 'completed', progressPercent: 100 });
    expect(afterFirst[1]!.status).not.toBe('locked');
    expect(afterFirst[1]!.prerequisite).toEqual([expect.objectContaining({ required: true, minimumScore: 60 })]);
    expect(languages.size).toBeGreaterThan(0);

    // ---- Module 2: practice opens in its language; the graded simulation needs an Instructor's delivery and says so ----
    const secondPractice = defined.filter((a) => a.ordinal === 2 && a.type === 'guided_practice');
    for (const a of secondPractice) expect(await runOnce(a.id, true)).toBe('PASS');
    const gated = defined.filter((a) => a.ordinal === 2 && a.type === 'simulation');
    for (const a of gated) {
      const p = await practice.forActivity(learner, a.id);
      expect(p).toMatchObject({ mode: 'classroom_assignment', completesActivity: false, notice: { code: 'ASSIGNMENT_NOT_DELIVERED' }, delivery: { delivered: false } });
      const created = await lab.create(learner, { organizationId: p.organizationId, activityId: a.id, source: 'robot.home()\n', idempotencyKey: `k-${randomUUID()}` }) as { id: string };
      await lab.claim(device); await lab.progress(device, created.id, 'SIMULATING');
      const run = passingRun(p.template.simulationCriteria as Record<string, unknown>);
      await lab.result(device, created.id, { status: 'completed', plan: run.plan, simulation: run.simulation });
      expect((await statuses()).find((x) => x.activityId === a.id)!.status).toBe('not_started'); // a practice run is never a graded hand-in
    }
    const secondReadings = defined.filter((a) => a.type === 'reading' && a.ordinal !== 1 || (a.type === 'reading' && a.lesson_id !== defined[0]!.lesson_id));
    for (const r of secondReadings.filter((x) => x.lesson_id !== defined[0]!.lesson_id)) await activities.completeSelfReport(learner, r.id);
    const finalLessons = await lessonsOf();
    expect(finalLessons[1]!.status).not.toBe('completed');   // the Instructor-delivered capstone is still open
    const finalDone = await done();
    expect(finalDone).toBe(defined.length - gated.length);
    // progress survives a fresh read (no in-memory state): same numbers
    expect(await done()).toBe(finalDone);
  });
});
