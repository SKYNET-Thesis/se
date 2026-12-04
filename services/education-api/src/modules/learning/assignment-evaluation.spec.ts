import { ConflictException, NotFoundException } from '@nestjs/common';
import { AssignmentConfigService } from './assignment-config.service';
import { evaluationReadinessIssue } from './assignment-evaluation';
import { LearningService } from './learning.service';
import { ProgrammingService } from './programming.service';
import { SubmissionFilesService } from './submission-files.service';

/** F09/F13/F16 regression tests. Every database, storage and scope dependency is mocked. */
const user = { vistaUserId: 'user-1', status: 'active', memberships: [], systemPermissions: [] } as never;
const programming = { kind: 'symbolic_program' };

describe('F09 evaluation readiness rule', () => {
  it.each([
    ['automatic with a challenge that has success conditions', { constraints: programming, challengeId: 'ch', gradingMethod: 'automatic', successConditionCount: 2 }],
    ['manual without a challenge', { constraints: programming, challengeId: null, gradingMethod: 'manual' }],
    ['unset grading without a challenge', { constraints: {}, challengeId: null, gradingMethod: null }],
    ['a quiz', { constraints: { kind: 'knowledge_check' }, challengeId: null, gradingMethod: 'automatic' }],
    ['a physical lab', { constraints: { kind: 'physical_lab' }, challengeId: 'ch', gradingMethod: null, successConditionCount: 0 }],
  ])('accepts %s', (_name, input) => expect(evaluationReadinessIssue(input)).toBeNull());

  it('refuses automatic grading without a challenge and a challenge without success conditions', () => {
    expect(evaluationReadinessIssue({ constraints: programming, challengeId: null, gradingMethod: 'automatic' })?.code).toBe('EVALUATION_NOT_CONFIGURED');
    expect(evaluationReadinessIssue({ constraints: programming, challengeId: 'ch', gradingMethod: 'manual', successConditionCount: 0 })?.code).toBe('CHALLENGE_HAS_NO_EVALUATION');
  });
});

describe('F09 with Python Lab assignments', () => {
  const python = { language: 'python' };

  it('explains automatic grading without mentioning Blockly, and accepts manual or unset grading', () => {
    const issue = evaluationReadinessIssue({ constraints: python, challengeId: null, gradingMethod: 'automatic' });
    expect(issue?.code).toBe('EVALUATION_NOT_CONFIGURED');
    expect(issue?.message).toContain('Python Lab');
    expect(issue?.message).not.toContain('Blockly');
    expect(evaluationReadinessIssue({ constraints: python, challengeId: null, gradingMethod: 'manual' })).toBeNull();
    expect(evaluationReadinessIssue({ constraints: python, challengeId: null, gradingMethod: null })).toBeNull();
  });
});

describe('F09 publish cannot bypass evaluation readiness', () => {
  const publish = (row: Record<string, unknown>) => {
    const query = jest.fn()
      .mockResolvedValueOnce([{ id: 'delivery-1', status: 'draft', classroom_status: 'active', constraints: programming, ...row }])
      .mockResolvedValue([{ id: 'delivery-1', status: 'published' }]);
    const service = new LearningService({ $transaction: jest.fn(async (work) => work({ $queryRaw: query })) } as never, { assertTeacherClassroomAccess: jest.fn() } as never);
    return { run: () => service.publishAssignment(user, 'class-1', 'assignment-1'), query };
  };

  it('rejects automatic grading without a challenge and writes nothing', async () => {
    const t = publish({ challenge_id: null, grading_method: 'automatic', success_condition_count: 0 });
    await expect(t.run()).rejects.toMatchObject({ response: { code: 'EVALUATION_NOT_CONFIGURED' } });
    expect(t.query).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['a manual assignment without a challenge', { challenge_id: null, grading_method: 'manual', success_condition_count: 0 }],
    ['an automatic challenge assignment', { challenge_id: 'ch', grading_method: 'automatic', success_condition_count: 1 }],
  ])('publishes %s', async (_name, row) => {
    await expect(publish(row).run()).resolves.toMatchObject({ status: 'published' });
  });
  it('leaves an already published delivery untouched', async () => {
    await expect(publish({ status: 'published', challenge_id: null, grading_method: 'automatic' }).run()).resolves.toMatchObject({ status: 'published' });
  });

  const academic = (row: Record<string, unknown>) => {
    const update = jest.fn(async () => ({}));
    const query = jest.fn(async (strings: TemplateStringsArray) => (String(strings[0]).includes('current_method') || strings.join('').includes('current_method') ? [row] : [{ max_score: null }]));
    const service = new AssignmentConfigService({ $queryRaw: query, learning_assignments: { update } } as never, {} as never);
    jest.spyOn(service as never, 'authorize' as never).mockResolvedValue({ isQuiz: false } as never);
    jest.spyOn(service, 'getAcademic').mockResolvedValue({} as never);
    return { run: () => service.updateAcademic(user, 'c', 'a', { gradingMethod: 'automatic' }), update };
  };

  it('keeps draft authoring free but refuses to switch a delivered assignment to an impossible grading method', async () => {
    const draft = academic({ constraints: programming, challenge_id: null, current_method: null, delivered: false });
    await expect(draft.run()).resolves.toBeDefined();
    expect(draft.update).toHaveBeenCalled();
    const delivered = academic({ constraints: programming, challenge_id: null, current_method: 'manual', delivered: true });
    await expect(delivered.run()).rejects.toBeInstanceOf(ConflictException);
    expect(delivered.update).not.toHaveBeenCalled();
  });
  it('lets an existing automatic record be re-saved', async () => {
    await expect(academic({ constraints: programming, challenge_id: null, current_method: 'automatic', delivered: true }).run()).resolves.toBeDefined();
  });
});

describe('F13 a submitted attempt cannot be changed through the API', () => {
  const submitted = { attempt_status: 'submitted', delivery_status: 'published', available_from: null, close_at: null, attempt_id: 'attempt-1', classroom_id: 'class-1', assignment_id: 'assignment-1', program_id: 'program-1' };

  it('rejects a program update and writes nothing', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce([{ id: 'program-1', assignment_id: 'assignment-1' }])
      .mockResolvedValue([submitted]);
    const service = new ProgrammingService({ $queryRaw: query } as never, { assertStudentClassroomAccess: jest.fn() } as never);
    await expect(service.updateProgram(user, 'program-1', { workspaceJson: { blocks: {} } } as never)).rejects.toMatchObject({ response: { code: 'ATTEMPT_NOT_IN_PROGRESS' } });
    expect(query.mock.calls.some((call) => String(call[0]).includes('UPDATE'))).toBe(false);
  });
});

describe('F16 instructor attachment access', () => {
  it('denies an instructor without review permission before listing or signing anything', async () => {
    const createDownload = jest.fn();
    const query = jest.fn().mockResolvedValue([{ classroom_id: 'class-2' }]);
    const assertTeacherClassroomPermission = jest.fn().mockRejectedValue(new NotFoundException('Classroom was not found.'));
    const service = new SubmissionFilesService({ $queryRaw: query } as never, { assertTeacherClassroomPermission } as never, { createDownload } as never);
    await expect(service.teacherList(user, 'attempt-1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.teacherDownloadUrl(user, 'attempt-1', 'file-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(assertTeacherClassroomPermission).toHaveBeenCalledWith(user, 'class-2', ['learning.work.review']);
    expect(query).toHaveBeenCalledTimes(2);
    expect(createDownload).not.toHaveBeenCalled();
  });
});
