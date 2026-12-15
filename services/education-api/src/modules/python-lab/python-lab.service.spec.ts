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
    expect(prisma.$queryRawUnsafe.mock.calls[0][0]).toContain("a.constraints->>'language' IN ('python','blockly')");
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

// ---------------------------------------------------------------------------------------------------------------------
// PR-A1: the server decides PASS / FAIL / NOT_EVALUATED from evidence; a COMPLETED job alone is never "passed".
// The simulation reports below are synthetic unit-test inputs shaped like the Edge MuJoCo engine output.
// ---------------------------------------------------------------------------------------------------------------------
const deviceId = "7f1c2b9e-0d4a-4e61-9b52-3a8d5c6e7f10";
const device = { id: deviceId, organizationId, name: "test-edge", deviceKind: "edge_runtime", robotId: null } as any;
const hex = (c: string) => c.repeat(64);
const goodPlan = { schema: "vista.so101-plan", schemaVersion: "1.0", steps: [{ op: "home" }, { op: "move_joint", joint: "shoulder_pan", degrees: 30, duration_s: 2 }] };
const mujocoReport = (over: Record<string, unknown> = {}) => ({
  engine: "mujoco", ok: true, modelSha256: hex("a"), stateDigest: hex("b"), mjSteps: 1200, simTime: 5, duration_s: 5, collisions: [],
  finalPose: { shoulder_pan: 30, shoulder_lift: 0, elbow_flex: 0, wrist_flex: 0, wrist_roll: 0 }, ...over,
});
function simulatingRow(result: unknown) {
  return { ...jobRow(result), state: "SIMULATING", claimed_by_device_id: deviceId, lease_expires_at: new Date(Date.now() + 20_000), attempts: 1 };
}
const criteriaRow = (criteria: unknown) => [{ criteria }];
function resultHarness(job: ReturnType<typeof simulatingRow>, ...between: unknown[][]) {
  // $queryRawUnsafe call order inside result(): owned() -> [criteria lookup, only for a COMPLETED job with an assignment] -> UPDATE ... RETURNING
  const queue: unknown[][] = [[job], ...between, [{ ...job, state: "DONE" }]];
  const tx = { $queryRawUnsafe: jest.fn().mockImplementation(async () => queue.shift() ?? []), $executeRaw: jest.fn().mockResolvedValue(1), $executeRawUnsafe: jest.fn().mockResolvedValue(1) };
  const prisma = { $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)) } as any;
  return { tx, service: new PythonLabService(prisma, unlocked()) };
}
const updateCall = (tx: { $queryRawUnsafe: jest.Mock }) => tx.$queryRawUnsafe.mock.calls.find((c) => String(c[0]).includes("UPDATE public.python_lab_jobs SET state=$2"))!;
const storedResult = (tx: { $queryRawUnsafe: jest.Mock }) => JSON.parse(updateCall(tx)[6]);
const withCtx = { assignmentContext: { classroomAssignmentId: assignmentId } };

