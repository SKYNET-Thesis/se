import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { PhysicalExecutionService } from "./physical-execution.service";

/**
 * PR-S1 (Student = Web only). A student cannot start the real robot from the Web: `prepare` and `start` fail closed with 403 STUDENT_PHYSICAL_EXECUTION_DISABLED
 * before anything is read or written. Real runs go Instructor approval -> Operator Desktop. Stop/status/active/eligibility stay reachable so a run that was
 * already in flight can always be stopped and watched.
 */
const attemptId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const experimentId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const student = { vistaUserId: "student-1", status: "active", memberships: [{ status: "active", roleCode: "student", permissions: ["learning.experiment.execute"], organizationId: "org" }] } as never;
const instructor = { vistaUserId: "teacher-1", status: "active", memberships: [{ status: "active", roleCode: "instructor", permissions: ["learning.experiment.execute", "education.lab_session.manage"], organizationId: "org" }] } as never;
const noRole = { vistaUserId: "x", status: "active", memberships: [] } as never;

const FLAG = "VISTA_LEGACY_STUDENT_PHYSICAL_ENABLED";
const untouchable = () => { const fail = jest.fn(() => { throw new Error("touched the database or the runtime"); }); return { prisma: { $queryRaw: fail, $executeRaw: fail, $transaction: fail, $queryRawUnsafe: fail, $executeRawUnsafe: fail }, runtime: new Proxy({}, { get: () => fail }), fail }; };
const make = () => { const u = untouchable(); return { ...u, service: new PhysicalExecutionService(u.prisma as never, u.runtime as never) }; };

describe("PhysicalExecutionService: Student physical execution is locked", () => {
  const saved = process.env[FLAG];
  afterEach(() => { if (saved === undefined) delete process.env[FLAG]; else process.env[FLAG] = saved; });

  const expectLocked = async (call: () => Promise<unknown>) => {
    const error = await call().then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as ForbiddenException).getStatus()).toBe(403);
    expect((error as ForbiddenException).getResponse()).toMatchObject({ code: "STUDENT_PHYSICAL_EXECUTION_DISABLED" });
  };

  it.each([["unset", undefined], ["empty", ""], ["false", "false"], ["1", "1"], ["TRUE (not exact)", "TRUE"], ["yes", "yes"]])("is locked by default (%s): prepare and start answer 403 and touch nothing", async (_n, value) => {
    if (value === undefined) delete process.env[FLAG]; else process.env[FLAG] = value;
    const { service, fail } = make();
    await expectLocked(() => service.prepare(student, attemptId));
    await expectLocked(() => service.start(student, attemptId, { safetyConfirmed: true }));
    expect(fail).not.toHaveBeenCalled();
  });

  it("is locked for every role, not only students (an instructor cannot start a student's run through this path either)", async () => {
    delete process.env[FLAG];
    const { service, fail } = make();
    await expectLocked(() => service.prepare(instructor, attemptId));
    await expectLocked(() => service.start(instructor, attemptId));
    await expectLocked(() => service.start(noRole, attemptId));
    expect(fail).not.toHaveBeenCalled();
  });

  it("a safetyConfirmed flag from the browser cannot open the lock", async () => {
    delete process.env[FLAG];
    const { service } = make();
    await expectLocked(() => service.start(student, attemptId, { safetyConfirmed: true }));
  });

  it("only the exact value 'true' re-opens the legacy path (then the existing guards apply unchanged)", async () => {
    process.env[FLAG] = "true";
    const { service } = make();
    await expect(service.prepare(noRole, attemptId)).rejects.toBeInstanceOf(NotFoundException); // existing requireStudentCapability, not the lock
    await expect(service.start(noRole, attemptId)).rejects.toMatchObject({ response: { code: "PHYSICAL_EXECUTION_NOT_ELIGIBLE" } });
  });

  it("the lock never intercepts stop, status, active or eligibility: they keep their own guards so a run in flight can still be stopped", async () => {
    delete process.env[FLAG];
    const { service } = make();
    for (const call of [() => service.stop(noRole, experimentId), () => service.status(noRole, experimentId), () => service.active(noRole, attemptId), () => service.eligibility(noRole, attemptId)]) {
      await expect(call()).rejects.toMatchObject({ response: { code: "PHYSICAL_EXECUTION_NOT_ELIGIBLE" } });
    }
  });
});
