import { ConflictException, NotFoundException } from '@nestjs/common';
import { validate } from 'class-validator';
import { EducationAdminService } from './education-admin.service';
import { UpdateCourseOfferingDto } from './dto/update-course-offering.dto';

const admin = { vistaUserId: 'admin-1', memberships: [{ organizationId: 'school-1', status: 'active', permissions: ['education.classroom.manage'] }] };

describe('EducationAdminService course offering assignment', () => {
  const createOffering = jest.fn();
  const updateOffering = jest.fn();
  const findOffering = jest.fn();
  const queryRaw = jest.fn();
  const updateMany = jest.fn();
  const transaction = jest.fn();
  const synchronizeCourseIn = jest.fn();
  const releaseIn = jest.fn();
  const createClassroomRow = jest.fn();
  const tx = { $queryRaw: queryRaw, learning_course_offerings: { create: createOffering, findFirst: findOffering, update: updateOffering, updateMany }, learning_classrooms: { create: createClassroomRow } };
  const service = new EducationAdminService(
    { $transaction: transaction } as never,
    { isSystemAdministrator: jest.fn().mockReturnValue(false) } as never,
    {} as never, {} as never, { synchronizeCourseIn, releaseIn } as never,
  );

  // F04 readiness rows: one deliverable module.
  const ready = [{ id: 'module-1', publishedActivities: 1, legacyCourse: false }];
  // Activation reads the locked course version first, then the readiness of its content.
  const courseRows = (lessons: unknown[]) => queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
    sql.join(' ').includes('publishedActivities') ? lessons : [{ id: 'course-1', status: 'published' }]);

  beforeEach(() => {
    [createOffering, updateOffering, findOffering, queryRaw, updateMany, transaction, synchronizeCourseIn, releaseIn, createClassroomRow].forEach(mock => mock.mockReset());
    transaction.mockImplementation(async (work: (client: typeof tx) => unknown) => work(tx));
  });

  it.each(['code', 'title', 'academicTerm'])(
    'rejects null for optional offering field %s instead of letting it reach service string operations',
    async (field) => {
      const errors = await validate(Object.assign(new UpdateCourseOfferingDto(), { [field]: null }));
      expect(errors.some((error) => error.property === field)).toBe(true);
    },
  );

  it('refuses an unpublished course or another school\'s course before creating an offering', async () => {
    queryRaw.mockResolvedValue([]);
    await expect((service as unknown as { createCourseOffering: Function }).createCourseOffering(admin, 'school-1', { courseId: 'course-1', code: 'R-101' }))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(createOffering).not.toHaveBeenCalled();
  });

  it('creates a draft organization offering from a published global course', async () => {
    queryRaw.mockResolvedValueOnce([{ id: 'course-1', status: 'published', organization_id: null, curriculum_locked: true }])
      .mockResolvedValueOnce([{ id: 'course-1', title: 'Robotics' }])
      .mockResolvedValueOnce([{ id: 'lesson-1', publishedActivities: 1, legacyCourse: false }]);
    createOffering.mockResolvedValue({ id: 'offering-1', course_id: 'course-1', status: 'draft' });
    await expect((service as unknown as { createCourseOffering: Function }).createCourseOffering(admin, 'school-1', { courseId: 'course-1', code: 'R-101' }))
      .resolves.toMatchObject({ status: 'draft' });
    expect(createOffering).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organization_id: 'school-1', course_id: 'course-1', status: 'draft' }) }));
  });

  it.each(['draft', 'active'])('updates a %s offering and clears optional fields', async (status) => {
    queryRaw.mockResolvedValue([{ id: 'offering-1', status }]);
    updateOffering.mockResolvedValue({ id: 'offering-1', code: 'R-102', status });
    const changes = { code: ' R-102 ', startAt: null, academicYear: null, maxStudents: null };
    expect(await validate(Object.assign(new UpdateCourseOfferingDto(), changes))).toEqual([]);
    await expect(service.updateCourseOffering(admin as never, 'school-1', 'offering-1', changes))
      .resolves.toMatchObject({ code: 'R-102', status });
    expect(queryRaw.mock.calls[0].slice(1)).toEqual(['offering-1', 'school-1']);
    expect(updateOffering).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'offering-1' },
      data: expect.objectContaining({ code: 'R-102', start_at: null, academic_year: null, max_students: null }),
    }));
  });

  it('rejects edits to completed offerings', async () => {
    queryRaw.mockResolvedValue([{ id: 'offering-1', status: 'completed' }]);
    await expect(service.updateCourseOffering(admin as never, 'school-1', 'offering-1', { title: 'Nope' }))
      .rejects.toBeInstanceOf(ConflictException);
    expect(updateOffering).not.toHaveBeenCalled();
  });

  it('activates a same-organization draft and synchronizes course enrollments', async () => {
    const txOffering = { id: 'offering-1', course_id: 'course-1', status: 'draft', end_at: null };
    findOffering.mockResolvedValue(txOffering);
    courseRows(ready);
    updateOffering.mockResolvedValue({ ...txOffering, status: 'active' });
    synchronizeCourseIn.mockResolvedValue({ classrooms: 1, enrolled: 2 });

    await expect(service.activateCourseOffering(admin as never, 'school-1', 'offering-1'))
      .resolves.toMatchObject({ status: 'active', enrollmentSync: { classrooms: 1, enrolled: 2 } });
    expect(findOffering).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'offering-1', organization_id: 'school-1',
        learning_courses: { is: { status: 'published', OR: [{ organization_id: null }, { organization_id: 'school-1' }] } },
      }),
    }));
    expect(updateOffering).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'active', updated_at: expect.any(Date) } }));
    expect(synchronizeCourseIn).toHaveBeenCalledWith(tx, 'course-1');
  });

  describe('F01/F04 offering activation and classroom creation', () => {
    const activate = () => (service as unknown as { activateCourseOffering: Function }).activateCourseOffering(admin, 'school-1', 'offering-1');
    const createRoom = () => (service as unknown as { createClassroom: Function }).createClassroom(admin, 'school-1', { offeringId: 'offering-1', name: 'A', code: 'A' });
    // Classroom creation locks the active offering first (course version rules), then reads the readiness of its course.
    const lockedOffering = (end_at: Date | null, lessons: unknown[] = ready) => queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
      sql.join(' ').includes('publishedActivities') ? lessons : [{ id: 'offering-1', course_id: 'course-1', end_at }]);

    it('refuses to activate a draft whose end date has passed and writes nothing', async () => {
      findOffering.mockResolvedValue({ id: 'offering-1', course_id: 'course-1', status: 'draft', end_at: new Date('2020-06-30T00:00:00.000Z') });
      courseRows(ready);
      await expect(activate()).rejects.toThrow(/ended on 2020-06-30\. Change its end date before activating it\./);
      expect(updateOffering).not.toHaveBeenCalled();
      expect(synchronizeCourseIn).not.toHaveBeenCalled();
    });

    it.each([
      ['has no modules', [], /no modules yet/],
      ['has a module without a published lesson and activity', [...ready, { id: 'module-2', publishedActivities: 0, legacyCourse: false }], /1 of 2 module\(s\) have no published lesson/],
    ])('refuses to activate when the course %s and writes nothing', async (_label, lessons, message) => {
      findOffering.mockResolvedValue({ id: 'offering-1', course_id: 'course-1', status: 'draft', end_at: null });
      courseRows(lessons);
      await expect(activate()).rejects.toBeInstanceOf(ConflictException);
      await expect(activate()).rejects.toThrow(message);
      expect(updateOffering).not.toHaveBeenCalled();
      expect(synchronizeCourseIn).not.toHaveBeenCalled();
    });

    it('activates a draft with a future end date and deliverable content (legacy built-in modules count as deliverable)', async () => {
      findOffering.mockResolvedValue({ id: 'offering-1', course_id: 'course-1', status: 'draft', end_at: new Date('2099-01-31T00:00:00.000Z') });
      courseRows([{ id: 'module-1', publishedActivities: 0, legacyCourse: true }]);
      updateOffering.mockResolvedValue({ id: 'offering-1', status: 'active' });
      synchronizeCourseIn.mockResolvedValue({ classrooms: 0, enrolled: 0 });
      await expect(activate()).resolves.toMatchObject({ status: 'active' });
      expect(updateOffering).toHaveBeenCalledTimes(1);
    });

    it('refuses to create a classroom on an ended offering and creates nothing', async () => {
      lockedOffering(new Date('2020-06-30T00:00:00.000Z'));
      await expect(createRoom()).rejects.toThrow(/ended on 2020-06-30\. Choose an offering that has not ended to create a classroom\./);
      expect(queryRaw.mock.calls[0].slice(1)).toEqual(['offering-1', 'school-1']);
      expect(createClassroomRow).not.toHaveBeenCalled();
    });

    it('refuses to create a classroom when the course content is not deliverable, and creates nothing', async () => {
      lockedOffering(null, [...ready, { id: 'module-2', publishedActivities: 0, legacyCourse: false }]);
      await expect(createRoom()).rejects.toThrow(/1 of 2 module\(s\) have no published lesson.*before you create a classroom/);
      expect(createClassroomRow).not.toHaveBeenCalled();
    });

    it('still creates a classroom on an active offering that has not ended (or has no end date)', async () => {
      for (const end_at of [null, new Date('2099-01-31T00:00:00.000Z')]) {
        lockedOffering(end_at);
        createClassroomRow.mockResolvedValueOnce({ id: 'class-1', offering_id: 'offering-1' });
        await expect(createRoom()).resolves.toMatchObject({ id: 'class-1' });
      }
      expect(createClassroomRow).toHaveBeenCalledTimes(2);
    });
  });

  it('deactivates only the scoped offering and releases its classrooms in the same transaction', async () => {
    updateMany.mockResolvedValue({ count: 1 });
    queryRaw.mockResolvedValue([{ id: 'room-1' }, { id: 'room-2' }]);
    await expect(service.deactivateCourseOffering(admin as never, 'school-1', 'offering-1'))
      .resolves.toEqual({ id: 'offering-1', status: 'draft' });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'offering-1', organization_id: 'school-1', status: 'active' },
      data: { status: 'draft', updated_at: expect.any(Date) },
    });
    expect(queryRaw.mock.calls[0].slice(1)).toEqual(['offering-1', 'school-1']);
    expect(releaseIn.mock.calls).toEqual([[tx, 'room-1'], [tx, 'room-2']]);
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it('allows retrying deactivation of a draft and denies cross-school requests', async () => {
    updateMany.mockResolvedValue({ count: 0 });
    findOffering.mockResolvedValue({ status: 'draft' });
    await expect(service.deactivateCourseOffering(admin as never, 'school-1', 'offering-1'))
      .resolves.toMatchObject({ status: 'draft' });
    await expect(service.deactivateCourseOffering(admin as never, 'school-2', 'offering-1'))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(releaseIn).not.toHaveBeenCalled();
  });
});
