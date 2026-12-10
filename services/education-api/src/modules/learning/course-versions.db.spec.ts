import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { EducationAdminService } from '../education-admin/education-admin.service';
import { SchoolAdminQueryService } from '../education-admin/school-admin-query.service';
import { createDb, createStudent, createSystemAdmin, createWorld, describeDb, joinClassroom } from './db-test-support';
import { prerequisiteCompletions } from './course-prerequisites';
import { EnrollmentDeliveryService } from './enrollment-delivery.service';
import { LearningScopeService } from './learning-scope.service';
import { LearningService } from './learning.service';

describeDb('Course version delivery', () => {
  jest.setTimeout(60_000);   // like the other DB specs: each test builds a school world, which a shared CI runner can push past the 5 s default
  const db = createDb();
  const scope = new LearningScopeService(db as never);
  const enrollments = new EnrollmentDeliveryService(db as never);
  const learning = new LearningService(db as never, scope, undefined, enrollments);
  const education = new EducationAdminService(db as never, scope, {} as never, {} as never, enrollments);
  const school = new SchoolAdminQueryService(db as never, scope);

  afterAll(() => db.$disconnect());

  it('removes an archived prerequisite from locked and draft courses only if the author can edit every affected course', async () => {
    const admin = await createSystemAdmin(db);
    const world = await createWorld(db);
    const source = await db.learning_courses.create({ data: { title: 'Retired prerequisite', status: 'published' } });
    const prerequisiteIds = [source.id, world.course.id];
    const locked = await db.learning_courses.create({ data: {
      title: 'Published dependent', status: 'published', curriculum_locked: true, prerequisite_course_ids: prerequisiteIds,
    } });
    const draft = await db.learning_courses.create({ data: {
      title: 'School draft', status: 'draft', organization_id: world.org.id, prerequisite_course_ids: prerequisiteIds,
    } });
    expect(await learning.courseArchiveOptions(admin, source.id)).toEqual({ hasReferences: true });
    await expect(db.learning_courses.update({ where: { id: locked.id }, data: { prerequisite_course_ids: [] } }))
      .rejects.toThrow(/COURSE_VERSION_LOCKED/);
    await expect(learning.archiveCourse(admin, source.id, 'remove')).rejects.toThrow(/every affected course/);
    expect(await db.learning_courses.findUniqueOrThrow({ where: { id: source.id } })).toMatchObject({ status: 'published' });

    const authorized = { ...admin, memberships: [{
      id: randomUUID(), organizationId: world.org.id, roleCode: 'school_admin', status: 'active', permissions: ['learning.course.author'],
    }] };
    await expect(learning.archiveCourse(authorized, source.id, 'remove')).resolves.toMatchObject({ status: 'archived' });
    const edited = await db.learning_courses.findMany({ where: { id: { in: [locked.id, draft.id] } }, select: { prerequisite_course_ids: true } });
    expect(edited).toEqual([{ prerequisite_course_ids: [world.course.id] }, { prerequisite_course_ids: [world.course.id] }]);
  });

  it('replaces a prerequisite with its published successor after the school activates an offering', async () => {
    const admin = await createSystemAdmin(db);
    const world = await createWorld(db);
    const dependent = await createWorld(db);
    await db.learning_courses.update({ where: { id: dependent.course.id }, data: {
      prerequisite_course_ids: [world.course.id], curriculum_locked: true,
    } });
    const replacement = await learning.createCourseVersion(admin, world.course.id);
    await education.deactivateCourseOffering(admin, world.org.id, world.offering.id);
    await education.archiveClassroom(admin, world.org.id, world.room.id);
    await expect(learning.archiveCourse(admin, world.course.id, 'replace')).rejects.toThrow(/Publish a newer course version/);
    await learning.publishCourse(admin, replacement.id);
    await expect(learning.archiveCourse(admin, world.course.id, 'replace')).rejects.toThrow(/Activate an offering/);
    const offering = await education.createCourseOffering(admin, dependent.org.id, { courseId: replacement.id, code: 'REPLACEMENT' });
    await education.activateCourseOffering(admin, dependent.org.id, offering.id);
    await expect(learning.archiveCourse(admin, world.course.id, 'replace')).resolves.toMatchObject({ status: 'archived' });
    expect(await db.learning_courses.findUniqueOrThrow({ where: { id: dependent.course.id } }))
      .toMatchObject({ curriculum_locked: true, prerequisite_course_ids: [replacement.id] });
    const graduate = await createStudent(db, dependent);
    await db.learning_lesson_progress.create({ data: {
      learner_user_id: graduate.user.id, lesson_id: world.lesson.id, status: 'completed', progress_percent: 100,
    } });
    expect(await prerequisiteCompletions(db, [dependent.course.id], graduate.user.id))
      .toEqual([expect.objectContaining({ id: replacement.id, completed: true })]);
  });

  it('hides superseded authoring entries for a school but preserves active learner delivery and system history', async () => {
    const world = await createWorld(db);
    const original = await db.learning_courses.update({ where: { id: world.course.id }, data: { organization_id: world.org.id } });
    const revised = await db.learning_courses.create({ data: {
      title: original.title, organization_id: world.org.id, version_root_id: original.id, version_number: 2, status: 'draft',
    } });
    const admin = await createSystemAdmin(db);
    const author: typeof admin = { ...admin, systemRoleCodes: [], systemPermissions: [], memberships: [{
      id: randomUUID(), organizationId: world.org.id, status: 'active', roleCode: 'school_admin', permissions: ['learning.course.author'],
    }] };
    const student = await createStudent(db, world);
    const learner = { ...author, vistaUserId: student.user.id, memberships: [] };
    await joinClassroom(db, student, world.room.id);
    await enrollments.synchronizeClassroom(world.room.id);
    const idsFor = async (user: typeof admin) => (await learning.courses(user, { page: 1, pageSize: 100, q: original.title })).items.map(({ id }) => id);

    expect(await idsFor(author)).toEqual(expect.arrayContaining([original.id, revised.id]));
    await db.learning_courses.update({ where: { id: revised.id }, data: { status: 'published', curriculum_locked: true } });
    expect(await idsFor(author)).toEqual([revised.id]);
    expect(await idsFor(admin)).toEqual(expect.arrayContaining([original.id, revised.id]));
    expect(await idsFor(learner)).toEqual([original.id]);

    const prerequisiteOptions = (courseId?: string) => learning.coursePrerequisiteOptions(author, courseId);
    expect(await prerequisiteOptions()).toContainEqual(expect.objectContaining({ id: revised.id }));
    expect(await prerequisiteOptions()).not.toContainEqual(expect.objectContaining({ id: original.id }));
    const dependent = await db.learning_courses.create({ data: {
      title: 'Dependent course', organization_id: world.org.id, status: 'draft', prerequisite_course_ids: [original.id],
    } });
    expect(await prerequisiteOptions(dependent.id)).toContainEqual(expect.objectContaining({ id: original.id }));
  });

  it('does not recommend a newer version as a new course after completing a previous version', async () => {
    const admin = await createSystemAdmin(db);
    const world = await createWorld(db);
    const student = await createStudent(db, world);
    const learner = { vistaUserId: student.user.id } as never;
    await joinClassroom(db, student, world.room.id);
    await enrollments.synchronizeClassroom(world.room.id);
    await db.learning_lesson_progress.updateMany({
      where: { learner_user_id: student.user.id, lesson_id: world.lesson.id },
      data: { status: 'completed', progress_percent: 100 },
    });
    const revised = await learning.createCourseVersion(admin, world.course.id);
    await learning.publishCourse(admin, revised.id);
    const offering = await education.createCourseOffering(admin, world.org.id, { courseId: revised.id, code: 'REVISED' });
    await education.activateCourseOffering(admin, world.org.id, offering.id);
    await education.changeClassroomOffering(admin, world.org.id, world.room.id, offering.id);

    const path = await learning.learningPath(learner);
    expect(path.courses).toEqual([expect.objectContaining({ id: revised.id, state: 'available', progressPercent: 0 })]);
    expect(path.recommendedNext).toBeNull();

    const newStudent = await createStudent(db, world);
    await joinClassroom(db, newStudent, world.room.id);
    await enrollments.synchronizeClassroom(world.room.id);
    expect((await learning.learningPath({ vistaUserId: newStudent.user.id } as never)).recommendedNext)
      .toMatchObject({ id: revised.id, reason: 'Next course on your path.' });
  });

  it('copies canonical materials once, preserves old progress, and offers only the latest release', async () => {
    const admin = await createSystemAdmin(db);
    const { course, lesson, offering, room, org, role } = await createWorld(db);
    const student = await createStudent(db, { org, role });
    const progress = await db.learning_lesson_progress.create({
      data: { lesson_id: lesson.id, learner_user_id: student.user.id, status: 'in_progress', progress_percent: 25 },
    });
    const mediaId = randomUUID();
    const asset = await db.learning_media_assets.create({ data: {
      id: mediaId, course_id: course.id, object_key: `learning-media/courses/${course.id}/documents/${mediaId}.pdf`,
      original_filename: 'reference.pdf', mime_type: 'application/pdf', size_bytes: 100, status: 'ready',
    } });
    const section = await db.learning_sections.findFirstOrThrow({ where: { lesson_id: lesson.id } });
    const reading = await db.learning_activities.findFirstOrThrow({ where: { section_id: section.id } });
    await db.learning_activities.update({ where: { id: reading.id }, data: { content: { version: 1, blocks: [], mediaIds: [asset.id] } } });
    const objective = await db.learning_objectives.create({ data: { lesson_id: lesson.id, code: 'LO-1', description: 'Explain the concept' } });
    const question = await db.learning_questions.create({ data: { course_id: course.id, lesson_id: lesson.id, code: 'Q1', created_by: admin.vistaUserId } });
    const questionVersion = await db.learning_question_versions.create({ data: {
      question_id: question.id, version_number: 1, type: 'true_false', difficulty: 'easy', cognitive_level: 'remember',
      stem: 'Is this a question?', options: [{ id: 'true', text: 'True' }, { id: 'false', text: 'False' }],
      answer_key: ['true'], explanation: 'Yes.', authored_by: admin.vistaUserId,
    } });
    await db.learning_question_version_objectives.create({ data: { question_version_id: questionVersion.id, objective_id: objective.id } });
    for (const status of ['in_review', 'published']) {
      await db.learning_question_versions.update({ where: { id: questionVersion.id }, data: { status } });
    }
    const quiz = await db.learning_assignments.create({ data: { lesson_id: lesson.id, title: 'Quiz', constraints: { kind: 'knowledge_check' } } });
    await db.learning_assignment_question_versions.create({
      data: { assignment_id: quiz.id, question_id: question.id, question_version_id: questionVersion.id, ordinal: 1, points: 2 },
    });
    await db.learning_activities.create({ data: {
      section_id: section.id, title: 'Quiz', ordinal: 2, type: 'knowledge_check', status: 'published',
      content_ref: { kind: 'assignment', id: quiz.id },
    } });
    const privateAssignment = await db.learning_assignments.create({
      data: { lesson_id: lesson.id, title: 'Classroom-only exercise', classroom_authored: true },
    });
    await db.learning_classroom_assignments.create({ data: { classroom_id: room.id, assignment_id: privateAssignment.id } });

    const [draft, retry] = await Promise.all([
      learning.createCourseVersion(admin, course.id),
      learning.createCourseVersion(admin, course.id),
    ]);
    expect(retry.id).toBe(draft.id);
    expect(draft).toMatchObject({ version_root_id: course.id, version_number: 2, status: 'draft' });
    const copiedLesson = await db.learning_lessons.findFirstOrThrow({ where: { course_id: draft.id } });
    const copiedAsset = await db.learning_media_assets.findFirstOrThrow({ where: { course_id: draft.id } });
    const copiedSection = await db.learning_sections.findFirstOrThrow({ where: { lesson_id: copiedLesson.id }, include: { learning_activities: { orderBy: { ordinal: 'asc' } } } });
    const copies = await db.learning_assignments.findMany({ where: { lesson_id: copiedLesson.id }, include: { learning_assignment_question_versions: { include: { version: true } } } });
    expect(copiedLesson.id).not.toBe(lesson.id);
    expect(copiedAsset).toMatchObject({ source_asset_id: asset.id });
    expect(copiedSection.learning_activities[0].content).toMatchObject({ mediaIds: [copiedAsset.id] });
    expect(copies).toHaveLength(1);
    expect(copiedSection.learning_activities[1].content_ref).toEqual({ kind: 'assignment', id: copies[0].id });
    expect(copies[0].learning_assignment_question_versions[0].version).toMatchObject({ stem: questionVersion.stem, status: 'published' });
    expect(copies[0].learning_assignment_question_versions[0].question_version_id).not.toBe(questionVersion.id);
    await expect(db.learning_lessons.update({ where: { id: lesson.id }, data: { title: 'Overwrite' } })).rejects.toThrow('COURSE_VERSION_LOCKED');
    await expect(learning.updateGlobalCourse(admin, course.id, { description: 'Corrected course overview' }))
      .resolves.toMatchObject({ id: course.id, version_number: 1, description: 'Corrected course overview' });
    await expect(learning.updateGlobalCourse(admin, course.id, { title: 'Overwrite', description: 'Another edit' }))
      .rejects.toMatchObject({ response: { code: 'COURSE_VERSION_LOCKED' } });
    await expect(db.learning_courses.update({ where: { id: course.id }, data: { title: 'Overwrite' } }))
      .rejects.toThrow('COURSE_VERSION_LOCKED');
    await learning.updateCourseLesson(admin, copiedLesson.id, { title: 'Revised lesson' });
    expect(await school.publishedGlobalCourses(admin, org.id)).toContainEqual(expect.objectContaining({ id: course.id }));

    await learning.publishCourse(admin, draft.id);
    const picker = await school.publishedGlobalCourses(admin, org.id);
    expect(picker).toContainEqual(expect.objectContaining({ id: draft.id, version_number: 2 }));
    expect(picker).not.toContainEqual(expect.objectContaining({ id: course.id }));
    await expect(education.createCourseOffering(admin, org.id, { courseId: course.id, code: 'STALE' })).rejects.toBeInstanceOf(ConflictException);
    await expect(education.createCourseOffering(admin, org.id, { courseId: draft.id, code: 'NEXT' })).resolves.toMatchObject({ course_id: draft.id });
    expect(await db.learning_course_offerings.findUniqueOrThrow({ where: { id: offering.id } })).toMatchObject({ course_id: course.id, status: 'active' });
    expect(await db.learning_lesson_progress.findUniqueOrThrow({ where: { id: progress.id } })).toMatchObject({ lesson_id: lesson.id, progress_percent: progress.progress_percent });
    expect(await db.learning_lessons.findUniqueOrThrow({ where: { id: lesson.id } })).toMatchObject({ title: lesson.title });
  });
});
