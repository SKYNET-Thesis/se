import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { createClassroom, createDb, createStudent, createWorld, describeDb, enrollmentRows, joinClassroom, type Db } from '../learning/db-test-support';
import { EnrollmentDeliveryService } from '../learning/enrollment-delivery.service';
import { LearningScopeService } from '../learning/learning-scope.service';
import { EducationAdminService } from './education-admin.service';
import { SchoolAdminQueryService } from './school-admin-query.service';

/** Real PostgreSQL: one Course supports many Offerings (several schools, several per school); the list is tenant-scoped and reports the course. */
describeDb('course offerings (PostgreSQL)', () => {
  const db: Db = createDb();
  let service: EducationAdminService; let queries: SchoolAdminQueryService;
  beforeAll(async () => { await db.$connect(); const scope = new LearningScopeService(db as never); service = new EducationAdminService(db as never, scope, {} as never, {} as never, {} as never); queries = new SchoolAdminQueryService(db as never, scope); });
  afterAll(async () => { await db.$disconnect(); });
  /** A persisted administrator: created_by is a real foreign key. */
  const realUsers = new Map<string, string>();
  const manager = (organizationId: string) => ({ authUserId: 'a', vistaUserId: realUsers.get(organizationId) ?? '', email: 'm@test', status: 'active', systemRoleCodes: [], systemPermissions: [],
    memberships: [{ id: 'm', organizationId, roleCode: 'school_admin', status: 'active', permissions: ['education.classroom.manage', 'education.classroom.read'] }] }) as never;
  const school = async (suffix: string) => {
    const organization = await db.organizations.create({ data: { name: `offer ${suffix}`, type: 'institution', segment: 'education' } });
    realUsers.set(organization.id, (await db.users.create({ data: { full_name: `Admin ${suffix}`, signup_method: 'admin_created', status: 'active' } })).id);
    return organization;
  };

  const publishedCourse = async (title: string, organizationId?: string) => {
    const course = await db.learning_courses.create({ data: { title, status: 'published', organization_id: organizationId } });
    const lesson = await db.learning_lessons.create({ data: { course_id: course.id, title: 'Lesson', ordinal: 1 } });
    const section = await db.learning_sections.create({ data: { lesson_id: lesson.id, title: 'Section', ordinal: 1, status: 'published' } });
    await db.learning_activities.create({ data: {
      section_id: section.id, title: 'Reading', ordinal: 1, type: 'reading', status: 'published',
      content_ref: { kind: 'lesson_content', key: 'summary' },
      content: { version: 1, blocks: [{ type: 'paragraph', text: 'Course reading.' }] },
    } });
    return course;
  };

  it.each([false, true])('rejects an incomplete published course before locking it (has lesson: %s)', async (hasLesson) => {
    const a = await school(randomUUID());
    const course = await db.learning_courses.create({ data: { title: 'Incomplete', status: 'published' } });
    if (hasLesson) await db.learning_lessons.create({ data: { course_id: course.id, title: 'Empty lesson', ordinal: 1 } });

    await expect(service.createCourseOffering(manager(a.id), a.id, { courseId: course.id, code: 'INCOMPLETE' }))
      .rejects.toMatchObject({ response: { code: 'COURSE_CONTENT_INCOMPLETE' } });
    expect(await db.learning_course_offerings.count({ where: { course_id: course.id } })).toBe(0);
    expect(await db.learning_courses.findUniqueOrThrow({ where: { id: course.id } })).toMatchObject({ curriculum_locked: false });
  });

  it('lets two schools and one school (twice) each hold offerings of the same global course, without copying content', async () => {
    const s = randomUUID().slice(0, 8);
    const [a, b] = [await school(`a${s}`), await school(`b${s}`)];
    const course = await publishedCourse(`Global ${s}`);
    const lessonsBefore = await db.learning_lessons.count({ where: { course_id: course.id } });
    const a1 = await service.createCourseOffering(manager(a.id), a.id, { courseId: course.id, code: 'FALL', title: 'Fall', academicTerm: 'Fall', academicYear: 2026, startAt: '2026-09-01T00:00:00.000Z', endAt: '2026-12-20T00:00:00.000Z', enrollmentOpenAt: '2026-08-01T00:00:00.000Z', enrollmentCloseAt: '2026-08-25T00:00:00.000Z', maxStudents: 37 });
    const a2 = await service.createCourseOffering(manager(a.id), a.id, { courseId: course.id, code: 'SPRING' });
    const b1 = await service.createCourseOffering(manager(b.id), b.id, { courseId: course.id, code: 'FALL' });   // same code, other school: allowed
    expect([a1, a2, b1].map((o) => o.status)).toEqual(['draft', 'draft', 'draft']);
    expect(await db.learning_course_offerings.count({ where: { course_id: course.id } })).toBe(3);
    expect(await db.learning_lessons.count({ where: { course_id: course.id } })).toBe(lessonsBefore);            // nothing was duplicated
    expect(await db.learning_courses.count({ where: { title: { contains: `Global ${s}` } } })).toBe(1);

    const listedA = await queries.offerings(manager(a.id), a.id) as Array<{ code: string; courseId: string; academicTerm: string | null; academicYear: number | null; startAt: Date; endAt: Date; enrollmentOpenAt: Date; enrollmentCloseAt: Date; maxStudents: number; classrooms: number }>;
    expect(listedA.map((o) => o.code).sort()).toEqual(['FALL', 'SPRING']);                                         // only school A's, not B's
    expect(new Set(listedA.map((o) => o.courseId))).toEqual(new Set([course.id]));
    expect(listedA.find((o) => o.code === 'FALL')).toMatchObject({ academicTerm: 'Fall', academicYear: 2026, classrooms: 0 });
    expect(listedA.find((o) => o.code === 'FALL')).toMatchObject({ startAt: new Date('2026-09-01T00:00:00.000Z'), endAt: new Date('2026-12-20T00:00:00.000Z'), enrollmentOpenAt: new Date('2026-08-01T00:00:00.000Z'), enrollmentCloseAt: new Date('2026-08-25T00:00:00.000Z'), maxStudents: 37 });
    const listedB = await queries.offerings(manager(b.id), b.id) as Array<{ code: string }>;
    expect(listedB.map((o) => o.code)).toEqual(['FALL']);
  });

  it('counts classrooms per offering, and keeps classroom behaviour untouched', async () => {
    const s = randomUUID().slice(0, 8); const a = await school(`c${s}`);
    const course = await publishedCourse(`Counted ${s}`);
    const offering = await service.createCourseOffering(manager(a.id), a.id, { courseId: course.id, code: 'C1' }) as { id: string };
    await createClassroom(db, a.id, offering.id, `c1-${s}`); await createClassroom(db, a.id, offering.id, `c2-${s}`);
    const [listed] = await queries.offerings(manager(a.id), a.id) as Array<{ classrooms: number }>;
    expect(listed.classrooms).toBe(2);
  });

  it('rejects a duplicate code in the same school, an unpublished course and another school\'s course; refuses outsiders', async () => {
    const s = randomUUID().slice(0, 8); const [a, b] = [await school(`d${s}`), await school(`e${s}`)];
    const published = await publishedCourse(`P ${s}`);
    const draft = await db.learning_courses.create({ data: { title: `D ${s}`, status: 'draft' } });
    const ownedByB = await db.learning_courses.create({ data: { title: `B ${s}`, status: 'published', organization_id: b.id } });
    const ownedByA = await publishedCourse(`A ${s}`, a.id);
    await service.createCourseOffering(manager(a.id), a.id, { courseId: published.id, code: 'DUP' });
    await expect(service.createCourseOffering(manager(a.id), a.id, { courseId: published.id, code: 'DUP' })).rejects.toBeInstanceOf(ConflictException);
    await expect(service.createCourseOffering(manager(a.id), a.id, { courseId: draft.id, code: 'X' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.createCourseOffering(manager(a.id), a.id, { courseId: ownedByB.id, code: 'Y' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.createCourseOffering(manager(a.id), a.id, { courseId: ownedByA.id, code: 'OWN' })).resolves.toMatchObject({ status: 'draft' });   // its own school's course is allowed
    await expect(service.createCourseOffering(manager(b.id), a.id, { courseId: published.id, code: 'Z' })).rejects.toBeInstanceOf(NotFoundException);       // not a manager of school A
    await expect(Promise.resolve().then(() => queries.offerings(manager(b.id), a.id))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('stores offering metadata and refuses an inverted schedule on create and update (merged with the stored dates)', async () => {
    const s = randomUUID().slice(0, 8); const a = await school(`m${s}`);
    const course = await publishedCourse(`M ${s}`);
    const base = { courseId: course.id };
    await expect(service.createCourseOffering(manager(a.id), a.id, { ...base, code: 'BAD1', startAt: '2026-09-01T00:00:00Z', endAt: '2026-08-01T00:00:00Z' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createCourseOffering(manager(a.id), a.id, { ...base, code: 'BAD2', enrollmentOpenAt: '2026-09-02T00:00:00Z', enrollmentCloseAt: '2026-09-01T00:00:00Z' })).rejects.toBeInstanceOf(BadRequestException);
    expect(await db.learning_course_offerings.count({ where: { organization_id: a.id, code: { in: ['BAD1', 'BAD2'] } } })).toBe(0);   // nothing was saved
    const ok = await service.createCourseOffering(manager(a.id), a.id, { ...base, code: 'OK', startAt: '2026-09-01T00:00:00Z', endAt: '2027-01-01T00:00:00Z', enrollmentOpenAt: '2026-08-01T00:00:00Z', enrollmentCloseAt: '2026-09-15T00:00:00Z', maxStudents: 30 });
    expect(ok).toMatchObject({ max_students: 30 });
    const listed = await queries.offerings(manager(a.id), a.id) as unknown as Array<{ code: string }>;
    expect(listed.find((row) => row.code === 'OK')).toMatchObject({ maxStudents: 30 });
    // an update that sets only one date is checked against the stored other one
    await expect(service.updateCourseOffering(manager(a.id), a.id, ok.id, { endAt: '2026-08-15T00:00:00Z' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateCourseOffering(manager(a.id), a.id, ok.id, { enrollmentCloseAt: '2026-07-01T00:00:00Z' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.updateCourseOffering(manager(a.id), a.id, ok.id, { endAt: '2027-03-01T00:00:00Z' })).resolves.toMatchObject({ id: ok.id });
  });

  it('pauses one offering and restores its existing enrollments when activated again', async () => {
    const x = await createWorld(db);   // deliverable course: re-activating an offering requires it (F04), see the next test
    const student = await createStudent(db, x);
    const otherOffering = await db.learning_course_offerings.create({
      data: { organization_id: x.org.id, course_id: x.course.id, code: 'SECOND', status: 'active' },
    });
    const otherRoom = await createClassroom(db, x.org.id, otherOffering.id, 'SECOND');
    const enrollments = new EnrollmentDeliveryService(db as never);
    const adminService = new EducationAdminService(db as never, new LearningScopeService(db as never), {} as never, {} as never, enrollments);
    for (const room of [x.room, otherRoom]) {
      await joinClassroom(db, student, room.id);
      await enrollments.synchronizeClassroom(room.id);
    }

    await adminService.deactivateCourseOffering(manager(x.org.id), x.org.id, x.offering.id);
    const paused = await enrollmentRows(db, x.course.id, student.user.id);
    const revoked = paused.find(row => row.classroom_id === x.room.id)!;
    expect(revoked.status).toBe('revoked');
    expect(paused.find(row => row.classroom_id === otherRoom.id)?.status).toBe('active');
    expect(await db.learning_classroom_members.count({ where: { classroom_id: x.room.id, status: 'active' } })).toBe(1);
    await expect(adminService.createClassroom(manager(x.org.id), x.org.id, { offeringId: x.offering.id, name: 'New', code: 'NEW' }))
      .rejects.toBeInstanceOf(NotFoundException);

    await adminService.activateCourseOffering(manager(x.org.id), x.org.id, x.offering.id);
    const restored = await enrollmentRows(db, x.course.id, student.user.id);
    expect(restored).toHaveLength(2);
    expect(restored.find(row => row.classroom_id === x.room.id)).toMatchObject({ id: revoked.id, status: 'active' });
  });

  it('refuses to re-activate a paused offering whose course is no longer deliverable (COURSE_NOT_READY) and leaves everything untouched', async () => {
    const x = await createWorld(db, { deliverable: false });   // one module without a published section/activity
    const student = await createStudent(db, x);
    const enrollments = new EnrollmentDeliveryService(db as never);
    const adminService = new EducationAdminService(db as never, new LearningScopeService(db as never), {} as never, {} as never, enrollments);
    await joinClassroom(db, student, x.room.id);
    await enrollments.synchronizeClassroom(x.room.id);
    await adminService.deactivateCourseOffering(manager(x.org.id), x.org.id, x.offering.id);
    const paused = await enrollmentRows(db, x.course.id, student.user.id);

    await expect(adminService.activateCourseOffering(manager(x.org.id), x.org.id, x.offering.id))
      .rejects.toMatchObject({ response: { code: 'COURSE_NOT_READY' } });
    expect((await db.learning_course_offerings.findUniqueOrThrow({ where: { id: x.offering.id } })).status).toBe('draft');
    expect(await enrollmentRows(db, x.course.id, student.user.id)).toEqual(paused);
  });
});
