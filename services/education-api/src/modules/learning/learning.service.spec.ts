import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { COURSE_SYNC_TRANSACTION_OPTIONS } from "./course-sync-transaction";
import { LearningService } from "./learning.service";

const user = {
  authUserId: "auth-1", vistaUserId: "user-1", email: "student@vista.test", status: "active",
  systemRoleCodes: [], systemPermissions: [],
  memberships: [{ id:"member-1", organizationId:"org-1", roleCode:"student", status:"active", permissions:["learning.work.write"] }],
};

describe("LearningService assignment delivery", () => {
  const queryRaw = jest.fn();
  const executeRaw = jest.fn();
  const transaction = jest.fn();
  const assertStudentClassroomAccess = jest.fn();
  const assertTeacherClassroomAccess = jest.fn();
  const service = new LearningService(
    { $queryRaw: queryRaw, $transaction: transaction } as never,
    { assertStudentClassroomAccess, assertTeacherClassroomAccess, isSystemAdministrator: () => false, authoringOrganizationIds: () => [], canAuthorOrganization: () => false } as never,
  );

  beforeEach(() => {
    queryRaw.mockReset(); executeRaw.mockReset(); transaction.mockReset(); assertStudentClassroomAccess.mockReset(); assertTeacherClassroomAccess.mockReset();
    assertStudentClassroomAccess.mockResolvedValue(undefined);
    assertTeacherClassroomAccess.mockResolvedValue(undefined);
  });

  it('returns only the current student’s active classroom memberships and active offering context', async () => {
    queryRaw.mockResolvedValue([{ classroomId: 'class-a', school: 'Vista', classroom: 'Practice', instructor: 'Lan', course: 'Blockly 2' }]);
    await expect(service.classroomContext(user as never)).resolves.toEqual([{ classroomId: 'class-a', school: 'Vista', classroom: 'Practice', instructor: 'Lan', course: 'Blockly 2' }]);
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('mine.user_id=?::uuid');
    expect(sql).toContain("mine.classroom_role='student'");
    expect(sql).toContain("mine.status='active'");
    expect(sql).toContain("m.status='active'");
    expect(sql).toContain("c.status='active'");
    expect(sql).toContain("offering.status='active'");
    expect(sql).toContain('c.organization_id=m.organization_id');
  });

  it('lists only published canonical quizzes eligible for this classroom course', async () => {
    queryRaw.mockResolvedValue([]);
    await service.publishedQuizzes(user as never, 'class-a');
    expect(assertTeacherClassroomAccess).toHaveBeenCalledWith(user, 'class-a');
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain("act.status='published'");
    expect(sql).toContain("co.status='published'");
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain("c.status='active'");
  });

  it('tells a learner why an assignment of a locked module cannot be worked on, and says nothing to the teacher', async () => {
    const classroomSpy = jest.spyOn(LearningService.prototype as never, 'classroom' as never).mockResolvedValue(undefined as never);
    const canManageClassroom = jest.fn().mockResolvedValue(false);
    const assertPrerequisites = jest.fn().mockRejectedValue(new ConflictException({ code: 'PREREQUISITE_NOT_COMPLETED', message: 'Complete Module 1 before starting this lesson.' }));
    const gated = new LearningService({ $queryRaw: queryRaw } as never, { canManageClassroom } as never, { assertPrerequisites } as never);
    queryRaw.mockResolvedValueOnce([{ classroom_id: 'class-a' }]).mockResolvedValueOnce([{ id: 'delivery-a', lesson_id: 'lesson-2' }]);
    await expect(gated.assignment(user as never, 'delivery-a')).resolves.toMatchObject({ lock_reason: 'Complete Module 1 before starting this lesson.' });
    canManageClassroom.mockResolvedValue(true);
    queryRaw.mockResolvedValueOnce([{ classroom_id: 'class-a' }]).mockResolvedValueOnce([{ id: 'delivery-a', lesson_id: 'lesson-2' }]);
    await expect(gated.assignment(user as never, 'delivery-a')).resolves.toMatchObject({ lock_reason: null });
    expect(assertPrerequisites).toHaveBeenCalledTimes(1);
    classroomSpy.mockRestore();
  });

  it('returns the grading rubric in the student-visible assignment payload (published deliveries only for learners)', async () => {
    const classroomSpy = jest.spyOn(service as never, 'classroom' as never).mockResolvedValue(undefined as never);
    (service as unknown as { scope: { canManageClassroom: jest.Mock } }).scope.canManageClassroom = jest.fn().mockResolvedValue(false);
    queryRaw.mockResolvedValueOnce([{ classroom_id: 'class-a' }]).mockResolvedValueOnce([{ id: 'delivery-a', rubric: [{ title: 'Clarity', maxPoints: 6 }] }]);
    const result = await service.assignment(user as never, 'delivery-a') as unknown as { rubric: unknown[] };
    expect(result.rubric).toHaveLength(1);
    const sql = (queryRaw.mock.calls[1][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('learning_rubric_criteria');
    expect(sql).toContain('AS rubric');
    expect(sql).toContain("ca.status='published'");
    expect(sql).toContain('learning_enrollments');
    expect(sql).toContain("e.learner_user_id=?::uuid");
    expect(sql).toContain("e.status='active'");
    classroomSpy.mockRestore();
  });

  it('creates a draft delivery referencing the canonical assignment without cloning it', async () => {
    const txQuery = jest.fn().mockResolvedValueOnce([{ id: 'canonical-quiz', lesson_id: 'lesson-a' }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'delivery-a', status: 'draft', assignment_id: 'canonical-quiz' }]);
    transaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work({ $queryRaw: txQuery }));
    await expect(service.createQuizDelivery(user as never, 'class-a', { canonicalAssignmentId: 'canonical-quiz', maxAttempts: 2 })).resolves.toMatchObject({ id: 'delivery-a', status: 'draft', assignment_id: 'canonical-quiz' });
    expect(txQuery).toHaveBeenCalledTimes(3);
    expect((txQuery.mock.calls[2][0] as TemplateStringsArray).join('?')).toContain('INSERT INTO public.learning_classroom_assignments');
    expect((txQuery.mock.calls[2][0] as TemplateStringsArray).join('?')).not.toContain('INSERT INTO public.learning_assignments');
    expect((txQuery.mock.calls[0][0] as TemplateStringsArray).join('?')).toContain("c.status='active'");
  });

  it.each([
    ['the delivery limit wins over the course limit', 2, 5, 2],
    ['the course limit applies when the delivery gives none', undefined, 5, 5],
    ['unlimited when neither sets one', undefined, null, null],
  ])('quiz attempts: %s', async (_name, given, courseDefault, stored) => {
    const txQuery = jest.fn().mockResolvedValueOnce([{ id: 'canonical-quiz', lesson_id: 'lesson-a', default_attempts: courseDefault }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'delivery-a' }]);
    transaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work({ $queryRaw: txQuery }));
    await service.createQuizDelivery(user as never, 'class-a', { canonicalAssignmentId: 'canonical-quiz', maxAttempts: given });
    expect(txQuery.mock.calls[2].at(-1)).toBe(stored);
  });

  it('rejects a duplicate canonical quiz delivery and does not insert a second row', async () => {
    const txQuery = jest.fn().mockResolvedValueOnce([{ id: 'canonical-quiz', lesson_id: 'lesson-a' }]).mockResolvedValueOnce([{ id: 'delivery-existing' }]);
    transaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work({ $queryRaw: txQuery }));
    await expect(service.createQuizDelivery(user as never, 'class-a', { canonicalAssignmentId: 'canonical-quiz' })).rejects.toBeInstanceOf(ConflictException);
    expect(txQuery).toHaveBeenCalledTimes(2);
  });

  it('rejects invalid delivery date ordering', async () => {
    await expect(service.createQuizDelivery(user as never, 'class-a', { canonicalAssignmentId: 'canonical-quiz', availableFrom: '2026-11-10T10:00:00Z', dueAt: '2026-11-09T10:00:00Z' })).rejects.toBeInstanceOf(BadRequestException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('includes only published courses in the learner catalogue query', async () => {
    queryRaw.mockResolvedValueOnce([]);
    await service.courses(user as never, { page: 1, pageSize: 20 });
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain("c.status='published'");
  });

  it('loads a requested course by ID instead of depending on the first catalogue page', async () => {
    queryRaw.mockResolvedValueOnce([{ id:'course-109', title:'Older course', status:'published' }]);
    await expect(service.course(user as never, 'course-109')).resolves.toMatchObject({ id:'course-109' });
    const sql=(queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('WHERE c.id=');
    expect(sql).toContain("c.status='published'");
    expect(sql).not.toContain('LIMIT');
  });

  it('reorders lessons without relying on a deferrable unique constraint', async () => {
    const lessons = { findMany: jest.fn().mockResolvedValue([{ id: 'lesson-1' }, { id: 'lesson-2' }]), update: jest.fn().mockResolvedValue({}) };
    const tx = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'course-1' }]), $executeRaw: jest.fn(), learning_lessons: lessons };
    const reorderService = new LearningService(
      { $queryRaw: jest.fn().mockResolvedValue([{ status: 'draft' }]), learning_courses: { findUnique: jest.fn().mockResolvedValue({ id: 'course-1', status: 'draft', organization_id: null }) }, learning_lessons: lessons, $transaction: jest.fn(async (work) => work(tx)) } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never,
    );
    await reorderService.reorderCourseLessons({ ...user, systemPermissions: ['org.manage'] } as never, 'course-1', ['lesson-2', 'lesson-1']);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(lessons.update).toHaveBeenCalledTimes(2);
  });

  it("returns classroom curriculum identity with delivery options", async () => {
    const curriculumQuery = jest.fn().mockResolvedValue([{
      course_id: "course-1", course_title: "Robotics Foundations", lesson_id: "lesson-1", lesson_title: "Gripper",
    }]);
    const curriculumService = new LearningService(
      { $queryRaw: curriculumQuery } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(curriculumService.deliveryOptions(user, "class-1")).resolves.toEqual([
      expect.objectContaining({ course_id: "course-1", course_title: "Robotics Foundations" }),
    ]);
    const sql = String(curriculumQuery.mock.calls[0][0]);
    expect(sql).toContain("co.id AS course_id");
    expect(sql).toContain("co.title AS course_title");
  });

  it("derives learner identity from CurrentUser and creates the next own attempt", async () => {
    queryRaw.mockResolvedValue([{ classroom_id:"class-a", max_attempts:3 }]);
    transaction.mockImplementation(async (work) => work({
      $executeRaw: executeRaw.mockResolvedValue(undefined),
      $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ n:2, existing:1 }]).mockResolvedValueOnce([{ id:"attempt-2", learner_user_id:"user-1", attempt_number:2 }]),
    }));
    const result = await service.startAttempt(user, "classroom-assignment-a");
    expect(assertStudentClassroomAccess).toHaveBeenCalledWith(user, "class-a");
    expect(result).toEqual({ id:"attempt-2", learner_user_id:"user-1", attempt_number:2 });
    const deliverySql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join("?");
    expect(deliverySql).toContain("learning_enrollments");
    expect(deliverySql).toContain("enrollment.course_id=lesson.course_id");
    expect(deliverySql).toContain("enrollment.offering_id=offering.id");
    expect(deliverySql).toContain("enrollment.classroom_id=classroom.id");
  });

  it("returns current learning only from an active enrollment matching course, offering, and classroom", async () => {
    const scopedQuery = jest.fn().mockResolvedValue([]);
    const scopedService = new LearningService({ $queryRaw: scopedQuery } as never, {} as never);
    await scopedService.myLearning(user);
    const sql = (scopedQuery.mock.calls[0][0] as TemplateStringsArray).join("?");
    expect(sql).toContain("learning_enrollments");
    expect(sql).toContain("e.course_id=co.id");
    expect(sql).toContain("e.offering_id=o.id");
    expect(sql).toContain("e.classroom_id=c.id");
    expect(sql).toContain("e.status='active'");
  });

  it("lists learner courses only through one exact active authoritative delivery chain", async () => {
    const scopedQuery = jest.fn().mockResolvedValue([]);
    const scopedService = new LearningService(
      { $queryRaw: scopedQuery } as never,
      { classroomIds: jest.fn().mockResolvedValue([]), isSystemAdministrator: jest.fn().mockReturnValue(false), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockReturnValue(false) } as never,
    );

    await scopedService.courses(user, { page: 1, pageSize: 20 });

    const sql = (scopedQuery.mock.calls[0][0] as TemplateStringsArray).join("?");
    expect(sql).toContain("EXISTS");
    expect(sql).toContain("e.course_id=c.id");
    expect(sql).toContain("o.id=e.offering_id");
    expect(sql).toContain("cl.id=e.classroom_id");
    expect(sql).toContain("cl.offering_id=o.id");
    expect(sql).not.toContain("OR m.id IS NOT NULL");
  });

  it("rejects direct reads of a locked lesson before returning its content", async () => {
    const lockedQuery = jest.fn()
      .mockResolvedValueOnce([{ id: "lesson-2", course_id: "course-1", title: "Move", content: {}, ordinal: 2, created_at: new Date() }])
      .mockResolvedValueOnce([{ id: "course-1", title: "Robotics Fundamentals" }]);
    const lockedService = new LearningService(
      { $queryRaw: lockedQuery } as never,
      { classroomIds: jest.fn().mockResolvedValue([]), isSystemAdministrator: jest.fn().mockReturnValue(false), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockReturnValue(false) } as never,
      { coursePath: jest.fn().mockResolvedValue({ lessons: [{ id: "lesson-2", status: "locked", lockReason: "Complete L1" }] }) } as never,
    );

    await expect(lockedService.lesson(user, "lesson-2")).rejects.toBeInstanceOf(ConflictException);
    expect(lockedQuery).toHaveBeenCalledTimes(2);
  });

  it("fails closed when the authoritative progression path cannot be resolved", async () => {
    const pathFailure = new Error("progression unavailable");
    const scopedQuery = jest.fn()
      .mockResolvedValueOnce([{ id: "lesson-2", course_id: "course-1", title: "Move", content: {}, ordinal: 2, created_at: new Date() }])
      .mockResolvedValueOnce([{ id: "course-1", title: "Robotics Fundamentals" }]);
    const scopedService = new LearningService(
      { $queryRaw: scopedQuery } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(false), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockReturnValue(false) } as never,
      { coursePath: jest.fn().mockRejectedValue(pathFailure) } as never,
    );

    await expect(scopedService.lesson(user, "lesson-2")).rejects.toBe(pathFailure);
    expect(scopedQuery).toHaveBeenCalledTimes(2);
  });

  it("returns the existing in-progress attempt for an idempotent retry",async()=>{queryRaw.mockResolvedValue([{classroom_id:"class-a",max_attempts:3}]);const existing={id:"attempt-1",classroom_assignment_id:"classroom-assignment-a",learner_user_id:"user-1",attempt_number:1,status:"in_progress",started_at:new Date()};transaction.mockImplementation(async work=>work({$executeRaw:executeRaw,$queryRaw:jest.fn().mockResolvedValueOnce([existing])}));await expect(service.startAttempt(user,"classroom-assignment-a")).resolves.toEqual(existing);});

  it("hides unpublished or unavailable assignments", async () => {
    queryRaw.mockResolvedValue([]);
    await expect(service.startAttempt(user, "classroom-assignment-a")).rejects.toBeInstanceOf(NotFoundException);
    expect(assertStudentClassroomAccess).not.toHaveBeenCalled();
  });

  it("denies an attempt once its classroom-assignment limit is reached", async () => {
    queryRaw.mockResolvedValue([{ classroom_id:"class-a", max_attempts:1 }]);
    transaction.mockImplementation(async (work) => work({
      $executeRaw: executeRaw.mockResolvedValue(undefined),
      $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ n:2, existing:1 }]),
    }));
    await expect(service.startAttempt(user, "classroom-assignment-a")).rejects.toMatchObject({ response: { code: "ATTEMPT_LIMIT_REACHED" } }); // a clear 409, no longer a misleading 404
  });

  it("creates assignment content and classroom delivery atomically as a draft", async () => {
    const assertTeacherClassroomAccess = jest.fn().mockResolvedValue(undefined);
    const rootQuery = jest.fn().mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }]);
    const txQuery = jest.fn()
      .mockResolvedValueOnce([{ id: "assignment-1" }])
      .mockResolvedValueOnce([{ id: "delivery-1", assignment_id: "assignment-1", status: "draft", published_by: null }]);
    const transaction = jest.fn(async (work) => work({ $queryRaw: txQuery }));
    const draftService = new LearningService(
      { $queryRaw: rootQuery, $transaction: transaction } as never,
      { assertTeacherClassroomAccess } as never,
    );

    const result = await draftService.createAssignment(user, "class-1", {
      lessonId: "lesson-1", title: "Draft challenge", instructions: "Build it",
    });

    expect(assertTeacherClassroomAccess).toHaveBeenCalledWith(user, "class-1");
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(txQuery).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ id: "delivery-1", status: "draft", published_by: null });
    expect(String(txQuery.mock.calls[1][0])).toContain("draft");
  });

  it("copies the persisted rubric of the lesson's latest same-organization assignment in the creating statement", async () => {
    const rootQuery = jest.fn().mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }]);
    const txQuery = jest.fn()
      .mockResolvedValueOnce([{ id: "assignment-1" }])
      .mockResolvedValueOnce([{ id: "delivery-1", assignment_id: "assignment-1", status: "draft", published_by: null }]);
    const draftService = new LearningService(
      { $queryRaw: rootQuery, $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await draftService.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "Gripper", instructions: "x" });
    const [strings, ...values] = txQuery.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join("?");
    expect(sql).toContain("INSERT INTO public.learning_rubric_criteria");
    expect(sql).toContain("source.organization_id=");
    expect(values).toContain("org-1");
    expect(values).toContain(true); // not a quiz: the rubric is inherited
    // still exactly two statements: the content+rubric statement and the draft delivery
    expect(txQuery).toHaveBeenCalledTimes(2);
  });

  describe("a Python practical made from a course template", () => {
    const templateId = "11111111-1111-4111-8111-111111111111";
    const build = (templateRows: unknown[]) => {
      const txQuery = jest.fn()
        .mockResolvedValueOnce(templateRows)
        .mockResolvedValueOnce([{ id: "assignment-1" }])
        .mockResolvedValueOnce([{ id: "delivery-1", assignment_id: "assignment-1", status: "draft" }]);
      const svc = new LearningService(
        { $queryRaw: jest.fn().mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }]), $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
        { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
      );
      return { svc, txQuery };
    };
    const template = { id: templateId, constraints: { language: "python", hints: ["idea", "commands", "example"], hintsEnabled: true } };
    const constraintsOf = (values: unknown[]) => JSON.parse(values.find((v) => typeof v === "string" && v.startsWith("{")) as string);

    it("copies hints, rubric and the Python setup by template ID, whatever the assignment is called", async () => {
      const { svc, txQuery } = build([template]);
      await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "A completely different name", templateAssignmentId: templateId });
      const [lookup, ...lookupValues] = txQuery.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      expect(lookup.join("?")).not.toContain("title=");
      expect(lookup.join("?")).toContain("NOT classroom_authored");
      expect(lookupValues).toEqual([templateId, "lesson-1"]);
      const [, ...values] = txQuery.mock.calls[1] as [TemplateStringsArray, ...unknown[]];
      expect(constraintsOf(values)).toEqual({ language: "python", templateId, hints: ["idea", "commands", "example"], hintsEnabled: true });
      expect(values).toContain(templateId); // the rubric is copied from the template
    });
    it("refuses a template that does not belong to the module", async () => {
      const { svc, txQuery } = build([]);
      await expect(svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: templateId })).rejects.toBeInstanceOf(NotFoundException);
      expect(txQuery).toHaveBeenCalledTimes(1);
    });
    it("accepts the instructor's own hints on a practical without a template", async () => {
      const txQuery = jest.fn().mockResolvedValueOnce([{ id: "assignment-1" }]).mockResolvedValueOnce([{ id: "delivery-1" }]);
      const svc = new LearningService(
        { $queryRaw: jest.fn().mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }]), $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
        { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
      );
      await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "My practical", language: "python", hints: ["mine"] });
      const [, ...values] = txQuery.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      expect(constraintsOf(values)).toEqual({ language: "python", hints: ["mine"], hintsEnabled: true });
    });
    it("does not attach any template to an assignment that merely has the same title", async () => {
      const txQuery = jest.fn().mockResolvedValueOnce([{ id: "assignment-1" }]).mockResolvedValueOnce([{ id: "delivery-1" }]);
      const svc = new LearningService(
        { $queryRaw: jest.fn().mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }]), $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
        { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
      );
      await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "SO-101 Basic Joint and Gripper Control", language: "python" });
      const [, ...values] = txQuery.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      expect(constraintsOf(values)).toEqual({ language: "python" });
      expect(txQuery).toHaveBeenCalledTimes(2);
    });
  });

  it("inherits the curriculum blocks and target of a challenge's canonical assignment so the student toolbox can satisfy the challenge", async () => {
    const rootQuery = jest.fn().mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }]).mockResolvedValueOnce([{ id: "challenge-1" }]);
    const target = { frame: "learning_preview_v1", arm: "left", position: { x: 240, y: 220, z: 120 } };
    const txQuery = jest.fn()
      .mockResolvedValueOnce([{ allowed_blocks: ["arm.select", "home", "preview.move_xyz", "wait"], constraints: { kind: "symbolic_program", target } }])
      .mockResolvedValueOnce([{ id: "assignment-1" }])
      .mockResolvedValueOnce([{ id: "delivery-1", status: "draft" }]);
    const draftService = new LearningService(
      { $queryRaw: rootQuery, $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await draftService.createAssignment(user, "class-1", { lessonId: "lesson-1", challengeId: "challenge-1", title: "Reach Target A", attachmentsEnabled: true });
    const [templateStrings] = txQuery.mock.calls[0] as [TemplateStringsArray];
    expect(templateStrings.join("?")).toContain("constraints->>'kind'='symbolic_program'");
    const insertValues = (txQuery.mock.calls[1] as unknown[]).slice(1);
    expect(insertValues).toContain(JSON.stringify(["arm.select", "home", "preview.move_xyz", "wait"]));
    expect(insertValues).toContain(JSON.stringify({ kind: "symbolic_program", target, attachments: { enabled: true } }));
  });

  it("never gives a Question Bank quiz an inherited rubric", async () => {
    const rootQuery = jest.fn().mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }]);
    const txQuery = jest.fn().mockResolvedValueOnce([{ id: "assignment-1" }]).mockResolvedValueOnce([{ id: "delivery-1" }]);
    const draftService = new LearningService(
      { $queryRaw: rootQuery, $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await draftService.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "Quiz", quizPassPercent: 80 });
    const values = (txQuery.mock.calls[0] as unknown[]).slice(1);
    expect(values).toContain(false);
  });

  it("rolls back assignment content when classroom delivery creation fails", async () => {
    const rootQuery = jest.fn().mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }]);
    const txQuery = jest.fn().mockResolvedValueOnce([{ id: "assignment-1" }]).mockRejectedValueOnce(new Error("delivery failed"));
    const transaction = jest.fn(async (work) => work({ $queryRaw: txQuery }));
    const draftService = new LearningService(
      { $queryRaw: rootQuery, $transaction: transaction } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(draftService.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "Draft" }))
      .rejects.toThrow("delivery failed");
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(rootQuery).toHaveBeenCalledTimes(1);
  });

  it("rejects a challenge that is not a published organization or global Blockly challenge", async () => {
    const rootQuery = jest.fn()
      .mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }])
      .mockResolvedValueOnce([]);
    const draftService = new LearningService(
      { $queryRaw: rootQuery, $transaction: jest.fn() } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(draftService.createAssignment(user, "class-1", {
      lessonId: "lesson-1", challengeId: "challenge-1", title: "Draft",
    })).rejects.toBeInstanceOf(NotFoundException);
  });

  it("requires symbolic success conditions when classifying a Blockly challenge as schematic-compatible", async () => {
    const rootQuery = jest.fn()
      .mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }])
      .mockResolvedValueOnce([]);
    const draftService = new LearningService(
      { $queryRaw: rootQuery, $transaction: jest.fn() } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(draftService.createAssignment(user, "class-1", {
      lessonId: "lesson-1", challengeId: "challenge-without-symbolic-rules", title: "Draft",
    })).rejects.toBeInstanceOf(NotFoundException);
    expect(String(rootQuery.mock.calls[1][0])).toContain("learning_challenge_conditions");
  });

  it("publishes a draft and records the authenticated instructor", async () => {
    const txQuery = jest.fn()
      .mockResolvedValueOnce([{ id: "delivery-1", status: "draft", classroom_status: "active" }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "delivery-1", assignment_id: "assignment-1", status: "published", published_by: "user-1" }]);
    const transaction = jest.fn(async (work) => work({ $queryRaw: txQuery }));
    const publishService = new LearningService(
      { $transaction: transaction } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await (publishService as unknown as { publishAssignment: Function }).publishAssignment(user, "class-1", "assignment-1");

    expect(result).toMatchObject({ status: "published", published_by: "user-1" });
    expect(txQuery).toHaveBeenCalledTimes(3);
  });

  it("returns the authoritative state when publishing an already published assignment", async () => {
    const txQuery = jest.fn()
      .mockResolvedValueOnce([{ id: "delivery-1", status: "published", classroom_status: "active" }])
      .mockResolvedValueOnce([{ id: "delivery-1", status: "published" }]);
    const transaction = jest.fn(async (work) => work({ $queryRaw: txQuery }));
    const publishService = new LearningService(
      { $transaction: transaction } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await (publishService as unknown as { publishAssignment: Function }).publishAssignment(user, "class-1", "assignment-1");

    expect(result).toMatchObject({ status: "published" });
    expect(txQuery).toHaveBeenCalledTimes(2);
  });

  it("refuses to publish an assignment to an archived classroom", async () => {
    const txQuery = jest.fn().mockResolvedValueOnce([{ id: "delivery-1", status: "draft", classroom_status: "archived" }]);
    const publishService = new LearningService(
      { $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );
    await expect((publishService as unknown as { publishAssignment: Function }).publishAssignment(user, "class-1", "assignment-1"))
      .rejects.toBeInstanceOf(ConflictException);
    expect(txQuery).toHaveBeenCalledTimes(1);
  });

  it.each(["closed", "archived"])("rejects publishing from %s", async (status) => {
    const txQuery = jest.fn().mockResolvedValueOnce([{ id: "delivery-1", status }]);
    const publishService = new LearningService(
      { $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect((publishService as unknown as { publishAssignment: Function }).publishAssignment(user, "class-1", "assignment-1"))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it.each([
    "a student",
    "an instructor outside the classroom",
    "an instructor from another organization",
  ])("denies create and publish for %s", async () => {
    const denied = jest.fn().mockRejectedValue(new NotFoundException("Classroom was not found."));
    const deniedService = new LearningService(
      { $queryRaw: jest.fn(), $transaction: jest.fn() } as never,
      { assertTeacherClassroomAccess: denied } as never,
    );

    await expect(deniedService.createAssignment(user, "forged-class", { lessonId: "lesson-1", title: "Draft" }))
      .rejects.toBeInstanceOf(NotFoundException);
    await expect((deniedService as unknown as { publishAssignment: Function }).publishAssignment(user, "forged-class", "forged-assignment"))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  it("does not reveal an assignment from another classroom", async () => {
    const txQuery = jest.fn().mockResolvedValueOnce([]);
    const publishService = new LearningService(
      { $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );

    await expect((publishService as unknown as { publishAssignment: Function }).publishAssignment(user, "class-1", "assignment-from-class-2"))
      .rejects.toBeInstanceOf(NotFoundException);
  });

  describe("evidence attachments setting", () => {
    const build = (constraints: unknown) => {
      const update = jest.fn().mockResolvedValue({ id: "a-1" });
      const findUnique = jest.fn().mockResolvedValue({ constraints });
      const svc = new LearningService(
        { $queryRaw: jest.fn().mockResolvedValue([{ classroom_id: "class-1" }]), learning_assignments: { update, findUnique } } as never,
        { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
      );
      return { svc, update };
    };
    it("lets an instructor enable attachments on a programming assignment without dropping its other constraints", async () => {
      const { svc, update } = build({ kind: "symbolic_program", note: "keep" });
      await svc.updateAssignment(user, "class-1", "a-1", { attachmentsEnabled: true });
      expect(update.mock.calls[0][0].data.constraints).toEqual({ kind: "symbolic_program", note: "keep", attachments: { enabled: true } });
    });
    it("can switch attachments off again", async () => {
      const { svc, update } = build({ attachments: { enabled: true } });
      await svc.updateAssignment(user, "class-1", "a-1", { attachmentsEnabled: false });
      expect(update.mock.calls[0][0].data.constraints).toEqual({ attachments: { enabled: false } });
    });
    it("refuses attachments on machine-graded quizzes and physical labs", async () => {
      for (const kind of ["knowledge_check", "physical_lab"]) {
        const { svc, update } = build({ kind });
        await expect(svc.updateAssignment(user, "class-1", "a-1", { attachmentsEnabled: true })).rejects.toBeInstanceOf(BadRequestException);
        expect(update).not.toHaveBeenCalled();
      }
    });
    it("a title-only edit leaves constraints untouched", async () => {
      const { svc, update } = build({ attachments: { enabled: true } });
      await svc.updateAssignment(user, "class-1", "a-1", { title: "New" });
      expect(update.mock.calls[0][0].data).toEqual({ title: "New" });
    });
    it("renaming a practical made from a template keeps its hints, template and settings", async () => {
      const { svc, update } = build({ language: "python", templateId: "t-1", hints: ["a"], hintsEnabled: true });
      await svc.updateAssignment(user, "class-1", "a-1", { title: "Renamed" });
      expect(update.mock.calls[0][0].data).toEqual({ title: "Renamed" });   // constraints are not rewritten; rubric rows are keyed by assignment id
    });
    it("keeps edited and switched-off hints when the practical is renamed or other settings are saved", async () => {
      const edited = { language: "python", templateId: "t-1", hints: ["my own"], hintsEnabled: false };
      const renamed = build(edited);
      await renamed.svc.updateAssignment(user, "class-1", "a-1", { title: "Renamed", instructions: "New text" });
      expect(renamed.update.mock.calls[0][0].data).toEqual({ title: "Renamed", instructions: "New text" });
      const saved = build(edited);                                   // what the editor's Save Draft sends
      await saved.svc.updateAssignment(user, "class-1", "a-1", { title: "Renamed", requiresDesktop: false });
      expect(saved.update.mock.calls[0][0].data.constraints).toEqual(edited);   // nothing is read back from the template
    });
    it("lets a Python assignment made without a template get its own hints", async () => {
      const { svc, update } = build({ language: "python" });
      await svc.updateAssignment(user, "class-1", "a-1", { hints: ["mine"] });
      expect(update.mock.calls[0][0].data.constraints).toEqual({ language: "python", hints: ["mine"] });
    });
    it("lets an instructor edit or switch off the hints of a Python assignment, keeping its other constraints", async () => {
      const { svc, update } = build({ language: "python", hints: ["old"], hintsEnabled: true });
      await svc.updateAssignment(user, "class-1", "a-1", { hints: [" one ", "", "two"], hintsEnabled: false });
      expect(update.mock.calls[0][0].data.constraints).toEqual({ language: "python", hints: ["one", "two"], hintsEnabled: false });
    });
    it("refuses hints on an assignment that is not a Python practical", async () => {
      const { svc, update } = build({ kind: "symbolic_program" });
      await expect(svc.updateAssignment(user, "class-1", "a-1", { hintsEnabled: false })).rejects.toBeInstanceOf(BadRequestException);
      expect(update).not.toHaveBeenCalled();
    });
  });

  it("denies editing shared assignment content unless the instructor can manage every delivery", async () => {
    const assertTeacherClassroomAccess = jest.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new NotFoundException("Classroom was not found."));
    const update = jest.fn();
    const sharedService = new LearningService(
      { $queryRaw: jest.fn().mockResolvedValue([{ classroom_id: "class-1" }, { classroom_id: "class-other-org" }]), learning_assignments: { update } } as never,
      { assertTeacherClassroomAccess } as never,
    );

    await expect(sharedService.updateAssignment(user, "class-1", "assignment-shared", { title: "Forged edit" }))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(assertTeacherClassroomAccess).toHaveBeenNthCalledWith(1, user, "class-1");
    expect(assertTeacherClassroomAccess).toHaveBeenNthCalledWith(2, user, "class-other-org");
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps drafts hidden and returns published work from the authoritative learner query", async () => {
    const studentQuery = jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{ classroom_assignment_id: "delivery-1", title: "Published" }]);
    const studentService = new LearningService(
      { $queryRaw: studentQuery } as never,
      {} as never,
    );

    await expect(studentService.myLearning(user)).resolves.toEqual([]);
    await expect(studentService.myLearning(user)).resolves.toEqual([{ classroom_assignment_id: "delivery-1", title: "Published" }]);
    for (const [template] of studentQuery.mock.calls) {
      const sql = String(template);
      expect(sql).toContain("ca.status='published'");
      expect(sql).toContain("cm.classroom_role='student'");
      expect(sql).toContain("m.organization_id=c.organization_id");
      expect(sql).toContain("due_at");
      expect(sql).toContain("challenge_title");
      expect(sql).toContain("score");
      expect(sql).toContain("score_max");
      expect(sql).toContain("assessment_max");
      expect(sql).toContain("rc.assignment_id=ca.assignment_id");   // D-15: the maximum counts EVERY rubric criterion, not only the scored rows
      expect(sql).toContain("teacher_feedback");
      expect(sql).toContain("status");
    }
  });

  it("returns enriched lesson read model with normalized content, objectives, and progression status", async () => {
    const lessonQuery = jest.fn()
      .mockResolvedValueOnce([{ id: "lesson-1", course_id: "course-1", title: "Meet Your Robot", content: { version: 1, summary: "Identify safe robot-lab behavior" }, ordinal: 1, created_at: new Date() }]) // lesson
      .mockResolvedValueOnce([{ id: "course-1", title: "Robotics Fundamentals" }]) // courses
      .mockResolvedValueOnce([{ code: "C1-L1", description: "Identify robot components", competency_code: "C1.SAFETY", competency_title: "Safety" }]) // objectives
      .mockResolvedValueOnce([{ assignment_id: "assign-1", classroom_assignment_id: "ca-1", title: "Safety Knowledge Check", instructions: "Answer", allowed_blocks: [], constraints: { kind: "knowledge_check" } }]) // assignments
      .mockResolvedValueOnce([]); // attempts

    const mockProgression = {
      coursePath: jest.fn().mockResolvedValue({
        course: { id: "course-1", title: "Robotics Fundamentals" },
        progressPercent: 0,
        currentLessonId: "lesson-1",
        lessons: [{ id: "lesson-1", status: "current", progressPercent: 0, lockReason: null, prerequisite: [] }],
      }),
      assertPrerequisites: jest.fn(),
    };

    const enrichedService = new LearningService(
      { $queryRaw: lessonQuery } as never,
      { classroomIds: jest.fn().mockResolvedValue([]), isSystemAdministrator: jest.fn().mockReturnValue(false), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockReturnValue(false) } as never,
      mockProgression as never,
    );

    const result = await enrichedService.lesson(user, "lesson-1");
    expect(result.id).toBe("lesson-1");
    expect(result.title).toBe("Meet Your Robot");
    expect(result.status).toBe("current");
    expect(result.content.summary).toBe("Identify safe robot-lab behavior");
    expect(result.objectives).toHaveLength(1);
    expect(result.objectives[0].code).toBe("C1-L1");
    expect(result.assignment).toMatchObject({ classroomAssignmentId: "ca-1" });
  });

  it("blocks starting an attempt on a locked lesson with ConflictException", async () => {
    const mockProgression = {
      assertPrerequisites: jest.fn().mockRejectedValue(new ConflictException({
        code: "PREREQUISITE_NOT_COMPLETED",
        prerequisiteLessonId: "lesson-1",
        message: "Complete Meet Your Robot before starting this lesson.",
      })),
    };

    const blockedService = new LearningService(
      { $queryRaw: jest.fn().mockResolvedValue([{ classroom_id: "class-1", lesson_id: "lesson-2", max_attempts: 3 }]) } as never,
      { assertStudentClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
      mockProgression as never,
    );

    await expect(blockedService.startAttempt(user, "ca-locked"))
      .rejects.toThrow(ConflictException);
    expect(mockProgression.assertPrerequisites).toHaveBeenCalledWith(expect.anything(), user.vistaUserId, "lesson-2", { classroomId: "class-1" });
  });
});

describe('LearningService global catalog lifecycle', () => {
  const systemAdmin = { ...user, systemRoleCodes: ['system_admin'] };

  describe('publishCourse', () => {
    const lessonRows = (rows: Array<{ id: string; publishedActivities: number; legacyCourse: boolean }>) => rows;
    const setup = (options: { course?: { id: string; status: string; organization_id: string | null } | null; lessons?: ReturnType<typeof lessonRows>; enrollments?: Record<string, unknown> | undefined } = {}) => {
      const course = options.course === undefined ? { id: 'course-1', status: 'draft', organization_id: null } : options.course;
      const query = jest.fn()
        .mockResolvedValueOnce(course ? [course] : [])
        .mockResolvedValue(options.lessons ?? [{ id: 'lesson-1', publishedActivities: 2, legacyCourse: false }]);
      const update = jest.fn().mockResolvedValue({ id: 'course-1', status: 'published' });
      const tx = { $queryRaw: query, learning_courses: { update } };
      const transaction = jest.fn(async (work: (client: unknown) => unknown) => work(tx));
      const enrollments = 'enrollments' in options ? options.enrollments : { synchronizeCourseIn: jest.fn().mockResolvedValue({ classrooms: 0, enrolled: 0 }) };
      const service = new LearningService({ $transaction: transaction } as never, { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null), canPublishOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never, undefined, enrollments as never);
      return { service, query, update, transaction, tx, enrollments };
    };

    it('publishes only a global course whose lessons are learner-deliverable, under a course row lock', async () => {
      const { service, update, query } = setup();
      await expect(service.publishCourse(systemAdmin as never, 'course-1')).resolves.toMatchObject({ status: 'published' });
      expect(update).toHaveBeenCalledWith({ where: { id: 'course-1' }, data: { status: 'published' } });
      expect((query.mock.calls[0][0] as TemplateStringsArray).join('?')).toContain('FOR NO KEY UPDATE');
    });

    it('refuses an unknown or school-owned course and an archived course without changing anything', async () => {
      for (const course of [null, { id: 'course-1', status: 'draft', organization_id: 'org-1' }]) {
        const { service, update } = setup({ course });
        await expect(service.publishCourse(systemAdmin as never, 'course-1')).rejects.toBeInstanceOf(NotFoundException);
        expect(update).not.toHaveBeenCalled();
      }
      const archived = setup({ course: { id: 'course-1', status: 'archived', organization_id: null } });
      await expect(archived.service.publishCourse(systemAdmin as never, 'course-1')).rejects.toBeInstanceOf(ConflictException);
      expect(archived.update).not.toHaveBeenCalled();
    });

    it('refuses to publish a course containing a lesson with no published activity', async () => {
      const { service, update } = setup({ lessons: [
        { id: 'lesson-1', publishedActivities: 2, legacyCourse: false },
        { id: 'lesson-2', publishedActivities: 0, legacyCourse: false },
      ] });
      await expect(service.publishCourse(systemAdmin as never, 'course-1')).rejects.toBeInstanceOf(ConflictException);
      expect(update).not.toHaveBeenCalled();
    });

    it('keeps legacy Course 1 publishable because it delivers content through the activity adapter', async () => {
      const { service } = setup({ lessons: [{ id: 'lesson-1', publishedActivities: 0, legacyCourse: true }] });
      await expect(service.publishCourse(systemAdmin as never, 'course-1')).resolves.toMatchObject({ status: 'published' });
    });

    it('enrolls the existing classroom members in the same transaction and reports the synchronization', async () => {
      const synchronizeCourseIn = jest.fn().mockResolvedValue({ classrooms: 2, enrolled: 5 });
      const { service, tx, transaction } = setup({ enrollments: { synchronizeCourseIn } });
      await expect(service.publishCourse(systemAdmin as never, 'course-1')).resolves.toMatchObject({ status: 'published', enrollmentSync: { classrooms: 2, enrolled: 5 } });
      expect(synchronizeCourseIn).toHaveBeenCalledWith(tx, 'course-1');
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(transaction).toHaveBeenCalledWith(expect.any(Function), COURSE_SYNC_TRANSACTION_OPTIONS);
    });

    it('does not report success when enrollment synchronization fails: the error reaches the caller and the transaction is rolled back', async () => {
      const synchronizeCourseIn = jest.fn().mockRejectedValue(new Error('classroom 2 of 3 failed'));
      const { service, update, transaction } = setup({ enrollments: { synchronizeCourseIn } });
      await expect(service.publishCourse(systemAdmin as never, 'course-1')).rejects.toThrow('classroom 2 of 3 failed');
      // the status update happened inside the same transaction callback that rejected, so Prisma rolls it back
      expect(update).toHaveBeenCalledTimes(1);
      expect(transaction).toHaveBeenCalledTimes(1);
    });

    it('refuses to publish without an enrollment synchronizer instead of silently skipping enrollments', async () => {
      const { service } = setup({ enrollments: undefined });
      await expect(service.publishCourse(systemAdmin as never, 'course-1')).rejects.toBeInstanceOf(ConflictException);
    });

    it('a caller without publish authority cannot publish: the course stays unpublished and nothing synchronizes', async () => {
      const { transaction, update, enrollments } = setup();
      const denied = new LearningService({ $transaction: transaction } as never, { isSystemAdministrator: jest.fn().mockReturnValue(false), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockReturnValue(false), canPublishOrganization: jest.fn().mockReturnValue(false) } as never);
      await expect(denied.publishCourse(user as never, 'course-1')).rejects.toBeInstanceOf(NotFoundException);
      expect(update).not.toHaveBeenCalled();
      expect((enrollments as { synchronizeCourseIn: jest.Mock }).synchronizeCourseIn).not.toHaveBeenCalled();
      void transaction;
    });
  });

  describe('syncCourseEnrollments (safe retry)', () => {
    const build = (course: unknown, enrollments: unknown) => new LearningService(
      { learning_courses: { findUnique: jest.fn().mockResolvedValue(course && { organization_id: null, ...(course as object) }) } } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null), canPublishOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never, undefined, enrollments as never,
    );

    it('re-synchronizes a published global course through the all-or-nothing, idempotent course synchronization', async () => {
      const synchronizeCourse = jest.fn().mockResolvedValue({ classrooms: 1, enrolled: 3 });
      await expect(build({ id: 'course-1', status: 'published' }, { synchronizeCourse }).syncCourseEnrollments(systemAdmin as never, 'course-1')).resolves.toEqual({ classrooms: 1, enrolled: 3 });
      expect(synchronizeCourse).toHaveBeenCalledWith('course-1');
    });

    it('refuses a draft course and an unknown course', async () => {
      const synchronizeCourse = jest.fn();
      await expect(build({ id: 'course-1', status: 'draft' }, { synchronizeCourse }).syncCourseEnrollments(systemAdmin as never, 'course-1')).rejects.toBeInstanceOf(ConflictException);
      await expect(build(null, { synchronizeCourse }).syncCourseEnrollments(systemAdmin as never, 'course-1')).rejects.toBeInstanceOf(NotFoundException);
      expect(synchronizeCourse).not.toHaveBeenCalled();
    });
  });

  it('refuses to archive a course that still has active delivery', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'course-1', organization_id: null, status: 'published' });
    const query = jest.fn().mockResolvedValue([{ activeEnrollments: 3, progressRows: 0, attemptRows: 0 }]);
    const update = jest.fn();
    const tx = { learning_courses: { update }, $queryRaw: query };
    const service = new LearningService(
      { learning_courses: { findUnique: findFirst }, $transaction: (work: (client: typeof tx) => unknown) => work(tx) } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never,
    );

    await expect(service.archiveCourse(systemAdmin as never, 'course-1')).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses to archive a course while an active offering still exists', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'course-1', organization_id: null, status: 'published' });
    const query = jest.fn().mockResolvedValue([{ activeEnrollments: 0, activeOfferings: 1, activeClassrooms: 0, progressRows: 0, attemptRows: 0 }]);
    const update = jest.fn();
    const tx = { learning_courses: { update }, $queryRaw: query };
    const service = new LearningService(
      { learning_courses: { findUnique: findFirst }, $transaction: (work: (client: typeof tx) => unknown) => work(tx) } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never,
    );

    await expect(service.archiveCourse(systemAdmin as never, 'course-1')).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses to archive a course that a published course lists as its prerequisite', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'course-1', organization_id: null, status: 'published' });
    const query = jest.fn().mockResolvedValueOnce([{ id: 'course-1' }]).mockResolvedValueOnce([{ activeEnrollments: 0, progressRows: 0, attemptRows: 0 }]).mockResolvedValue([{ id: 'course-2', title: 'SO-101 Intermediate' }]);
    const update = jest.fn();
    const tx = { learning_courses: { update }, $queryRaw: query };
    const service = new LearningService(
      { learning_courses: { findUnique: findFirst }, $transaction: (work: (client: typeof tx) => unknown) => work(tx) } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockReturnValue(true) } as never,
    );
    await expect(service.archiveCourse(systemAdmin as never, 'course-1')).rejects.toMatchObject({
      response: { code: 'COURSE_ARCHIVE_PREREQUISITE', message: expect.stringContaining('prerequisite of "SO-101 Intermediate"') },
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('archives a published course once no active enrollment remains', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'course-1', organization_id: null, status: 'published' });
    const query = jest.fn().mockResolvedValueOnce([{ id: 'course-1' }]).mockResolvedValueOnce([{ activeEnrollments: 0, progressRows: 4, attemptRows: 2 }]).mockResolvedValue([]);
    const update = jest.fn().mockResolvedValue({ id: 'course-1', status: 'archived' });
    const tx = { learning_courses: { update }, $queryRaw: query };
    const service = new LearningService(
      { learning_courses: { findUnique: findFirst }, $transaction: (work: (client: typeof tx) => unknown) => work(tx) } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never,
    );

    await expect(service.archiveCourse(systemAdmin as never, 'course-1')).resolves.toMatchObject({ status: 'archived' });
    expect(update).toHaveBeenCalledWith({ where: { id: 'course-1' }, data: { status: 'archived' } });
  });

  it('rejects a whitespace-only course title', async () => {
    const create = jest.fn();
    const service = new LearningService({ learning_courses: { create } } as never, { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never);
    await expect(service.createGlobalCourse(systemAdmin as never, { title: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects lesson content changes on a published course with learner progress', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'lesson-2', course_id: 'course-1' });
    const findFirst = jest.fn().mockResolvedValue({ id: 'course-1', organization_id: null, status: 'published' });
    const query = jest.fn().mockResolvedValue([{ status: 'published' }, { activeEnrollments: 0, progressRows: 2, attemptRows: 0 }]);
    const update = jest.fn();
    const service = new LearningService(
      { learning_lessons: { findUnique, update }, learning_courses: { findUnique: findFirst }, $queryRaw: query } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never,
    );

    await expect(service.updateCourseLesson(systemAdmin as never, 'lesson-2', { content: { summary: 'changed' } }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });

  it('still allows a title-only rename on a published course in delivery', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'lesson-2', course_id: 'course-1' });
    const findFirst = jest.fn().mockResolvedValue({ id: 'course-1', organization_id: null, status: 'published' });
    const query = jest.fn().mockResolvedValue([{ status: 'published' }, { activeEnrollments: 2, progressRows: 0, attemptRows: 0 }]);
    const update = jest.fn().mockResolvedValue({ id: 'lesson-2', title: 'Renamed' });
    const service = new LearningService(
      { learning_lessons: { findUnique, update }, learning_courses: { findUnique: findFirst }, $queryRaw: query } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never,
    );

    await expect(service.updateCourseLesson(systemAdmin as never, 'lesson-2', { title: 'Renamed' })).resolves.toMatchObject({ title: 'Renamed' });
    expect(update).toHaveBeenCalled();
  });

  it('rejects adding a lesson after published course delivery begins', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'course-1', organization_id: null, status: 'published' });
    const aggregate = jest.fn();
    const create = jest.fn();
    const query = jest.fn()
      .mockResolvedValueOnce([{ status: 'published' }])
      .mockResolvedValueOnce([{ activeEnrollments: 1, progressRows: 0, attemptRows: 0 }]);
    const service = new LearningService(
      { learning_courses: { findUnique: findFirst }, learning_lessons: { aggregate, create }, $queryRaw: query } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never,
    );

    await expect(service.createCourseLesson(systemAdmin as never, 'course-1', { title: 'New lesson' }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(create).not.toHaveBeenCalled();
  });

  it('rejects prerequisite relationships that would form a cycle', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'lesson-2', course_id: 'course-1' });
    const findFirst = jest.fn().mockResolvedValue({ id: 'course-1', organization_id: null });
    const count = jest.fn().mockResolvedValue(1);
    const query = jest.fn().mockResolvedValue([{ id: 'lesson-1' }]);
    const service = new LearningService({ learning_lessons: { findUnique, count }, learning_courses: { findUnique: findFirst }, $queryRaw: query } as never, { isSystemAdministrator: jest.fn().mockReturnValue(true), authoringOrganizationIds: jest.fn().mockReturnValue([]), canAuthorOrganization: jest.fn().mockImplementation((_u: unknown, org: string | null) => org === null) } as never);
    await expect(service.setLessonPrerequisites(systemAdmin as never, 'lesson-2', ['lesson-1'])).rejects.toThrow(BadRequestException);
    expect(query).toHaveBeenCalled();
  });
});

