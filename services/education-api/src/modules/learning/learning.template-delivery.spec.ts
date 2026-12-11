import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { LearningService } from "./learning.service";

// PR-W4B: an Instructor can create a Blockly OR Python practical from a course practical template. The template is read once, its content is copied into the
// new (draft) assignment, what the instructor sends wins, and nothing is ever synchronised back.
const user = { authUserId: "a", vistaUserId: "teacher", email: "t@x", status: "active", systemRoleCodes: [], systemPermissions: [], memberships: [] } as never;
const TEMPLATE_ID = "11111111-1111-4111-8111-111111111111";
const start = (...body: Array<Record<string, unknown>>) => ({ blocks: { languageVersion: 0, blocks: [{ type: "so101_start", x: 0, y: 0, ...(body.length ? { next: { block: body[0] } } : {}) }] } });
const criteria = { version: 1, requiredOps: ["home"], endsAtHome: true, maxDurationS: 30 };
const workspace = start({ type: "so101_home", next: { block: { type: "so101_move_joint", fields: { JOINT: "shoulder_pan", ANGLE: 30, SECONDS: 2 } } } });
const constraintsOf = (values: unknown[]) => JSON.parse(values.find((v) => typeof v === "string" && v.startsWith("{")) as string);

const build = (templateRows: unknown[], lessonRows: unknown[] = [{ id: "lesson-1", organization_id: "org-1" }], access: jest.Mock = jest.fn().mockResolvedValue(undefined)) => {
  const txQuery = jest.fn().mockResolvedValueOnce(templateRows).mockResolvedValueOnce([{ id: "assignment-1" }]).mockResolvedValueOnce([{ id: "delivery-1", assignment_id: "assignment-1", status: "draft" }]);
  const outer = jest.fn().mockResolvedValueOnce(lessonRows);
  const svc = new LearningService({ $queryRaw: outer, $transaction: jest.fn(async (work) => work({ $queryRaw: txQuery })) } as never, { assertTeacherClassroomAccess: access } as never);
  return { svc, txQuery, outer };
};
const insertValues = (txQuery: jest.Mock) => (txQuery.mock.calls[1] as [TemplateStringsArray, ...unknown[]]).slice(1);
const lookup = (txQuery: jest.Mock) => txQuery.mock.calls[0] as [TemplateStringsArray, ...unknown[]];

const blocklyTemplate = { id: TEMPLATE_ID, constraints: { language: "blockly", starterWorkspace: workspace, simulationCriteria: criteria }, learning_objectives: ["Order blocks", 7, "End at Home"] };
const pythonTemplate = { id: TEMPLATE_ID, constraints: { language: "python", starterCode: "robot.home()\n", simulationCriteria: criteria, hints: ["a", "b", "c"], hintsEnabled: true }, learning_objectives: ["Use move_joint"] };

