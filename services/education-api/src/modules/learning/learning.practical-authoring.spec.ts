import { BadRequestException, ConflictException } from "@nestjs/common";
import { LearningService } from "./learning.service";

// PR-W2: an Instructor authors Blockly and Python practicals on the Web. The service stores language, starter content, criteria and objectives in
// `constraints`, validates them before anything is written, and never changes what an existing assignment already is.
const user = { authUserId: "a", vistaUserId: "teacher", email: "t@x", status: "active", systemRoleCodes: [], systemPermissions: [], memberships: [] } as never;
const start = (...body: Array<Record<string, unknown>>) => ({ blocks: { languageVersion: 0, blocks: [{ type: "so101_start", x: 0, y: 0, ...(body.length ? { next: { block: body[0] } } : {}) }] } });
const criteria = { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } }, endsAtHome: false };
const constraintsOf = (values: unknown[]) => JSON.parse(values.find((v) => typeof v === "string" && v.startsWith("{")) as string);

describe("createAssignment: Blockly and Python practicals", () => {
  const build = () => {
    const txQuery = jest.fn().mockResolvedValueOnce([{ id: "assignment-1" }]).mockResolvedValueOnce([{ id: "delivery-1" }]);
    const svc = new LearningService(
      { $queryRaw: jest.fn().mockResolvedValueOnce([{ id: "lesson-1", organization_id: "org-1" }]), $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );
    return { svc, txQuery };
  };
  const stored = (txQuery: jest.Mock) => { const [, ...values] = txQuery.mock.calls[0] as [TemplateStringsArray, ...unknown[]]; return constraintsOf(values); };

  it("a Blockly assignment is saved with language=blockly and its starter workspace and criteria", async () => {
    const { svc, txQuery } = build();
    const starterWorkspace = start({ type: "so101_home" });
    await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "Wave with blocks", language: "blockly", starterWorkspace, simulationCriteria: criteria });
    expect(stored(txQuery)).toEqual({ language: "blockly", starterWorkspace, simulationCriteria: criteria });
  });
  it("a Python assignment is saved with language=python, its starter code and criteria (read back identically)", async () => {
    const { svc, txQuery } = build();
    await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "Joint control", language: "python", starterCode: "robot.home()\n", simulationCriteria: criteria });
    expect(stored(txQuery)).toEqual({ language: "python", starterCode: "robot.home()\n", simulationCriteria: criteria });
  });
  it.each([
    ["criteria with an impossible joint target", { language: "python", simulationCriteria: { version: 1, finalPose: { shoulder_pan: { target: 400, tolerance: 5 } } } }, "SIMULATION_CRITERIA_INVALID"],
    ["a starter workspace that is not this Lab's blocks", { language: "blockly", starterWorkspace: { foo: 1 } }, "STARTER_WORKSPACE_INVALID"],
    ["starter code on a Blockly assignment", { language: "blockly", starterCode: "robot.home()" }, "STARTER_NOT_ALLOWED"],
    ["a workspace on a Python assignment", { language: "python", starterWorkspace: start() }, "STARTER_NOT_ALLOWED"],
    ["a Blockly Lab assignment that is also a quiz", { language: "blockly", quizPassPercent: 80 }, "PYTHON_ASSIGNMENT_CONFLICT"],
    ["practical content on an ordinary assignment", { starterCode: "robot.home()" }, "PRACTICAL_CONTENT_NOT_ALLOWED"],
  ])("refuses %s and writes nothing", async (_name, body, code) => {
    const { svc, txQuery } = build();
    const error = await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", ...body } as never).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as { response: { code: string } }).response.code).toBe(code);
    expect(txQuery).not.toHaveBeenCalled();
  });
  it("existing assignments are unaffected: no language, no content = the same constraints as before", async () => {
    const { svc, txQuery } = build();
    await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "Plain" });
    expect(stored(txQuery)).toEqual({});
    const b = build();
    await b.svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "Py", language: "python" });
    expect(stored(b.txQuery)).toEqual({ language: "python" });
  });
});

describe("updateAssignment: authored practical content", () => {
  const build = (constraints: Record<string, unknown>, status = "draft") => {
    const update = jest.fn(async (args: unknown) => args);
    const queryRaw = jest.fn(async (strings: TemplateStringsArray) => (/status FROM public.learning_classroom_assignments/.test(strings.join("?")) ? [{ status }] : [{ classroom_id: "class-1" }]));
    const svc = new LearningService(
      { $queryRaw: queryRaw, learning_assignments: { update, findUnique: jest.fn().mockResolvedValue({ constraints }) } } as never,
      { assertTeacherClassroomAccess: jest.fn().mockResolvedValue(undefined) } as never,
    );
    return { svc, update };
  };
  it("a draft Python assignment takes new starter code and criteria and keeps its hints", async () => {
    const { svc, update } = build({ language: "python", hints: ["h"] });
    await svc.updateAssignment(user, "class-1", "a-1", { starterCode: "robot.home()", simulationCriteria: criteria } as never);
    expect((update.mock.calls[0] as unknown as [{ data: { constraints: unknown } }])[0].data.constraints).toEqual({ language: "python", hints: ["h"], starterCode: "robot.home()", simulationCriteria: criteria });
  });
  it("null clears the criteria", async () => {
    const { svc, update } = build({ language: "blockly", simulationCriteria: criteria });
    await svc.updateAssignment(user, "class-1", "a-1", { simulationCriteria: null } as never);
    expect((update.mock.calls[0] as unknown as [{ data: { constraints: unknown } }])[0].data.constraints).toEqual({ language: "blockly" });
  });
  it("invalid content is refused and nothing is saved", async () => {
    const { svc, update } = build({ language: "python" });
    await expect(svc.updateAssignment(user, "class-1", "a-1", { simulationCriteria: { version: 1, gripperFinal: "ajar" } } as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.updateAssignment(user, "class-1", "a-1", { starterWorkspace: start() } as never)).rejects.toMatchObject({ response: { code: "STARTER_NOT_ALLOWED" } });
    expect(update).not.toHaveBeenCalled();
  });
  it("a published assignment keeps what students were given", async () => {
    const { svc, update } = build({ language: "python" }, "published");
    await expect(svc.updateAssignment(user, "class-1", "a-1", { starterCode: "robot.home()" } as never)).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
  });
  it("an old assignment (no language) accepts no practical content, and its title edit still works", async () => {
    const { svc, update } = build({ kind: "symbolic_program" });
    await expect(svc.updateAssignment(user, "class-1", "a-1", { starterCode: "x" } as never)).rejects.toMatchObject({ response: { code: "PRACTICAL_CONTENT_NOT_ALLOWED" } });
    await svc.updateAssignment(user, "class-1", "a-1", { title: "Renamed" });
    expect((update.mock.calls[0] as unknown as [{ data: unknown }])[0].data).toEqual({ title: "Renamed" });
  });
});
