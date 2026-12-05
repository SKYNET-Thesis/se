import { ConflictException, ForbiddenException } from "@nestjs/common";
import { PythonLabService } from "./python-lab.service";

const studentId = "4a8c9793-67ec-4c70-9348-9a7e8924823f";
const organizationId = "a9d73992-6240-45c7-8bf7-14600a8d6637";
const classroomId = "35031972-9c69-48f4-80dc-113e0a9062f9";
const assignmentId = "cc20258a-13c8-4f52-a09a-8be2eae83d83";
const unlocked = () => ({ assertPrerequisites: jest.fn().mockResolvedValue(undefined) }) as any;
const user = { vistaUserId: studentId, memberships: [{ organizationId, status: "active", permissions: ["learning.work.write"] }] } as any;

function jobRow(result: unknown) {
  return {
    id: "b4827187-d2dc-411f-b29f-24dc26795f48", organization_id: organizationId, learner_user_id: studentId,
    classroom_id: classroomId, lesson_ref: "Course / Lesson", mode: "simulation", state: "CREATED", source_code: "robot.home()",
    source_sha256: "a".repeat(64), plan: null, stdout: null, diagnostic: null, result, claimed_by_device_id: null,
    lease_expires_at: null, attempts: 0, max_attempts: 3, cancel_requested_at: null, created_at: new Date(), updated_at: new Date(),
    started_at: null, finished_at: null, expires_at: new Date(Date.now() + 60_000),
  };
}

describe("PythonLabService assignment context", () => {
  it("validates the assigned classroom and persists assignment context with the job", async () => {
    const row = jobRow({ assignmentContext: { classroomAssignmentId: assignmentId } });
    const tx = {
      $queryRawUnsafe: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([row]),
      $queryRaw: jest.fn().mockResolvedValue([{ n: 0 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };
    const prisma = {
      $queryRawUnsafe: jest.fn().mockResolvedValue([{ organization_id: organizationId, classroom_id: classroomId, lesson_ref: "Course / Lesson" }]),
      $transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(tx)),
    } as any;
    const service = new PythonLabService(prisma, unlocked());
    const result = await service.create(user, { organizationId, classroomAssignmentId: assignmentId, classroomId, source: "robot.home()", idempotencyKey: "assignment-key-1" });
    expect(result).toMatchObject({ classroomId, lessonRef: "Course / Lesson", assignmentContext: { classroomAssignmentId: assignmentId } });
    expect(prisma.$queryRawUnsafe.mock.calls[0][0]).toContain("a.constraints->>'language'='python'");
    const insert = tx.$queryRawUnsafe.mock.calls[1];
    expect(insert[0]).toContain("idempotency_key, result");
    expect(insert[8]).toBe(JSON.stringify({ assignmentContext: { classroomAssignmentId: assignmentId } }));
  });

  it("denies an assignment that is not available to the Student before creating a job", async () => {
    const prisma = { $queryRawUnsafe: jest.fn().mockResolvedValue([]), $transaction: jest.fn() } as any;
    const service = new PythonLabService(prisma, unlocked());
    await expect(service.create(user, { organizationId, classroomAssignmentId: assignmentId, source: "robot.home()", idempotencyKey: "assignment-key-2" })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("denies a run for an assignment in a locked module before creating a job", async () => {
    const prisma = { $queryRawUnsafe: jest.fn().mockResolvedValue([{ organization_id: organizationId, classroom_id: classroomId, lesson_id: "lesson-2", lesson_ref: "Course / Lesson" }]), $transaction: jest.fn() } as any;
    const progression = { assertPrerequisites: jest.fn().mockRejectedValue(new ConflictException({ code: "PREREQUISITE_NOT_COMPLETED", message: "Complete Module 1 before starting this lesson." })) } as any;
    const service = new PythonLabService(prisma, progression);
    await expect(service.create(user, { organizationId, classroomAssignmentId: assignmentId, source: "robot.home()", idempotencyKey: "assignment-key-3" })).rejects.toMatchObject({ response: { code: "PREREQUISITE_NOT_COMPLETED" } });
    expect(progression.assertPrerequisites).toHaveBeenCalledWith(prisma, studentId, "lesson-2");
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
