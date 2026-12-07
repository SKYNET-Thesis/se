import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generatePythonFromBlockly } from "./blockly-program";

/** Both generators (web blocklyToPython.ts and this one) must agree on the shared golden vectors. */
const golden = JSON.parse(readFileSync(join(__dirname, "../../../../../web/robot-edu/src/lib/__fixtures__/blockly-python-golden.json"), "utf8")) as {
  vectors: Array<{ name: string; state: unknown; python?: string; durationS?: number; problems?: string[] }>;
};

describe("generatePythonFromBlockly (server side of the Blockly submission check)", () => {
  it("has the shared vectors", () => { expect(golden.vectors.length).toBeGreaterThanOrEqual(12); });

  it.each(golden.vectors.map((v) => [v.name, v] as const))("golden: %s", (_name, v) => {
    const r = generatePythonFromBlockly(v.state);
    if (v.python !== undefined) { expect(r).toMatchObject({ ok: true, python: v.python, durationS: v.durationS }); }
    else { expect(r.ok).toBe(false); expect(!r.ok && r.problems).toEqual(expect.arrayContaining(v.problems!)); }
  });

  it.each([null, undefined, 5, "x", [], {}, { blocks: {} }, { blocks: { blocks: "no" } }])("rejects a workspace of the wrong shape: %j", (value) => {
    expect(generatePythonFromBlockly(value).ok).toBe(false);
  });
});
