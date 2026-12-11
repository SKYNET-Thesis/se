import { ConflictException, ForbiddenException } from "@nestjs/common";
import { approvalProblems, RobotExecutionService, type ApprovalEvidence } from "./robot-execution.service";

const ok: ApprovalEvidence = { planKind: "so101_plan", studentActive: true, jobFound: true, jobState: "COMPLETED", engine: "mujoco", verdict: "PASS" };
const codes = (e: Partial<ApprovalEvidence>) => approvalProblems({ ...ok, ...e }).map((p) => p.code);

describe("approvalProblems: what must be true before an Instructor sends a program to a robot", () => {
  it("a completed MuJoCo run of a still-enrolled student is eligible, whatever the verdict (grading is not approval)", () => {
    expect(codes({})).toEqual([]);
    for (const verdict of ["PASS", "FAIL", "NOT_EVALUATED", null]) expect(codes({ verdict })).toEqual([]);
  });
  it("refuses everything else, each for its own reason", () => {
    expect(codes({ planKind: "blockly_schematic" })).toEqual(["NOT_A_PYTHON_PLAN"]);
    expect(codes({ planKind: null })).toEqual(["NOT_A_PYTHON_PLAN"]);
    expect(codes({ studentActive: false })).toEqual(["STUDENT_NOT_IN_CLASS"]);
    expect(codes({ jobFound: false, jobState: null, engine: null })).toEqual(["SIMULATION_MISSING"]);
    expect(codes({ jobState: "FAILED" })).toEqual(["SIMULATION_NOT_COMPLETED"]);
    expect(codes({ engine: "mock" })).toEqual(["SIMULATION_NOT_MUJOCO"]);
    expect(codes({ engine: null })).toEqual(["SIMULATION_NOT_MUJOCO"]);
  });
  it("reports every reason at once so the Instructor sees all of them", () => {
    expect(codes({ studentActive: false, engine: "mock" })).toEqual(["STUDENT_NOT_IN_CLASS", "SIMULATION_NOT_MUJOCO"]);
  });
});

/** The service with a fake database: the SQL text is not under test, the decisions are. */
function service(evidence: { student_active: boolean; job_id: string | null; job_state: string | null; engine: string | null; verdict: string | null }, program: unknown = { kind: "so101_plan", steps: [{ op: "home" }] }, openSession = true) {
  const calls: string[] = [];
  const prisma = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      calls.push(sql.slice(0, 40).trim());
      if (/to_regclass/.test(sql)) return [{ ok: true }];
      if (/FROM public.learning_submissions s\s+JOIN public.learning_assignment_attempts/.test(sql)) return [{ classroom_id: "c1", organization_id: "o1", student_user_id: "stu", robot_program: program }];
      if (/student_active/.test(sql)) return [evidence];
      if (/classroom_lab_sessions/.test(sql)) return openSession ? [{ id: "ls1" }] : [];
      if (/INSERT INTO public.python_robot_executions/.test(sql)) return [{ id: "e1", submission_id: "sub", classroom_id: "c1", robot_id: "r1", state: "APPROVED" }];
      return [];
    }),
    $executeRaw: jest.fn(async () => 0),
  };
  const scope = { assertTeacherClassroomPermission: jest.fn(async () => undefined) };
  return { svc: new RobotExecutionService(prisma as never, scope as never), prisma, scope, calls };
}
const user = { vistaUserId: "teacher" } as never;
const mujoco = { student_active: true, job_id: "j1", job_state: "COMPLETED", engine: "mujoco", verdict: "NOT_EVALUATED" };

describe("RobotExecutionService.approve / eligibility", () => {
  beforeEach(() => { process.env.ROBOT_EXECUTION_ENABLED = "true"; delete process.env.ROBOT_PHYSICAL_EXECUTION_ENABLED; });
  afterEach(() => { delete process.env.ROBOT_EXECUTION_ENABLED; });

  it("eligibility needs the Instructor's classroom permission and reports the simulation behind the submission", async () => {
    const { svc, scope } = service(mujoco);
    await expect(svc.eligibility(user, "sub")).resolves.toEqual({ eligible: true, problems: [], simulation: { engine: "mujoco", state: "COMPLETED", verdict: "NOT_EVALUATED" } });
    expect(scope.assertTeacherClassroomPermission).toHaveBeenCalledWith(user, "c1", ["education.lab_session.manage"]);
  });
  it("eligibility of a mock-engine run says why not, and changes nothing", async () => {
    const { svc, prisma } = service({ ...mujoco, engine: "mock" });
    const result = await svc.eligibility(user, "sub");
    expect(result.eligible).toBe(false);
    expect(result.problems.map((p) => p.code)).toEqual(["SIMULATION_NOT_MUJOCO"]);
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
  it("a Teacher who does not own the classroom cannot even see eligibility", async () => {
    const { svc, scope } = service(mujoco);
    scope.assertTeacherClassroomPermission.mockRejectedValueOnce(new ForbiddenException());
    await expect(svc.eligibility(user, "sub")).rejects.toBeInstanceOf(ForbiddenException);
  });
  it("approve sends a completed MuJoCo run (any verdict) to the robot", async () => {
    const { svc } = service(mujoco);
    await expect(svc.approve(user, "sub", { robotId: "r1" })).resolves.toMatchObject({ state: "APPROVED" });
  });
  it.each([
    ["a student who left the class", { ...mujoco, student_active: false }, "STUDENT_NOT_IN_CLASS"],
    ["a mock-engine simulation", { ...mujoco, engine: "mock" }, "SIMULATION_NOT_MUJOCO"],
    ["a failed simulation", { ...mujoco, job_state: "FAILED" }, "SIMULATION_NOT_COMPLETED"],
    ["a submission with no simulation job", { ...mujoco, job_id: null, job_state: null, engine: null }, "SIMULATION_MISSING"],
  ])("approve refuses %s and never inserts an execution", async (_name, evidence, code) => {
    const { svc, calls } = service(evidence);
    await expect(svc.approve(user, "sub", { robotId: "r1" })).rejects.toMatchObject({ response: { code } });
    await expect(svc.approve(user, "sub", { robotId: "r1" })).rejects.toBeInstanceOf(ConflictException);
    expect(calls.some((c) => /INSERT/.test(c))).toBe(false);
  });
  it("approve refuses a program that is not a Python plan", async () => {
    const { svc } = service(mujoco, { kind: "blockly_schematic", steps: [] });
    await expect(svc.approve(user, "sub", { robotId: "r1" })).rejects.toMatchObject({ response: { code: "NOT_A_PYTHON_PLAN" } });
  });
  it("approve still needs the open Lab Session (unchanged)", async () => {
    const { svc } = service(mujoco, undefined, false);
    await expect(svc.approve(user, "sub", { robotId: "r1" })).rejects.toMatchObject({ response: { code: "LAB_SESSION_REQUIRED" } });
  });
  it("a real-robot approval is still blocked unless the server enables it (unchanged)", async () => {
    const { svc } = service(mujoco);
    await expect(svc.approve(user, "sub", { robotId: "r1", physical: true })).rejects.toMatchObject({ response: { code: "PHYSICAL_EXECUTION_BLOCKED" } });
  });
});
