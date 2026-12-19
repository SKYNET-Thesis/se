import { ForbiddenException } from "@nestjs/common";
import { projectForStudent, RobotExecutionService, type ExecutionRow } from "./robot-execution.service";

const row = (over: Partial<ExecutionRow> = {}): ExecutionRow => ({
  id: "e1", organization_id: "org-A", classroom_id: "class-1", submission_id: "sub-1", student_user_id: "stu-1", robot_id: "robot-SECRET", lab_session_id: "ls", plan: { steps: [{ op: "home" }] }, plan_sha256: "sha-SECRET",
  state: "APPROVED", start_before: new Date("2026-12-09T10:10:00Z"), device_id: "device-SECRET", stop_requested_at: null, engine: null, physical: false, result_code: null, steps_done: null,
  created_at: new Date("2026-12-09T10:00:00Z"), finished_at: null, ...over,
});

describe("projectForStudent: what a Student may see of an execution", () => {
  it("never carries the robot, device, classroom, plan or its hash", () => {
    const text = JSON.stringify(projectForStudent(row({ result_code: "ANYTHING_FROM_THE_EDGE", state: "FAILED" })));
    for (const secret of ["robot-SECRET", "device-SECRET", "sha-SECRET", "class-1", "org-A", "lab_session", "robotId", "planSha256", "classroomId", "steps\":[{", "ANYTHING_FROM_THE_EDGE"]) expect(text).not.toContain(secret);
    expect(Object.keys(projectForStudent(row())).sort()).toEqual(["codingStudioRequestId", "createdAt", "engine", "finishedAt", "id", "note", "physical", "sourceType", "startBefore", "state", "stepsDone", "submissionId"]);
  });
  it("keeps each backend state as it is (nothing is promoted or invented) and says whether it was a real robot", () => {
    for (const state of ["APPROVED", "CLAIMED", "RUNNING", "COMPLETED", "FAILED", "STOPPED", "TIMED_OUT", "CANCELLED"]) expect(projectForStudent(row({ state })).state).toBe(state);
    expect(projectForStudent(row({ physical: true })).physical).toBe(true);
    expect(projectForStudent(row({ physical: false })).physical).toBe(false);
  });
  it("turns known result codes into plain sentences and unknown device codes into a generic one", () => {
    expect(projectForStudent(row({ state: "TIMED_OUT", result_code: "NOT_STARTED_IN_TIME" })).note).toMatch(/before the approval expired/);
    expect(projectForStudent(row({ state: "FAILED", result_code: "DEVICE_LOST" })).note).toMatch(/stopped reporting/);
    expect(projectForStudent(row({ state: "FAILED", result_code: "motor_overload_on_joint_3" })).note).toBe("The demonstration did not complete.");
    expect(projectForStudent(row({ state: "COMPLETED", result_code: "OK" })).note).toBeNull();
    expect(projectForStudent(row({ state: "RUNNING", result_code: null })).note).toBeNull();
  });
});

function service(opts: { owner: string; rows?: ExecutionRow[]; teacher?: boolean }) {
  const prisma = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (/to_regclass/.test(sql)) return [{ ok: true }];
      if (/FROM public.learning_submissions s\s+JOIN public.learning_assignment_attempts/.test(sql)) return [{ classroom_id: "class-1", organization_id: "org-A", student_user_id: opts.owner, robot_program: { kind: "so101_plan" } }];
      if (/FROM public.python_robot_executions/.test(sql)) return opts.rows ?? [row()];
      return [];
    }),
    $executeRaw: jest.fn(async () => 0),
  };
  const scope = { assertTeacherClassroomPermission: jest.fn(async () => { if (!opts.teacher) throw new ForbiddenException({ code: "FORBIDDEN" }); }) };
  return { svc: new RobotExecutionService(prisma as never, scope as never), scope };
}

describe("RobotExecutionService: Student read access", () => {
  beforeEach(() => { process.env.ROBOT_EXECUTION_ENABLED = "true"; });
  afterEach(() => { delete process.env.ROBOT_EXECUTION_ENABLED; });

  it("the owner of the submission reads the sanitized view and needs no instructor permission", async () => {
    const { svc, scope } = service({ owner: "stu-1" });
    const result = await svc.forSubmission({ vistaUserId: "stu-1" } as never, "sub-1");
    expect(result).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("robot-SECRET");
    expect(scope.assertTeacherClassroomPermission).not.toHaveBeenCalled();
  });
  it("another student (same class, another class or another school) is refused: not the owner and not an instructor", async () => {
    const { svc, scope } = service({ owner: "stu-1" });
    await expect(svc.forSubmission({ vistaUserId: "stu-2" } as never, "sub-1")).rejects.toBeInstanceOf(ForbiddenException);
    expect(scope.assertTeacherClassroomPermission).toHaveBeenCalledWith({ vistaUserId: "stu-2" }, "class-1", ["education.lab_session.manage"]);
  });
  it("an instructor of the classroom still reads the full record (their panel needs the robot)", async () => {
    const { svc } = service({ owner: "stu-1", teacher: true });
    const result = await svc.forSubmission({ vistaUserId: "teacher" } as never, "sub-1") as Array<Record<string, unknown>>;
    expect(result[0]).toMatchObject({ robotId: "robot-SECRET", planSha256: "sha-SECRET" });
  });
  it("me/robot-executions is sanitized too", async () => {
    const { svc } = service({ owner: "stu-1" });
    const result = await svc.mine({ vistaUserId: "stu-1" } as never);
    expect(JSON.stringify(result)).not.toMatch(/robot-SECRET|sha-SECRET|device-SECRET/);
  });
  it("a Student cannot approve or stop: both need the instructor permission", async () => {
    const { svc } = service({ owner: "stu-1", rows: [row({ state: "RUNNING" })] });
    await expect(svc.approve({ vistaUserId: "stu-1" } as never, "sub-1", { robotId: "r" })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.stop({ vistaUserId: "stu-1" } as never, "e1")).rejects.toBeInstanceOf(ForbiddenException);
  });
});
