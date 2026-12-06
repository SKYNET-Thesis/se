import { BadRequestException } from '@nestjs/common';
import { AssignmentConfigService } from './assignment-config.service';

describe('Assignment delivery schedule', () => {
  const classroomId = 'classroom-1';
  const assignmentId = 'assignment-1';
  const availableFrom = '2030-01-01T09:00:00.000Z';
  const dueAt = '2030-01-01T11:00:00.000Z';

  function fixture() {
    const delivery = {
      id: 'delivery-1',
      status: 'draft',
      available_from: null,
      due_at: null,
      close_at: null,
      max_attempts: null,
    };
    const query = jest.fn()
      .mockResolvedValueOnce([delivery])
      .mockImplementationOnce(async (_sql, opening, due) => [{
        ...delivery, available_from: opening, due_at: due,
      }]);
    const transaction = async (callback: (tx: { $queryRaw: typeof query }) => unknown) =>
      callback({ $queryRaw: query });
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ classroom_id: classroomId }]),
      $transaction: transaction,
    };
    const scope = { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) };
    return { service: new AssignmentConfigService(prisma as never, scope as never), query };
  }

  it('TC-FR03-06 saves opening and due times in chronological order', async () => {
    const { service } = fixture();
    await expect(service.updateSchedule({} as never, classroomId, assignmentId, { availableFrom, dueAt }))
      .resolves.toMatchObject({ available_from: new Date(availableFrom), due_at: new Date(dueAt) });
  });

  it('TC-FR03-07 accepts a schedule with opening and without a due time', async () => {
    const { service } = fixture();
    await expect(service.updateSchedule({} as never, classroomId, assignmentId, { availableFrom }))
      .resolves.toMatchObject({ available_from: new Date(availableFrom), due_at: null });
  });

  it('TC-FR03-08 refuses a due time just before opening and performs no write', async () => {
    const { service, query } = fixture();
    await expect(service.updateSchedule({} as never, classroomId, assignmentId, {
      availableFrom, dueAt: '2030-01-01T08:59:00.000Z',
    })).rejects.toThrow(BadRequestException);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
