import { BadRequestException } from "@nestjs/common";
import { simulationCriteriaProblem } from "../python-lab/python-evaluation";
import { starterWorkspaceProblem } from "../python-lab/blockly-program";

/** What an Instructor authors for a Blockly or Python practical (starter and simulation criteria), stored in `learning_assignments.constraints` (no migration). */
export const MAX_STARTER_CODE_BYTES = 32 * 1024;      // the Python Lab's own source limit: a starter it could not run is not a starter
export const MAX_STARTER_WORKSPACE_BYTES = 256 * 1024; // the Blockly submission limit

export interface PracticalContentInput { starterCode?: string | null; starterWorkspace?: Record<string, unknown> | null; simulationCriteria?: Record<string, unknown> | null; learningObjectives?: string[] | null }
export type PracticalLanguage = "python" | "blockly";

const reject = (code: string, message: string): never => { throw new BadRequestException({ code, message }); };

/**
 * Validates the authored content for one language and returns the constraint keys to store. `null` removes a key. Absent keys are left alone.
 * A Python practical never carries a Blockly workspace and a Blockly practical never carries source text.
 */
export function practicalConstraintPatch(language: PracticalLanguage, input: PracticalContentInput): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (input.starterCode !== undefined) {
    if (language !== "python") reject("STARTER_NOT_ALLOWED", "Starter code belongs to Python assignments. A Blockly assignment takes a starter workspace.");
    if (input.starterCode === null || input.starterCode.trim() === "") patch.starterCode = null;
    else {
      if (input.starterCode.includes("\u0000")) reject("STARTER_CODE_INVALID", "The starter code contains an invalid character.");
      if (Buffer.byteLength(input.starterCode, "utf8") > MAX_STARTER_CODE_BYTES) reject("STARTER_CODE_TOO_LARGE", "The starter code is larger than the 32 KB the Python Lab can run.");
      patch.starterCode = input.starterCode;
    }
  }
  if (input.starterWorkspace !== undefined) {
    if (language !== "blockly") reject("STARTER_NOT_ALLOWED", "A starter workspace belongs to Blockly assignments. A Python assignment takes starter code.");
    if (input.starterWorkspace === null) patch.starterWorkspace = null;
    else {
      if (Buffer.byteLength(JSON.stringify(input.starterWorkspace), "utf8") > MAX_STARTER_WORKSPACE_BYTES) reject("STARTER_WORKSPACE_TOO_LARGE", "The starter workspace is too large.");
      const problem = starterWorkspaceProblem(input.starterWorkspace);
      if (problem) reject("STARTER_WORKSPACE_INVALID", problem);
      patch.starterWorkspace = input.starterWorkspace;
    }
  }
  if (input.simulationCriteria !== undefined) {
    if (input.simulationCriteria === null) patch.simulationCriteria = null;
    else {
      const problem = simulationCriteriaProblem(input.simulationCriteria);
      if (problem) reject("SIMULATION_CRITERIA_INVALID", `Simulation criteria are not valid: ${problem}.`);
      patch.simulationCriteria = input.simulationCriteria;
    }
  }
  return patch;
}

/** Applies a patch to constraints: `null` deletes the key. */
export function applyPatch(constraints: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const out = { ...constraints };
  for (const [key, value] of Object.entries(patch)) { if (value === null) delete out[key]; else out[key] = value; }
  return out;
}
