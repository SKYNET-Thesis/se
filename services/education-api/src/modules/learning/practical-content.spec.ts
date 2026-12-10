import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { applyPatch, MAX_STARTER_CODE_BYTES, practicalConstraintPatch } from "./practical-content";
import { CreateAssignmentDto } from "./dto/create-assignment.dto";
import { UpdateAssignmentDto } from "./dto/update-assignment.dto";

const start = (...body: Array<Record<string, unknown>>) => ({ blocks: { languageVersion: 0, blocks: [{ type: "so101_start", x: 0, y: 0, ...(body.length ? { next: { block: body.reduceRight<Record<string, unknown> | null>((next, b) => (next ? { ...b, next: { block: next } } : b), null) } } : {}) }] } });
const home = { type: "so101_home" };
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as { response?: { code?: string } }).response?.code; } return undefined; };
const criteria = { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } }, endsAtHome: false };

describe("practicalConstraintPatch: what an Instructor may author", () => {
  it("accepts starter code and criteria for a Python practical", () => {
    expect(practicalConstraintPatch("python", { starterCode: "robot.home()\n", simulationCriteria: criteria }))
      .toEqual({ starterCode: "robot.home()\n", simulationCriteria: criteria });
  });
  it("accepts a valid starter workspace (and a blank one: just the start block) for a Blockly practical", () => {
    expect(practicalConstraintPatch("blockly", { starterWorkspace: start(home) }).starterWorkspace).toEqual(start(home));
    expect(practicalConstraintPatch("blockly", { starterWorkspace: start() }).starterWorkspace).toEqual(start());
  });
  it("keeps the languages apart: no source in a Blockly practical, no workspace in a Python one", () => {
    expect(code(() => practicalConstraintPatch("blockly", { starterCode: "robot.home()" }))).toBe("STARTER_NOT_ALLOWED");
    expect(code(() => practicalConstraintPatch("python", { starterWorkspace: start(home) }))).toBe("STARTER_NOT_ALLOWED");
  });
  it("rejects a starter workspace that is not this Lab's own blocks", () => {
    for (const bad of [{}, { blocks: { blocks: [] } }, { blocks: { languageVersion: 0, blocks: [{ type: "so101_home" }] } }, { blocks: { languageVersion: 0, blocks: [{ type: "so101_start", next: { block: { type: "text_print" } } }] } }, { blocks: { languageVersion: 0, blocks: [{ type: "so101_start", next: { block: { type: "so101_move_joint", fields: { JOINT: "shoulder_pan", ANGLE: 500, SECONDS: 2 } } } }] } }])
      expect(code(() => practicalConstraintPatch("blockly", { starterWorkspace: bad as Record<string, unknown> }))).toBe("STARTER_WORKSPACE_INVALID");
  });
  it("rejects starter code the Lab could not run", () => {
    expect(code(() => practicalConstraintPatch("python", { starterCode: "a".repeat(MAX_STARTER_CODE_BYTES + 1) }))).toBe("STARTER_CODE_TOO_LARGE");
    expect(code(() => practicalConstraintPatch("python", { starterCode: "robot.home()\u0000" }))).toBe("STARTER_CODE_INVALID");
    expect(practicalConstraintPatch("python", { starterCode: "   " })).toEqual({ starterCode: null });
  });
  it("rejects criteria the evaluator would refuse, for both languages, with the reason", () => {
    for (const language of ["python", "blockly"] as const) {
      expect(code(() => practicalConstraintPatch(language, { simulationCriteria: { version: 1, finalPose: { shoulder_pan: { target: 400, tolerance: 5 } } } }))).toBe("SIMULATION_CRITERIA_INVALID");
      expect(code(() => practicalConstraintPatch(language, { simulationCriteria: { version: 1, nonsense: true } }))).toBe("SIMULATION_CRITERIA_INVALID");
      expect(code(() => practicalConstraintPatch(language, { simulationCriteria: { finalPose: {} } }))).toBe("SIMULATION_CRITERIA_INVALID");
      expect(code(() => practicalConstraintPatch(language, { simulationCriteria: { version: 1, maxDurationS: 500 } }))).toBe("SIMULATION_CRITERIA_INVALID");
    }
    try { practicalConstraintPatch("python", { simulationCriteria: { version: 1, gripperFinal: "ajar" } }); } catch (e) { expect(JSON.stringify((e as { response: unknown }).response)).toContain("gripperFinal"); }
  });
  it("leaves absent fields alone, and null clears them", () => {
    expect(practicalConstraintPatch("python", {})).toEqual({});
    const before = { language: "python", starterCode: "x", hints: ["h"], simulationCriteria: criteria };
    expect(applyPatch(before, practicalConstraintPatch("python", { starterCode: null, simulationCriteria: null }))).toEqual({ language: "python", hints: ["h"] });
  });
});

describe("assignment DTOs", () => {
  const lessonId = "11111111-1111-4111-8111-111111111111";
  const errors = async (cls: new () => object, body: object) => (await validate(plainToInstance(cls, body) as object, { whitelist: true })).map((e) => e.property);
  it("create takes language blockly or python, and nothing else", async () => {
    expect(await errors(CreateAssignmentDto, { lessonId, title: "T", language: "blockly" })).toEqual([]);
    expect(await errors(CreateAssignmentDto, { lessonId, title: "T", language: "python", starterCode: "x", simulationCriteria: criteria })).toEqual([]);
    expect(await errors(CreateAssignmentDto, { lessonId, title: "T", language: "javascript" })).toEqual(["language"]);
    expect(await errors(CreateAssignmentDto, { lessonId, title: "T", simulationCriteria: "nope" })).toEqual(["simulationCriteria"]);
  });
  it("update accepts null to clear content and refuses wrong types", async () => {
    expect(await errors(UpdateAssignmentDto, { starterCode: null, simulationCriteria: null, starterWorkspace: null })).toEqual([]);
    expect(await errors(UpdateAssignmentDto, { starterWorkspace: "x" })).toEqual(["starterWorkspace"]);
  });
});
