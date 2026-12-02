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
  const queryRaw = jest.fn();
  const updateMany = jest.fn();
  const transaction = jest.fn();
  const synchronizeCourseIn = jest.fn();
  const releaseIn = jest.fn();
  const tx = { $queryRaw: queryRaw, learning_course_offerings: { findFirst: findOffering, update: updateOffering, updateMany } };
  const service = new EducationAdminService(
    { $transaction: transaction, learning_courses: { findFirst: findCourse }, learning_course_offerings: { create: createOffering } } as never,
    { isSystemAdministrator: jest.fn().mockReturnValue(false) } as never,
    {} as never, {} as never, { synchronizeCourseIn, releaseIn } as never,
  );

  beforeEach(() => {
    [findCourse, createOffering, updateOffering, findOffering, queryRaw, updateMany, transaction, synchronizeCourseIn, releaseIn].forEach(mock => mock.mockReset());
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
    const txOffering = { id: 'offering-1', course_id: 'course-1', status: 'draft' };
    findOffering.mockResolvedValue(txOffering);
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
