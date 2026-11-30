import { ConflictException } from '@nestjs/common';
import { assertLessonOrderMutable } from './course-lifecycle';

describe('reordering the modules of a course', () => {
  const db = (builtIn: boolean) => ({ $queryRaw: jest.fn(async () => [{ builtIn }]) }) as never;

  it('is refused for the built-in Course 1, whose learning items are generated from the module order', async () => {
    await expect(assertLessonOrderMutable(db(true), 'course-1')).rejects.toBeInstanceOf(ConflictException);
  });

  it('is allowed for authored courses', async () => {
    await expect(assertLessonOrderMutable(db(false), 'course-2')).resolves.toBeUndefined();
  });
});