describe("PythonLabService.result: evaluation", () => {
  it("stores PASS for a COMPLETED MuJoCo run that meets the assignment's simulationCriteria", async () => {
    const { tx, service } = resultHarness(simulatingRow(withCtx), criteriaRow({ version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } } }));
    await service.result(device, "b4827187-d2dc-411f-b29f-24dc26795f48", { status: "completed", plan: goodPlan, simulation: mujocoReport() });
    expect(updateCall(tx)[2]).toBe("COMPLETED");
    expect(storedResult(tx).evaluation).toMatchObject({ verdict: "PASS", engine: "mujoco", criteriaVersion: 1 });
    expect(String(tx.$queryRawUnsafe.mock.calls[1][0])).toContain("simulationCriteria");
    expect(tx.$queryRawUnsafe.mock.calls[1][1]).toBe(assignmentId);
  });

  it("stores FAIL when the measured pose misses the target", async () => {
    const { tx, service } = resultHarness(simulatingRow(withCtx), criteriaRow({ version: 1, finalPose: { shoulder_pan: { target: 80, tolerance: 5 } } }));
    await service.result(device, "b4827187-d2dc-411f-b29f-24dc26795f48", { status: "completed", plan: goodPlan, simulation: mujocoReport() });
    expect(updateCall(tx)[2]).toBe("COMPLETED");
    expect(storedResult(tx).evaluation).toMatchObject({ verdict: "FAIL", reason: "CRITERIA_NOT_MET" });
  });

  it("a mock engine run stays COMPLETED (so mock CI keeps working) but is NOT_EVALUATED, never PASS", async () => {
    const { tx, service } = resultHarness(simulatingRow(withCtx), criteriaRow({ version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } } }));
    await service.result(device, "b4827187-d2dc-411f-b29f-24dc26795f48", { status: "completed", plan: goodPlan, simulation: { engine: "mock", ok: true, finalPose: mujocoReport().finalPose } });
    expect(updateCall(tx)[2]).toBe("COMPLETED");
    expect(storedResult(tx).evaluation).toMatchObject({ verdict: "NOT_EVALUATED", reason: "ENGINE_NOT_MUJOCO", engine: "mock" });
  });

  it("a FAILED run has no PASS/FAIL verdict and does not even look up the criteria", async () => {
    const { tx, service } = resultHarness(simulatingRow(withCtx));
    await service.result(device, "b4827187-d2dc-411f-b29f-24dc26795f48", { status: "failed", diagnostic: { kind: "simulation", code: "TRACKING_ERROR" } });
    expect(updateCall(tx)[2]).toBe("FAILED");
    expect(storedResult(tx).evaluation).toMatchObject({ verdict: "NOT_EVALUATED", reason: "JOB_FAILED" });
    expect(tx.$queryRawUnsafe.mock.calls.some((c) => String(c[0]).includes("simulationCriteria"))).toBe(false);
  });

  it("a report the server rejects (MuJoCo label without evidence) becomes FAILED, not PASS", async () => {
    const { tx, service } = resultHarness(simulatingRow(withCtx));
    await service.result(device, "b4827187-d2dc-411f-b29f-24dc26795f48", { status: "completed", plan: goodPlan, simulation: mujocoReport({ stateDigest: "nope" }) });
    expect(updateCall(tx)[2]).toBe("FAILED");
    expect(storedResult(tx).evaluation.verdict).toBe("NOT_EVALUATED");
  });

  it("free practice (no assignment context) is NOT_EVALUATED with NO_CRITERIA and runs no criteria lookup", async () => {
    const { tx, service } = resultHarness(simulatingRow(null));
    await service.result(device, "b4827187-d2dc-411f-b29f-24dc26795f48", { status: "completed", plan: goodPlan, simulation: mujocoReport() });
    expect(storedResult(tx).evaluation).toMatchObject({ verdict: "NOT_EVALUATED", reason: "NO_CRITERIA" });
    expect(tx.$queryRawUnsafe.mock.calls.some((c) => String(c[0]).includes("simulationCriteria"))).toBe(false);
  });

  it("an assignment without simulationCriteria is NOT_EVALUATED", async () => {
    const { tx, service } = resultHarness(simulatingRow(withCtx), criteriaRow(null));
    await service.result(device, "b4827187-d2dc-411f-b29f-24dc26795f48", { status: "completed", plan: goodPlan, simulation: mujocoReport() });
    expect(storedResult(tx).evaluation).toMatchObject({ verdict: "NOT_EVALUATED", reason: "NO_CRITERIA" });
  });

  it("keeps the assignment context and the device report digest next to the evaluation", async () => {
    const { tx, service } = resultHarness(simulatingRow(withCtx), criteriaRow({ version: 1, endsAtHome: false }));
    await service.result(device, "b4827187-d2dc-411f-b29f-24dc26795f48", { status: "completed", plan: goodPlan, simulation: mujocoReport() });
    expect(storedResult(tx)).toMatchObject({ assignmentContext: { classroomAssignmentId: assignmentId }, deviceName: "test-edge", evaluation: { verdict: "PASS" } });
    expect(storedResult(tx).reportSha256).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("PythonLabService.simulationStatus", () => {
  const prismaWith = (row: unknown) => ({ $queryRawUnsafe: jest.fn().mockResolvedValue(row === undefined ? [] : [row]) }) as any;

  it("reports the Simulation Edge online when an active edge device was seen inside the window (decided by the database clock)", async () => {
    const prisma = prismaWith({ last_seen_at: new Date("2026-12-07T10:00:00Z"), online: true });
    const status = await new PythonLabService(prisma, unlocked()).simulationStatus(user, organizationId);
    expect(status).toEqual({ edgeOnline: true, lastSeenAt: "2026-12-07T10:00:00.000Z", windowSeconds: 60 });
    const [sql, org, window] = prisma.$queryRawUnsafe.mock.calls[0];
    expect(sql).toContain("device_kind='edge_runtime'");
    expect(sql).toContain("status='active'");
    expect([org, window]).toEqual([organizationId, 60]);
  });

  it.each([[{ last_seen_at: new Date("2026-12-07T09:00:00Z"), online: false }], [{ last_seen_at: null, online: null }], [undefined]])("is offline when nothing was seen recently: %j", async (row) => {
    const status = await new PythonLabService(prismaWith(row), unlocked()).simulationStatus(user, organizationId);
    expect(status.edgeOnline).toBe(false);
  });

  it("is denied without an active membership of that organization, and exposes no device identity", async () => {
    const prisma = prismaWith({ last_seen_at: new Date(), online: true });
    const stranger = { vistaUserId: studentId, memberships: [{ organizationId: "00000000-0000-4000-8000-000000000000", status: "active", permissions: ["learning.work.write"] }] } as any;
    await expect(new PythonLabService(prisma, unlocked()).simulationStatus(stranger, organizationId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
    const ok = await new PythonLabService(prisma, unlocked()).simulationStatus(user, organizationId);
    expect(Object.keys(ok).sort()).toEqual(["edgeOnline", "lastSeenAt", "windowSeconds"]);
  });
});

describe("PythonLabService expired queue", () => {
  it("times out the learner's expired queued runs before listing them, even when no Edge ever polls", async () => {
    const calls: string[] = [];
    const prisma = {
      $executeRaw: jest.fn(async (sql: TemplateStringsArray) => { calls.push(sql.join("?")); return 1; }),
      $queryRawUnsafe: jest.fn(async () => { calls.push("list"); return []; }),
    } as any;
    await new PythonLabService(prisma, unlocked()).listMine(user);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain("SET state='TIMED_OUT'");
    expect(calls[0]).toContain("state='CREATED' AND expires_at <= now()");
    expect(prisma.$executeRaw.mock.calls[0][1]).toBe(studentId);
  });
});

describe("PythonLabService notifications wiring", () => {
  const jobId = "b4827187-d2dc-411f-b29f-24dc26795f48";
  it("announces a device-reported result after the transaction, and a missing or failing notifier changes nothing", async () => {
    const { tx } = resultHarness(simulatingRow({}));
    const told: string[] = [];
    const prisma = { $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)) } as any;
    const withEvents = new PythonLabService(prisma, unlocked(), { simulationFinished: (id: string) => told.push(id) } as never);
    await withEvents.result(device, jobId, { status: "completed", plan: goodPlan, simulation: mujocoReport() });
    expect(told).toEqual([jobId]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);                                       // observation only: no extra transaction or query was added
    const bare = resultHarness(simulatingRow({}));
    await bare.service.result(device, jobId, { status: "completed", plan: goodPlan, simulation: mujocoReport() });   // no notifier at all
  });
});
