import { ForbiddenException } from "@nestjs/common";
import { PythonLabSubmissionService } from "./python-lab-submission.service";

const studentId = "4a8c9793-67ec-4c70-9348-9a7e8924823f";
const orgId = "a9d73992-6240-45c7-8bf7-14600a8d6637";
const classId = "35031972-9c69-48f4-80dc-113e0a9062f9";
const assignmentId = "cc20258a-13c8-4f52-a09a-8be2eae83d83";
const attemptId = "b4827187-d2dc-411f-b29f-24dc26795f48";
const job = {
  id: "7058bc9a-f3f0-417a-bdb1-98bf51ec6960", organization_id: orgId, classroom_id: classId,
  state: "COMPLETED", source_code: "robot.home()\nprint('submitted source')", source_sha256: "a".repeat(64),
  plan: { steps: [{ op: "home" }] }, result: { assignmentContext: { classroomAssignmentId: assignmentId } },
};
const user = { vistaUserId: studentId, memberships: [{ organizationId: orgId, status: "active", permissions: ["learning.work.write"] }] } as any;

describe("PythonLabSubmissionService assignment binding", () => {
  it("rejects a simulation submitted to a different classroom assignment", async () => {
    const prisma = {
      $queryRawUnsafe: jest.fn()
        .mockResolvedValueOnce([job])
        .mockResolvedValueOnce([{ organization_id: orgId, classroom_id: classId, language: "python", title: "Python" }]),
      $executeRawUnsafe: jest.fn(),
    } as any;
    const learning = { startAttempt: jest.fn() } as any;
    const programming = { createProgram: jest.fn(), createVersion: jest.fn(), submit: jest.fn(), updateProgram: jest.fn() } as any;
    const service = new PythonLabSubmissionService(prisma, learning, programming);
    await expect(service.submit(user, job.id, { classroomAssignmentId: "7b1fd70f-9922-44b3-a615-0a93b051564c" })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("updates an existing assignment draft to the exact simulated code before versioning and submit", async () => {
    const prisma = {
      $queryRawUnsafe: jest.fn()
        .mockResolvedValueOnce([job])
        .mockResolvedValueOnce([{ organization_id: orgId, classroom_id: classId, language: "python", title: "Python" }])
        .mockResolvedValueOnce([{ program_id: "9253b72f-3605-497c-9ad2-f118121db66a" }]),
      $executeRawUnsafe: jest.fn().mockResolvedValue(1),
    } as any;
    const learning = { startAttempt: jest.fn().mockResolvedValue({ id: attemptId }) } as any;
    const programming = {
      updateProgram: jest.fn().mockResolvedValue({}),
      createVersion: jest.fn().mockResolvedValue({ id: "45f2585e-2c8f-437c-8ae6-421206f1d927" }),
      submit: jest.fn().mockResolvedValue({ id: "submission-1", attempt_id: attemptId }),
      createProgram: jest.fn(),
    } as any;
    const service = new PythonLabSubmissionService(prisma, learning, programming);
    const result = await service.submit(user, job.id, { classroomAssignmentId: assignmentId });
    expect(programming.updateProgram).toHaveBeenCalledWith(user, "9253b72f-3605-497c-9ad2-f118121db66a", expect.objectContaining({
      workspaceJson: expect.objectContaining({ source: job.source_code, sourceSha256: job.source_sha256, jobId: job.id }),
      robotProgram: { schemaVersion: 1, kind: "so101_plan", planVersion: "1.0", steps: job.plan.steps },
    }));
    expect(programming.createVersion).toHaveBeenCalled();
    expect(programming.submit).toHaveBeenCalled();
    expect(result).toMatchObject({ state: "submitted", submissionId: "submission-1", classroomAssignmentId: assignmentId });
  });
});