describe("createAssignment from a course practical template", () => {
  it("a Blockly template makes a Blockly assignment with its starter workspace, criteria, objectives and rubric, without the caller naming the language", async () => {
    const { svc, txQuery } = build([blocklyTemplate]);
    await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "My wave", templateAssignmentId: TEMPLATE_ID });
    const values = insertValues(txQuery);
    expect(constraintsOf(values)).toEqual({ language: "blockly", starterWorkspace: workspace, simulationCriteria: criteria, templateId: TEMPLATE_ID });
    expect(values).toContain(JSON.stringify(["Order blocks", "End at Home"])); // only text objectives are copied
    expect(values).toContain(TEMPLATE_ID); // the rubric is copied from the template
  });

  it("a Python template makes a Python assignment with starter code, criteria and hints", async () => {
    const { svc, txQuery } = build([pythonTemplate]);
    await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID, language: "python" });
    expect(constraintsOf(insertValues(txQuery))).toEqual({ language: "python", starterCode: "robot.home()\n", simulationCriteria: criteria, templateId: TEMPLATE_ID, hints: ["a", "b", "c"], hintsEnabled: true });
  });

  it("copies only what the template has: an old Python template without starter content behaves exactly as before", async () => {
    const { svc, txQuery } = build([{ id: TEMPLATE_ID, constraints: { language: "python", hints: ["idea"], hintsEnabled: true }, learning_objectives: [] }]);
    await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID });
    expect(constraintsOf(insertValues(txQuery))).toEqual({ language: "python", templateId: TEMPLATE_ID, hints: ["idea"], hintsEnabled: true });
  });

  it("what the instructor sends is never overwritten by the template", async () => {
    const { svc, txQuery } = build([blocklyTemplate]);
    const mine = start({ type: "so101_home" });
    const myCriteria = { version: 1, endsAtHome: false };
    await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID, language: "blockly", starterWorkspace: mine });
    const stored = constraintsOf(insertValues(txQuery));
    expect(stored.starterWorkspace).toEqual(mine);
    expect(stored.simulationCriteria).toEqual(criteria); // not sent, so inherited
    const second = build([pythonTemplate]);
    await second.svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID, simulationCriteria: myCriteria, starterCode: "robot.home()\nrobot.wait(1)\n" });
    const stored2 = constraintsOf(insertValues(second.txQuery));
    expect(stored2.simulationCriteria).toEqual(myCriteria); expect(stored2.starterCode).toBe("robot.home()\nrobot.wait(1)\n");
  });

  it("never uses a template of the other language", async () => {
    const { svc, txQuery } = build([blocklyTemplate]);
    await expect(svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID, language: "python" })).rejects.toMatchObject({ response: { code: "TEMPLATE_LANGUAGE_MISMATCH" } });
    expect(txQuery).toHaveBeenCalledTimes(1); // only the lookup; nothing written
  });

  it("fails closed when the template's content is not valid, and writes nothing", async () => {
    const broken = { ...blocklyTemplate, constraints: { language: "blockly", starterWorkspace: { foo: 1 } } };
    const { svc, txQuery } = build([broken]);
    const error = await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID }).then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({ code: "TEMPLATE_CONTENT_INVALID" });
    expect(txQuery).toHaveBeenCalledTimes(1);
    const badCriteria = build([{ ...pythonTemplate, constraints: { language: "python", simulationCriteria: { version: 1, finalPose: { shoulder_pan: { target: 400, tolerance: 5 } } } } }]);
    await expect(badCriteria.svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID })).rejects.toMatchObject({ response: { code: "TEMPLATE_CONTENT_INVALID" } });
  });

  it("only looks for a curriculum practical of this module: not a classroom copy, a quiz, a challenge assignment or another language", async () => {
    const { svc, txQuery } = build([blocklyTemplate]);
    await svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID });
    const [sql, ...values] = lookup(txQuery);
    const text = sql.join("?");
    expect(text).toContain("NOT classroom_authored"); expect(text).toContain("challenge_id IS NULL");
    expect(text).toContain("IN ('python','blockly')"); expect(text).toContain("knowledge_check");
    expect(values).toEqual([TEMPLATE_ID, "lesson-1"]);
  });

  it("refuses a template that is not in the module (another course or school), and one that is a quiz, without writing", async () => {
    const { svc, txQuery } = build([]); // the SQL filter returns nothing for them
    await expect(svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID })).rejects.toBeInstanceOf(NotFoundException);
    expect(txQuery).toHaveBeenCalledTimes(1);
  });

  it("refuses a lesson that is not in the classroom's course before touching any template", async () => {
    const { svc, txQuery } = build([blocklyTemplate], []);
    await expect(svc.createAssignment(user, "class-1", { lessonId: "lesson-of-another-school", title: "x", templateAssignmentId: TEMPLATE_ID })).rejects.toBeInstanceOf(NotFoundException);
    expect(txQuery).not.toHaveBeenCalled();
  });

  it("refuses an instructor who does not teach the classroom before any query", async () => {
    const access = jest.fn().mockRejectedValue(new ForbiddenException("no"));
    const { svc, txQuery, outer } = build([blocklyTemplate], undefined, access);
    await expect(svc.createAssignment(user, "forged-class", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID })).rejects.toBeInstanceOf(ForbiddenException);
    expect(outer).not.toHaveBeenCalled(); expect(txQuery).not.toHaveBeenCalled();
  });

  it("a template cannot turn a quiz or challenge assignment into a practical", async () => {
    const { svc } = build([blocklyTemplate]);
    await expect(svc.createAssignment(user, "class-1", { lessonId: "lesson-1", title: "x", templateAssignmentId: TEMPLATE_ID, quizPassPercent: 80 })).rejects.toMatchObject({ response: { code: "PYTHON_ASSIGNMENT_CONFLICT" } });
  });
});

describe("deliveryOptions: practical templates", () => {
  const svcWith = (access: jest.Mock = jest.fn().mockResolvedValue(undefined)) => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    return { svc: new LearningService({ $queryRaw: queryRaw } as never, { assertTeacherClassroomAccess: access } as never), queryRaw };
  };
  it("lists every Python and Blockly practical template of each module, with starter content, and keeps the legacy single Python template", async () => {
    const { svc, queryRaw } = svcWith();
    await svc.deliveryOptions(user, "class-1");
    const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join("?");
    expect(sql).toContain("AS practical_templates");
    expect(sql).toContain("pt.constraints->>'language' IN ('python','blockly')");
    expect(sql).toContain("NOT pt.classroom_authored"); expect(sql).toContain("pt.challenge_id IS NULL"); expect(sql).toContain("knowledge_check");
    for (const key of ["'starterCode'", "'starterWorkspace'", "'simulationCriteria'", "'hints'", "'rubric'", "'objectives'", "'language'"]) expect(sql).toContain(key);
    expect(sql).toContain("AS practical_template,"); // unchanged: older clients keep working
    expect(sql).toContain("pt.lesson_id=l.id"); // templates are those of the classroom's own course
    expect(sql).toContain("ORDER BY pt.created_at,pt.id");
  });
  it("is still instructor-only", async () => {
    const { svc, queryRaw } = svcWith(jest.fn().mockRejectedValue(new ForbiddenException("no")));
    await expect(svc.deliveryOptions(user, "forged-class")).rejects.toBeInstanceOf(ForbiddenException);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
