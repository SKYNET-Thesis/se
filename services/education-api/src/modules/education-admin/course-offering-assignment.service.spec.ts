import { ConflictException, NotFoundException } from '@nestjs/common';
import { validate } from 'class-validator';
import { EducationAdminService } from './education-admin.service';
import { UpdateCourseOfferingDto } from './dto/update-course-offering.dto';

const admin = { vistaUserId: 'admin-1', memberships: [{ organizationId: 'school-1', status: 'active', permissions: ['education.classroom.manage'] }] };

describe('EducationAdminService course offering assignment', () => {
  const findCourse = jest.fn();
  const createOffering = jest.fn();
  const updateOffering = jest.fn();
  const findOffering = jest.fn();
  const transaction = jest.fn();
  const synchronizeCourseIn = jest.fn();
  const createClassroomRow = jest.fn();
  const readinessRows = jest.fn();
  const service = new EducationAdminService(
    { $queryRaw: readinessRows, $transaction: transaction, learning_courses: { findFirst: findCourse }, learning_course_offerings: { create: createOffering, findFirst: findOffering, update: updateOffering }, learning_classrooms: { create: createClassroomRow } } as never,
    { isSystemAdministrator: jest.fn().mockReturnValue(false) } as never,
    {} as never, {} as never, {} as never,
  );

  beforeEach(() => { findCourse.mockReset(); createOffering.mockReset(); updateOffering.mockReset(); findOffering.mockReset(); transaction.mockReset(); synchronizeCourseIn.mockReset(); createClassroomRow.mockReset(); readinessRows.mockReset().mockResolvedValue([{ id: 'module-1', publishedActivities: 1, legacyCourse: false }]); });

  it.each(['code', 'title', 'academicTerm', 'academicYear'])(
    'rejects null for optional offering field %s instead of letting it reach service string operations',
    async (field) => {
      const errors = await validate(Object.assign(new UpdateCourseOfferingDto(), { [field]: null }));
      expect(errors.some((error) => error.property === field)).toBe(true);
    },
  );

  it('refuses an unpublished course or another school\'s course before creating an offering', async () => {
    findCourse.mockResolvedValue(null);
    await expect((service as unknown as { createCourseOffering: Function }).createCourseOffering(admin, 'school-1', { courseId: 'course-1', code: 'R-101' }))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(createOffering).not.toHaveBeenCalled();
  });

  it('creates an active organization offering from a published global course or the school\'s own published course', async () => {
    findCourse.mockResolvedValue({ id: 'course-1', status: 'published', title: 'Robotics' });
    createOffering.mockResolvedValue({ id: 'offering-1', course_id: 'course-1', status: 'draft' });
    await expect((service as unknown as { createCourseOffering: Function }).createCourseOffering(admin, 'school-1', { courseId: 'course-1', code: 'R-101' }))
      .resolves.toMatchObject({ status: 'draft' });
    expect(createOffering).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ organization_id: 'school-1', course_id: 'course-1', status: 'draft' }) }));
  });

  it('updates only draft offerings in the same organization', async () => {
    findOffering.mockResolvedValue({ id: 'offering-1', status: 'draft' });
    updateOffering.mockResolvedValue({ id: 'offering-1', code: 'R-102', status: 'draft' });
    await expect((service as unknown as { updateCourseOffering: Function }).updateCourseOffering(admin, 'school-1', 'offering-1', { code: ' R-102 ' }))
      .resolves.toMatchObject({ code: 'R-102' });
    expect(updateOffering).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'offering-1' }, data: expect.objectContaining({ code: 'R-102' }) }));

    findOffering.mockResolvedValueOnce({ id: 'offering-1', status: 'active' });
    await expect((service as unknown as { updateCourseOffering: Function }).updateCourseOffering(admin, 'school-1', 'offering-1', { title: 'Nope' }))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it('activates a same-organization draft and synchronizes course enrollments', async () => {
    const txOffering = { id: 'offering-1', course_id: 'course-1', status: 'draft', end_at: null };
    // F04: the course content is checked inside the same transaction (one deliverable module here).
    const tx = { $queryRaw: jest.fn().mockResolvedValue([{ id: 'module-1', publishedActivities: 2, legacyCourse: false }]), learning_course_offerings: { findFirst: findOffering, update: updateOffering } };
    transaction.mockImplementation(async (work: (client: unknown) => unknown) => work(tx));
    findOffering.mockResolvedValue(txOffering);
    updateOffering.mockResolvedValue({ ...txOffering, status: 'active' });
    synchronizeCourseIn.mockResolvedValue({ classrooms: 1, enrolled: 2 });
    const activationService = new EducationAdminService(
      { $transaction: transaction } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(false) } as never,
      {} as never, {} as never, { synchronizeCourseIn } as never,
    );

    await expect((activationService as unknown as { activateCourseOffering: Function }).activateCourseOffering(admin, 'school-1', 'offering-1'))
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
    const activationService = (lessons: unknown[]) => {
      const tx = { $queryRaw: jest.fn().mockResolvedValue(lessons), learning_course_offerings: { findFirst: findOffering, update: updateOffering } };
      transaction.mockImplementation(async (work: (client: unknown) => unknown) => work(tx));
      return new EducationAdminService({ $transaction: transaction } as never, { isSystemAdministrator: jest.fn().mockReturnValue(false) } as never, {} as never, {} as never, { synchronizeCourseIn } as never);
    };
    const activate = (svc: EducationAdminService) => (svc as unknown as { activateCourseOffering: Function }).activateCourseOffering(admin, 'school-1', 'offering-1');
    const ready = [{ id: 'module-1', publishedActivities: 1, legacyCourse: false }];

    it('refuses to activate a draft whose end date has passed and writes nothing', async () => {
      findOffering.mockResolvedValue({ id: 'offering-1', course_id: 'course-1', status: 'draft', end_at: new Date('2020-06-30T00:00:00.000Z') });
      const svc = activationService(ready);
      await expect(activate(svc)).rejects.toThrow(/ended on 2020-06-30\. Change its end date before activating it\./);
      expect(updateOffering).not.toHaveBeenCalled();
      expect(synchronizeCourseIn).not.toHaveBeenCalled();
    });

    it.each([
      ['has no modules', [], /no modules yet/],
      ['has a module without a published lesson and activity', [...ready, { id: 'module-2', publishedActivities: 0, legacyCourse: false }], /1 of 2 module\(s\) have no published lesson/],
    ])('refuses to activate when the course %s and writes nothing', async (_label, lessons, message) => {
      findOffering.mockResolvedValue({ id: 'offering-1', course_id: 'course-1', status: 'draft', end_at: null });
      const svc = activationService(lessons);
      await expect(activate(svc)).rejects.toBeInstanceOf(ConflictException);
      await expect(activate(svc)).rejects.toThrow(message);
      expect(updateOffering).not.toHaveBeenCalled();
      expect(synchronizeCourseIn).not.toHaveBeenCalled();
    });

    it('activates a draft with a future end date and deliverable content (legacy built-in modules count as deliverable)', async () => {
      findOffering.mockResolvedValue({ id: 'offering-1', course_id: 'course-1', status: 'draft', end_at: new Date('2099-01-31T00:00:00.000Z') });
      updateOffering.mockResolvedValue({ id: 'offering-1', status: 'active' });
      synchronizeCourseIn.mockResolvedValue({ classrooms: 0, enrolled: 0 });
      await expect(activate(activationService([{ id: 'module-1', publishedActivities: 0, legacyCourse: true }]))).resolves.toMatchObject({ status: 'active' });
      expect(updateOffering).toHaveBeenCalledTimes(1);
    });

    it('refuses to create a classroom on an ended offering and creates nothing', async () => {
      findOffering.mockResolvedValue({ id: 'offering-1', end_at: new Date('2020-06-30T00:00:00.000Z') });
      await expect((service as unknown as { createClassroom: Function }).createClassroom(admin, 'school-1', { offeringId: 'offering-1', name: 'A', code: 'A' }))
        .rejects.toThrow(/ended on 2020-06-30\. Choose an offering that has not ended to create a classroom\./);
      expect(findOffering).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organization_id: 'school-1', status: 'active' }), select: { id: true, end_at: true, course_id: true } }));
      expect(createClassroomRow).not.toHaveBeenCalled();
    });

    it('refuses to create a classroom when the course became undeliverable after activation, and creates nothing', async () => {
      findOffering.mockResolvedValue({ id: 'offering-1', course_id: 'course-1', end_at: null });
      readinessRows.mockResolvedValue([{ id: 'module-1', publishedActivities: 1, legacyCourse: false }, { id: 'module-2', publishedActivities: 0, legacyCourse: false }]);
      await expect((service as unknown as { createClassroom: Function }).createClassroom(admin, 'school-1', { offeringId: 'offering-1', name: 'A', code: 'A' }))
        .rejects.toThrow(/1 of 2 module\(s\) have no published lesson.*before you create a classroom/);
      expect(createClassroomRow).not.toHaveBeenCalled();
    });

    it('still creates a classroom on an active offering that has not ended (or has no end date)', async () => {
      for (const end_at of [null, new Date('2099-01-31T00:00:00.000Z')]) {
        findOffering.mockResolvedValueOnce({ id: 'offering-1', end_at });
        createClassroomRow.mockResolvedValueOnce({ id: 'class-1', offering_id: 'offering-1' });
        await expect((service as unknown as { createClassroom: Function }).createClassroom(admin, 'school-1', { offeringId: 'offering-1', name: 'A', code: 'A' }))
          .resolves.toMatchObject({ id: 'class-1' });
      }
      expect(createClassroomRow).toHaveBeenCalledTimes(2);
    });
  });
});
