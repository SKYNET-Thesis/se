import { ConflictException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { LearningScopeService } from './learning-scope.service';
import { LearningService, mergeLessonContent, stableJson } from './learning.service';
import { isIsolatedIntegrationDatabase } from './isolated-db-target';

const requested = process.env.RUN_POSTGRES_INTEGRATION === '1';
const configuredUrl = process.env.VISTA_INTEGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const isolatedIdentity = isIsolatedIntegrationDatabase(configuredUrl);
if (requested && !isolatedIdentity) throw new Error('PostgreSQL integration tests require the exact disposable loopback target named by VISTA_TEST_DATABASE_NAME/VISTA_TEST_DATABASE_PORT.');
const describeDb = requested && isolatedIdentity ? describe : describe.skip;

describe('lesson content merge helpers', () => {
  it('keeps unsent keys, replaces sent keys and removes keys sent as null', () => {
    expect(mergeLessonContent({ a: 1, b: { x: 1 }, c: 3 }, { b: { y: 2 }, c: null })).toEqual({ a: 1, b: { y: 2 } });
    expect(mergeLessonContent(null, { a: 1 })).toEqual({ a: 1 });
  });
  it('compares content independent of key order', () => {
    expect(stableJson({ a: 1, b: [{ y: 1, x: 2 }] })).toBe(stableJson({ b: [{ x: 2, y: 1 }], a: 1 }));
    expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }));
  });
});

describeDb('real PostgreSQL lesson content integrity and concurrent editing', () => {
  const db = new PrismaClient({ datasources: { db: { url: configuredUrl ?? 'postgresql://disabled:disabled@127.0.0.1:1/disabled' } } });
  const administrator = { vistaUserId: '00000000-0000-4000-8000-000000000001', status: 'active', systemPermissions: ['org.manage'], memberships: [] };
  const learning = new LearningService(db as never, new LearningScopeService(db as never) as never);
  const original = { version: 1, summary: 'Old summary', courseOverview: { label: 'Course 1' }, conceptSections: [{ title: 'A', content: 'B' }], safetyNotes: ['wear glasses'] };

  beforeAll(async () => db.$connect());
  afterAll(async () => db.$disconnect());

  async function lesson() {
    const course = await db.learning_courses.create({ data: { title: `integrity ${crypto.randomUUID().slice(0, 8)}`, status: 'draft' } });
    return db.learning_lessons.create({ data: { course_id: course.id, title: 'Lesson', ordinal: 1, content: original } });
  }
  const stored = async (id: string) => (await db.learning_lessons.findUniqueOrThrow({ where: { id } }));

  it('a PATCH that changes only the summary keeps every other content field (built-in course marker, sections, safety notes)', async () => {
    const l = await lesson();
    await learning.updateCourseLesson(administrator as never, l.id, { content: { summary: 'New summary' } });
    expect((await stored(l.id)).content).toEqual({ ...original, summary: 'New summary' });
  });

  it('a PATCH that changes only the title does not touch the content', async () => {
    const l = await lesson();
    await learning.updateCourseLesson(administrator as never, l.id, { title: 'Renamed' });
    const row = await stored(l.id);
    expect(row.title).toBe('Renamed'); expect(row.content).toEqual(original);
  });

  it('a client that sends a partial object cannot erase the courseOverview marker', async () => {
    const l = await lesson();
    await learning.updateCourseLesson(administrator as never, l.id, { content: { conceptSections: [] } });
    expect(((await stored(l.id)).content as Record<string, unknown>).courseOverview).toEqual({ label: 'Course 1' });
  });

  it('rejects non-object content', async () => {
    const l = await lesson();
    await expect(learning.updateCourseLesson(administrator as never, l.id, { content: [] as never })).rejects.toThrow(/object/);
    expect((await stored(l.id)).content).toEqual(original);
  });

  it('the second of two saves that started from the same content is refused with LESSON_CHANGED and writes nothing', async () => {
    const l = await lesson();
    await learning.updateCourseLesson(administrator as never, l.id, { content: { summary: 'First editor' }, expectedContent: original });
    const second = learning.updateCourseLesson(administrator as never, l.id, { content: { summary: 'Second editor' }, expectedContent: original });
    await expect(second).rejects.toBeInstanceOf(ConflictException);
    await expect(second).rejects.toMatchObject({ response: { code: 'LESSON_CHANGED' } });
    expect(((await stored(l.id)).content as Record<string, unknown>).summary).toBe('First editor');
  });

  it('two truly concurrent saves from the same start: exactly one wins, the other gets 409', async () => {
    const l = await lesson();
    const results = await Promise.allSettled(['A', 'B'].map((s) => learning.updateCourseLesson(administrator as never, l.id, { content: { summary: s }, expectedContent: original })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('a client that sends no precondition still works (backward compatible) and a matching precondition succeeds', async () => {
    const l = await lesson();
    await learning.updateCourseLesson(administrator as never, l.id, { content: { summary: 'No precondition' } });
    const now = (await stored(l.id)).content as Record<string, unknown>;
    await learning.updateCourseLesson(administrator as never, l.id, { content: { summary: 'With precondition' }, expectedContent: now });
    expect(((await stored(l.id)).content as Record<string, unknown>).summary).toBe('With precondition');
  });
});
