import { NotFoundException } from '@nestjs/common';
import { QuestionBankService } from './question-bank.service';

/** The authoring list of questions that are not yet published, so an author can review and publish imported drafts. */
describe('QuestionBankService.unpublishedForLesson', () => {
  const ORG = '11111111-1111-4111-8111-111111111111';
  const LESSON = '33333333-3333-4333-8333-333333333333';
  const author = { vistaUserId: '88888888-8888-4888-8888-888888888888', status: 'active', systemPermissions: [], memberships: [] } as never;
  const row = {
    id: 'v1', question_id: 'q1', type: 'single_choice', status: 'draft', stem: 'Which part holds an object?', version_number: 1,
    options: [{ id: 'a', text: 'Gripper' }, { id: 'b', text: 'Base' }], answer_key: ['a'], explanation: 'The gripper holds objects.',
    question: { code: 'IMP-1' }, objectives: [{ objective: { code: 'LO-1' } }],
  };
  const build = (isAuthorOfSchool: boolean) => {
    const db = {
      learning_lessons: { findUnique: jest.fn(async () => ({ id: LESSON, course_id: 'c1', learning_courses: { organization_id: ORG } })) },
      $queryRaw: jest.fn(async () => (isAuthorOfSchool ? [{ id: 'membership' }] : [])),
      learning_question_versions: { findMany: jest.fn(async () => [row]) },
    };
    return { db, service: new QuestionBankService(db as never) };
  };

  it("returns the lesson's draft and in-review versions with what a reviewer needs to check", async () => {
    const { db, service } = build(true);
    await expect(service.unpublishedForLesson(author, LESSON)).resolves.toEqual([{
      versionId: 'v1', questionId: 'q1', code: 'IMP-1', type: 'single_choice', status: 'draft', stem: row.stem,
      options: row.options, answerKey: ['a'], explanation: row.explanation, objectiveCodes: ['LO-1'],
    }]);
    const query = (db.learning_question_versions.findMany.mock.calls as unknown as Array<[{ where: unknown; take: number }]>)[0][0];
    expect(query.where).toEqual({ status: { in: ['draft', 'in_review'] }, question: { is: { lesson_id: LESSON } } });
    expect(query.take).toBe(200);
  });

  it('does not reveal anything to someone who cannot author the course', async () => {
    const { db, service } = build(false);
    await expect(service.unpublishedForLesson(author, LESSON)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.learning_question_versions.findMany).not.toHaveBeenCalled();
  });
});
