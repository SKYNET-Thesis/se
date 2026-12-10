import { AssessmentService } from './assessment.service';
import { AssignmentConfigService } from './assignment-config.service';
import { createClassroom, createDb, createStudent, createSystemAdmin, createWorld, describeDb, joinClassroom, type Db } from './db-test-support';
import { EnrollmentDeliveryService } from './enrollment-delivery.service';
import { LearningInsightsService } from './learning-insights.service';
import { LearningScopeService } from './learning-scope.service';
import { LearningService } from './learning.service';
import { ProgrammingService } from './programming.service';
import { ProgressionService } from './progression.service';
import { QuestionBankService } from './question-bank.service';

const program = { schemaVersion: 1, kind: 'robot_program', steps: [{ type: 'wait', durationMs: 100 }] };
const DAY = 86_400_000;

/** Real PostgreSQL: D1 v2 grading and learning-progress policy (AC-01..AC-07, AC-09..AC-14). */
describeDb('real PostgreSQL D1 v2 grading and progress policy', () => {
  jest.setTimeout(60_000);
  const db = (describeDb === describe ? createDb() : undefined) as unknown as Db;
  let learning: LearningService; let progression: ProgressionService; let insights: LearningInsightsService; let bank: QuestionBankService;
  let enrollments: EnrollmentDeliveryService; let assessment: AssessmentService; let config: AssignmentConfigService; let programming: ProgrammingService;
  beforeAll(async () => {
    await db.$connect();
    const scope = new LearningScopeService(db as never);
    enrollments = new EnrollmentDeliveryService(db as never);
    progression = new ProgressionService(db as never, scope);
    learning = new LearningService(db as never, scope, progression, enrollments);
    insights = new LearningInsightsService(db as never, scope);
    bank = new QuestionBankService(db as never);
    assessment = new AssessmentService(db as never, scope);
    config = new AssignmentConfigService(db as never, scope);
    programming = new ProgrammingService(db as never, scope);
  });
  afterAll(async () => { await db.$disconnect(); });

  const QUESTIONS = 10;

  /** A classroom with one student and a 10-question quiz (pass mark 60%) on lesson 1, so any multiple of 10% can be scored. */
  async function fixture() {
    const teacher = await createSystemAdmin(db);
    const x = await createWorld(db);
    const section = await db.learning_sections.findFirstOrThrow({ where: { lesson_id: x.lesson.id } });
    await db.learning_activities.updateMany({ where: { section_id: section.id }, data: { required: false } }); // only the quiz gates completion
    const objective = await db.learning_objectives.create({ data: { lesson_id: x.lesson.id, code: `O-${x.suffix}`, description: 'Obj' } });
    const quiz = await bank.createQuizAssignment(teacher, x.lesson.id, 'Quiz A', 'go', 60);
    const versions: string[] = [];
    for (let i = 0; i < QUESTIONS; i++) {
      const q = await bank.createQuestion(teacher, { courseId: x.course.id, lessonId: x.lesson.id, code: `Q${i}-${x.suffix}` } as never);
      const v = await bank.createVersion(teacher, q.id, { type: 'single_choice', difficulty: 'easy', cognitiveLevel: 'understand', stem: `S${i}`, options: [{ id: 'a', text: 'Yes' }, { id: 'b', text: 'No' }], answerKey: ['a'], explanation: 'because' } as never);
      await bank.mapObjectives(teacher, v.id, { objectiveIds: [objective.id] } as never);
      await bank.submitReview(teacher, v.id); await bank.publish(teacher, v.id);
      await bank.addToAssignment(teacher, quiz.id, { questionVersionId: v.id, ordinal: i + 1, points: 1 } as never);
      versions.push(v.id);
    }
    await db.learning_activities.create({ data: { section_id: section.id, title: 'Quiz', type: 'knowledge_check', ordinal: 2, status: 'published', required: true, content_ref: { kind: 'assignment', id: quiz.id }, content: { version: 1, blocks: [], mediaIds: [] } } });
    const delivery = await learning.createQuizDelivery(teacher, x.room.id, { canonicalAssignmentId: quiz.id } as never) as { id: string };
    await learning.publishAssignment(teacher, x.room.id, quiz.id);
    const learner = await enroll(x, x.room.id);
    return { teacher, x, quiz, delivery, versions, ...learner };
  }
  type F = Awaited<ReturnType<typeof fixture>>;

  async function enroll(x: Awaited<ReturnType<typeof createWorld>>, classroomId: string, existing?: Awaited<ReturnType<typeof createStudent>>) {
    const s = existing ?? await createStudent(db, x);
    await joinClassroom(db, s, classroomId);
    await enrollments.synchronizeClassroom(classroomId);
    const user = { authUserId: 'a', vistaUserId: s.user.id, email: 's@test', status: 'active', systemRoleCodes: [], systemPermissions: [],
      memberships: [{ id: s.membership.id, organizationId: x.org.id, roleCode: 'student', status: 'active', permissions: ['learning.work.write'] }] } as never;
    return { s, user };
  }

  /** Takes the real quiz with `correct` of 10 right answers. */
  async function take(f: F, correct: number, deliveryId = f.delivery.id) {
    const attempt = await learning.startAttempt(f.user, deliveryId) as { id: string };
    const answers = f.versions.map((questionId, i) => ({ questionId, optionId: i < correct ? 'a' : 'b' }));
    return { attempt, result: await progression.submitKnowledgeCheck(f.user, attempt.id, { answers } as never) as unknown as { passed: boolean; score: number } };
  }

  /** A delivery whose attempts are inserted directly: the read models only care about stored rows. */
  async function addQuiz(f: F, options: { status?: string; closeAt?: Date; classroomId?: string; lessonId?: string; title?: string } = {}) {
    const assignment = await db.learning_assignments.create({ data: { lesson_id: options.lessonId ?? f.x.lesson.id, title: options.title ?? 'Quiz B', instructions: '', constraints: { kind: 'knowledge_check', passPercent: 60 } } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: options.classroomId ?? f.x.room.id, assignment_id: assignment.id, status: options.status ?? 'published', close_at: options.closeAt ?? null } });
    return { assignment, delivery };
  }
  const addAttempt = (deliveryId: string, learnerId: string, attemptNumber: number, score: number) =>
    db.learning_assignment_attempts.create({ data: { classroom_assignment_id: deliveryId, learner_user_id: learnerId, attempt_number: attemptNumber, status: 'evaluated', score, result_snapshot: { passed: score >= 60 }, grading_released_at: new Date(), grading_release_origin: 'system_auto' } });

  const progressOf = async (f: F, classroomId = f.x.room.id, learnerId = f.s.user.id) =>
    (await insights.learnerProgress(f.teacher, classroomId)).find((row) => row.learnerUserId === learnerId)!;
  const gradeRow = async (f: F, assignmentId: string) =>
    (await insights.gradebook(f.teacher, f.x.room.id) as Array<Record<string, any>>).find((r) => r.assignmentId === assignmentId && r.learnerUserId === f.s.user.id)!;
  const studentQuiz = async (f: F) => (await progression.myQuizzes(f.user)).find((q) => q.assignment_id === f.quiz.id)!;
  const studentAssignment = async (f: F, deliveryId = f.delivery.id) =>
    (await learning.myLearning(f.user) as Array<Record<string, any>>).find((r) => r.classroom_assignment_id === deliveryId)!;

  it('AC-01: 40 then a passing 80 gives best 80, latest 80, passed', async () => {
    const f = await fixture();
    await take(f, 4); await take(f, 8);
    expect(await gradeRow(f, f.quiz.id)).toMatchObject({ resultKind: 'quiz', bestScore: 80, latestScore: 80, passed: true });
    expect(await studentQuiz(f)).toMatchObject({ best_score: 80, score: 80, passed: true, status: 'passed' });
  });

  it('AC-02: a passing 90 followed by a failing 50 keeps best 90 and PASS, and the lesson stays completed', async () => {
    const f = await fixture();
    await take(f, 9); const second = await take(f, 5);
    expect(second.result).toMatchObject({ passed: false, score: 50 });
    expect(await gradeRow(f, f.quiz.id)).toMatchObject({ bestScore: 90, latestScore: 50, percentage: 50, passed: true });
    expect(await progressOf(f)).toMatchObject({ quizzesPassed: 1, quizzesApplicable: 1, lessonsCompleted: 1 });
    expect(await studentQuiz(f)).toMatchObject({ best_score: 90, score: 50, passed: true, status: 'passed' });
    expect(await studentAssignment(f)).toMatchObject({ best_score: 90, latest_score: 50, score: 50, passed: true });
  });

  it('AC-03: starting a retake after a pass keeps the earlier score and PASS everywhere', async () => {
    const f = await fixture();
    await take(f, 9);
    await learning.startAttempt(f.user, f.delivery.id);
    expect(await studentQuiz(f)).toMatchObject({ score: 90, best_score: 90, passed: true, status: 'passed', retake_in_progress: true, attempt_status: 'in_progress' });
    expect(await studentAssignment(f)).toMatchObject({ status: 'in_progress', score: 90, score_max: 100, best_score: 90, passed: true });
    expect(await progressOf(f)).toMatchObject({ quizzesPassed: 1 });
    expect(await gradeRow(f, f.quiz.id)).toMatchObject({ bestScore: 90, latestScore: 90, passed: true });
  });

  async function rubricFixture() {
    const f = await fixture();
    const assignment = await db.learning_assignments.create({ data: { lesson_id: f.x.lesson.id, title: 'Gripper', instructions: 'Do it' } });
    const delivery = await db.learning_classroom_assignments.create({ data: { classroom_id: f.x.room.id, assignment_id: assignment.id, status: 'published' } });
    const [criterion] = (await config.replaceRubric(f.teacher, f.x.room.id, assignment.id, { criteria: [{ title: 'Sequence', maxPoints: 10 }] } as never)).criteria;
    const submit = async () => {
      const attempt = await learning.startAttempt(f.user, delivery.id) as { id: string };
      const created = await programming.createProgram(f.user, attempt.id, { title: 'P', workspaceJson: { blocks: [] }, robotProgram: program });
      const version = await programming.createVersion(f.user, created.id, { changeSummary: 'v' });
      const submission = await programming.submit(f.user, attempt.id, { programVersionId: version.id }) as { id: string };
      return { attempt, submission };
    };
    const grade = async (submissionId: string, points: number) => {
      await assessment.assess(f.teacher, submissionId, { scores: [{ criterionId: criterion.id, awardedPoints: points }] } as never);
      await assessment.releaseSubmission(f.teacher, submissionId);
    };
    return { f, assignment, delivery, submit, grade };
  }

  it('AC-04: a new submission awaiting grading leaves the previously released grade official', async () => {
    const r = await rubricFixture();
    const first = await r.submit(); await r.grade(first.submission.id, 8);
    const second = await r.submit();
    expect(await gradeRow(r.f, r.assignment.id)).toMatchObject({ attemptId: second.attempt.id, graded: 'none', released: false, official: { attemptId: first.attempt.id, percentage: 80 } });
    expect(await progressOf(r.f)).toMatchObject({ rubricsGraded: 1, rubricsApplicable: 1, latestOfficialGrade: { assignmentId: r.assignment.id, title: 'Gripper', percentage: 80 } });
    expect(await studentAssignment(r.f, r.delivery.id)).toMatchObject({ score: 8, score_max: 10, awaiting_grade: true, status: 'submitted' });
  });

  it('AC-05: withdrawing a release falls back to the earlier released grade, then to ungraded', async () => {
    const r = await rubricFixture();
    const first = await r.submit(); await r.grade(first.submission.id, 8);
    const second = await r.submit(); await r.grade(second.submission.id, 4);
    expect((await progressOf(r.f)).latestOfficialGrade).toMatchObject({ percentage: 40 });
    await assessment.reopenGrading(r.f.teacher, second.attempt.id, 'scored the wrong file');
    expect((await progressOf(r.f)).latestOfficialGrade).toMatchObject({ attemptId: first.attempt.id, percentage: 80 });
    expect((await gradeRow(r.f, r.assignment.id)).official).toMatchObject({ attemptId: first.attempt.id });
    expect(await studentAssignment(r.f, r.delivery.id)).toMatchObject({ score: 8, score_max: 10 });
    await assessment.reopenGrading(r.f.teacher, first.attempt.id, 'scored the wrong file');
    expect(await progressOf(r.f)).toMatchObject({ rubricsGraded: 0, rubricsApplicable: 1, latestOfficialGrade: null });
    expect((await gradeRow(r.f, r.assignment.id)).official).toBeNull();
    expect(await studentAssignment(r.f, r.delivery.id)).toMatchObject({ score: null });
  });

  it('BR-D1-02: the official grade follows the attempt order, not the release order', async () => {
    const r = await rubricFixture();
    const first = await r.submit(); const second = await r.submit();
    await r.grade(second.submission.id, 4);
    await r.grade(first.submission.id, 8); // the older attempt is released last
    const official = async () => ({
      gradebook: (await gradeRow(r.f, r.assignment.id)).official?.attemptId ?? null,
      progress: (await progressOf(r.f)).latestOfficialGrade?.attemptId ?? null,
      student: (await studentAssignment(r.f, r.delivery.id)).score,
    });
    expect(await official()).toEqual({ gradebook: second.attempt.id, progress: second.attempt.id, student: 4 });
    await r.submit(); // a pending submission replaces nothing
    expect(await official()).toEqual({ gradebook: second.attempt.id, progress: second.attempt.id, student: 4 });
    await assessment.reopenGrading(r.f.teacher, second.attempt.id, 'scored the wrong file');
    expect(await official()).toEqual({ gradebook: first.attempt.id, progress: first.attempt.id, student: 8 });
    await assessment.reopenGrading(r.f.teacher, first.attempt.id, 'scored the wrong file');
    expect(await official()).toEqual({ gradebook: null, progress: null, student: null });
  });

  it('AC-09: a rubric-only learner shows graded x/y and no artificial zero', async () => {
    const r = await rubricFixture();
    const late = await enroll(r.f.x, r.f.x.room.id);
    await r.submit();
    const row = await progressOf(r.f);
    expect(row).toMatchObject({ rubricsGraded: 0, rubricsApplicable: 1, latestOfficialGrade: null, quizzesPassed: 0 });
    const drill = await insights.learnerLessonProgress(r.f.teacher, r.f.x.room.id, r.f.s.user.id);
    expect(drill.lessons[0].assignments.find((a) => a.type === 'rubric')!.rubric).toEqual({ official: null, latestSubmission: 'awaiting_grade' });
    const untouched = await insights.learnerLessonProgress(r.f.teacher, r.f.x.room.id, late.s.user.id);
    expect(untouched.lessons[0].assignments.find((a) => a.type === 'rubric')!.rubric).toEqual({ official: null, latestSubmission: 'none' });
  });

  it('AC-06 and AC-13: only published and closed quizzes count, and publishing another raises the denominator', async () => {
    const f = await fixture();
    expect(await progressOf(f)).toMatchObject({ quizzesApplicable: 1 });
    await addQuiz(f, { status: 'closed' });
    await addQuiz(f, { status: 'draft' });
    await addQuiz(f, { status: 'archived' });
    expect(await progressOf(f)).toMatchObject({ quizzesApplicable: 2 });
    const draft = await addQuiz(f, { status: 'draft' });
    expect(await progressOf(f)).toMatchObject({ quizzesApplicable: 2 });
    await db.learning_classroom_assignments.update({ where: { id: draft.delivery.id }, data: { status: 'published' } });
    expect(await progressOf(f)).toMatchObject({ quizzesApplicable: 3 });
  });

  it('AC-07: two quizzes scored 100 and 40 read 1 / 2 passed, with no class-wide score', async () => {
    const f = await fixture();
    await take(f, 10);
    const other = await addQuiz(f);
    await addAttempt(other.delivery.id, f.s.user.id, 1, 40);
    const row = await progressOf(f);
    expect(row).toMatchObject({ quizzesPassed: 1, quizzesApplicable: 2 });
    // Owner policy (Release V2 integration): no breaking API change. The deprecated class-wide bestScore keeps its old meaning (highest evaluated score).
    expect(row).toHaveProperty('bestScore', 100);
    const drill = await insights.learnerLessonProgress(f.teacher, f.x.room.id, f.s.user.id);
    expect(drill.lessons[0]).toHaveProperty('bestQuizScore', 100);
    expect(drill.lessons[0].assignments.map((a) => [a.title, a.quiz?.bestScore, a.quiz?.passed])).toEqual([['Quiz A', 100, true], ['Quiz B', 40, false]]);
  });

  it('INT-01: abandoned and in-progress attempts never count towards the best score or PASS', async () => {
    const f = await fixture();
    await take(f, 4);
    await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: f.delivery.id, learner_user_id: f.s.user.id, attempt_number: 2, status: 'abandoned', score: 100, result_snapshot: { passed: true } } });
    await db.learning_assignment_attempts.create({ data: { classroom_assignment_id: f.delivery.id, learner_user_id: f.s.user.id, attempt_number: 3, status: 'in_progress', score: 100, result_snapshot: { passed: true } } });
    expect(await gradeRow(f, f.quiz.id)).toMatchObject({ bestScore: 40, passed: false });
    expect(await progressOf(f)).toMatchObject({ quizzesPassed: 0, bestScore: 40 });
  });

  it('INT-02: the attempt limit is not bypassed by best-of scoring', async () => {
    const f = await fixture();
    await db.learning_classroom_assignments.update({ where: { id: f.delivery.id }, data: { max_attempts: 2 } });
    await take(f, 3); await take(f, 5);
    await expect(learning.startAttempt(f.user, f.delivery.id)).rejects.toMatchObject({ response: { code: 'ATTEMPT_LIMIT_REACHED' } });
    expect(await gradeRow(f, f.quiz.id)).toMatchObject({ bestScore: 50, passed: false });
  });

  it('INT-03: the pass threshold compares the raw score: exactly 60 passes, 59.99 does not, nothing is rounded up', async () => {
    const f = await fixture();
    const exact = await take(f, 6);
    expect(exact.result).toMatchObject({ passed: true, score: 60 });
    const other = await addQuiz(f, { title: 'Quiz C' });
    await addAttempt(other.delivery.id, f.s.user.id, 1, 59.99);
    const row = await progressOf(f);
    expect(row).toMatchObject({ quizzesPassed: 1, quizzesApplicable: 2 });
    const drill = await insights.learnerLessonProgress(f.teacher, f.x.room.id, f.s.user.id);
    expect(drill.lessons[0].assignments.find((a) => a.title === 'Quiz C')!.quiz).toMatchObject({ bestScore: 59.99, passed: false });
  });

  it('INT-04: re-releasing a corrected grade replaces the official grade', async () => {
    const r = await rubricFixture();
    const first = await r.submit(); await r.grade(first.submission.id, 8);
    expect((await gradeRow(r.f, r.assignment.id)).official).toMatchObject({ percentage: 80 });
    await assessment.reopenGrading(r.f.teacher, first.attempt.id, 'corrected score');
    expect((await gradeRow(r.f, r.assignment.id)).official).toBeNull();
    await r.grade(first.submission.id, 5);
    expect((await gradeRow(r.f, r.assignment.id)).official).toMatchObject({ attemptId: first.attempt.id, percentage: 50 });
    expect((await progressOf(r.f)).latestOfficialGrade).toMatchObject({ percentage: 50 });
  });

  it('INT-05: a draft assessment never becomes the official grade; progress and completion do not drop on a failed retake', async () => {
    const r = await rubricFixture();
    const first = await r.submit(); await r.grade(first.submission.id, 8);
    const second = await r.submit();
    await assessment.assess(r.f.teacher, second.submission.id, { scores: [{ criterionId: (await db.learning_rubric_criteria.findFirstOrThrow({ where: { assignment_id: r.assignment.id } })).id, awardedPoints: 1 }] } as never); // drafted, not released
    expect((await gradeRow(r.f, r.assignment.id)).official).toMatchObject({ attemptId: first.attempt.id, percentage: 80 });
    await take(r.f, 9); await take(r.f, 2);
    expect(await progressOf(r.f)).toMatchObject({ quizzesPassed: 1, rubricsGraded: 1, lessonsCompleted: 1 });
  });

  it('INT-06: another school never leaks into this classroom, in either direction', async () => {
    const f = await fixture();
    await take(f, 9);
    const g = await fixture();
    await take(g, 2);
    expect(await progressOf(f)).toMatchObject({ quizzesPassed: 1, bestScore: 90 });
    expect(await progressOf(g)).toMatchObject({ quizzesPassed: 0, bestScore: 20 });
    expect((await insights.learnerProgress(f.teacher, f.x.room.id)).map((row) => row.learnerUserId)).toEqual([f.s.user.id]);
    expect((await insights.gradebook(f.teacher, f.x.room.id) as Array<Record<string, any>>).every((r) => r.learnerUserId === f.s.user.id)).toBe(true);
  });

  it('AC-10: the gradebook carries quiz best/latest and the rubric official grade side by side', async () => {
    const r = await rubricFixture();
    await take(r.f, 9); await take(r.f, 7);
    const s = await r.submit(); await r.grade(s.submission.id, 6);
    expect(await gradeRow(r.f, r.f.quiz.id)).toMatchObject({ resultKind: 'quiz', bestScore: 90, latestScore: 70, official: null });
    expect(await gradeRow(r.f, r.assignment.id)).toMatchObject({ resultKind: 'rubric', bestScore: null, latestScore: null, official: { percentage: 60, awarded: 6, max: 10 } });
  });

  async function twoClasses() {
    const f = await fixture();
    const roomB = await createClassroom(db, f.x.org.id, f.x.offering.id, `b-${f.x.suffix}`);
    await enroll(f.x, roomB.id, f.s);
    const deliveryB = await db.learning_classroom_assignments.create({ data: { classroom_id: roomB.id, assignment_id: f.quiz.id, status: 'published' } });
    return { f, roomB, deliveryB };
  }

  it('AC-11: progress and gradebook of one class never include attempts of another', async () => {
    const { f, roomB, deliveryB } = await twoClasses();
    await take(f, 9);
    await addAttempt(deliveryB.id, f.s.user.id, 1, 30);
    expect(await progressOf(f)).toMatchObject({ quizzesPassed: 1, quizzesApplicable: 1, attemptsSubmitted: 1 });
    expect(await progressOf(f, roomB.id)).toMatchObject({ quizzesPassed: 0, quizzesApplicable: 1, attemptsSubmitted: 1 });
    expect(await gradeRow(f, f.quiz.id)).toMatchObject({ bestScore: 90 });
  });

  async function withMinimumScore(f: F, minimum: number) {
    const lesson2 = await db.learning_lessons.create({ data: { course_id: f.x.course.id, title: 'L2', ordinal: 2 } });
    await db.learning_lesson_prerequisites.create({ data: { lesson_id: lesson2.id, prerequisite_lesson_id: f.x.lesson.id, required: true, minimum_score: minimum } });
    return lesson2;
  }

  it('AC-12: minimum_score ignores a score that only exists in another class', async () => {
    const { f, roomB, deliveryB } = await twoClasses();
    const lesson2 = await withMinimumScore(f, 70);
    const work = await db.learning_assignments.create({ data: { lesson_id: lesson2.id, title: 'L2 work', instructions: '' } });
    const inA = await db.learning_classroom_assignments.create({ data: { classroom_id: f.x.room.id, assignment_id: work.id, status: 'published' } });
    const inB = await db.learning_classroom_assignments.create({ data: { classroom_id: roomB.id, assignment_id: work.id, status: 'published' } });
    await take(f, 9); // 90 in class A only
    await expect(learning.startAttempt(f.user, inB.id)).rejects.toMatchObject({ response: { code: 'PREREQUISITE_NOT_COMPLETED' } });
    await expect(learning.startAttempt(f.user, inA.id)).resolves.toBeDefined();
    // KNOWN GAP: the course path request carries no class, so while both classes are active it reads both and shows the
    // lesson as open although class B refuses the attempt above. Revisit when the path takes a class context.
    const merged = await progression.coursePath(f.user, f.x.course.id);
    expect(merged.lessons.find((l) => l.id === lesson2.id)!.status).not.toBe('locked');
    // once class A is no longer one of the learner's classes, the course path stops counting its score too
    await enrollments.revokeClassroomEnrollment(f.x.room.id, f.s.user.id);
    const path = await progression.coursePath(f.user, f.x.course.id);
    expect(path.lessons.find((l) => l.id === lesson2.id)).toMatchObject({ status: 'locked', lockReason: { code: 'PREREQUISITE_MINIMUM_SCORE_NOT_MET' } });
    expect(path.lessons.find((l) => l.id === f.x.lesson.id)!.status).toBe('completed'); // completion stays shared
    expect(deliveryB.id).toBeDefined();
  });

  it('AC-12: completing a lesson announces only unlocks earned in the current class', async () => {
    const { f, deliveryB } = await twoClasses();
    const lesson2 = await withMinimumScore(f, 70);
    await addAttempt(f.delivery.id, f.s.user.id, 1, 90); // class A score, lesson not completed yet
    const { result } = await take(f, 6, deliveryB.id) as unknown as { result: { completedLessonId: string; newlyUnlockedLessonIds: string[] } };
    expect(result.completedLessonId).toBe(f.x.lesson.id);
    expect(result.newlyUnlockedLessonIds).not.toContain(lesson2.id);
  });

  it('AC-14: a quiz already closed when the learner enrolled is not counted for that learner', async () => {
    const f = await fixture();
    await addQuiz(f, { status: 'closed', closeAt: new Date(Date.now() - 10 * DAY), title: 'Old closed' });
    await addQuiz(f, { status: 'published', closeAt: new Date(Date.now() - 10 * DAY), title: 'Old expired' });
    const veteran = await enroll(f.x, f.x.room.id);
    await db.learning_enrollments.updateMany({ where: { classroom_id: f.x.room.id, learner_user_id: veteran.s.user.id }, data: { enrolled_at: new Date(Date.now() - 30 * DAY) } });
    expect(await progressOf(f)).toMatchObject({ quizzesApplicable: 1 });
    expect(await progressOf(f, f.x.room.id, veteran.s.user.id)).toMatchObject({ quizzesApplicable: 3 });
    // A `closed` delivery without a closing time has no verifiable closure moment, so it stays counted.
    await addQuiz(f, { status: 'closed', title: 'Closed, time unknown' });
    expect(await progressOf(f)).toMatchObject({ quizzesApplicable: 2 });
  });

  it('AC-14 limitation: only the current close_at is known, so moving it before the enrolment drops the quiz', async () => {
    const f = await fixture();
    await take(f, 9);
    expect(await progressOf(f)).toMatchObject({ quizzesPassed: 1, quizzesApplicable: 1 });
    await config.updateSchedule(f.teacher, f.x.room.id, f.quiz.id, { closeAt: new Date(Date.now() - 10 * DAY).toISOString() } as never);
    expect(await progressOf(f)).toMatchObject({ quizzesPassed: 0, quizzesApplicable: 0 });
    expect(await gradeRow(f, f.quiz.id)).toMatchObject({ bestScore: 90, passed: true }); // the evidence itself is untouched
  });
});
