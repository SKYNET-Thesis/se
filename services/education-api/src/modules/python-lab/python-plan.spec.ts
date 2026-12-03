import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PlanError, validatePlan } from "./python-plan";

/** The Edge (Python) and the API (TypeScript) validate with the same golden vectors: they must agree on every case. */
const vectors: Array<{ name: string; plan: unknown; error: string | null }> = JSON.parse(
  readFileSync(join(__dirname, "../../../../../edge/ubuntu-agent/tests/plan_vectors.json"), "utf8"));

describe("python-plan (server-side twin of the Edge validator)", () => {
  it.each(vectors.map((v) => [v.name, v] as const))("%s", (_name, v) => {
    if (v.error === null) expect(() => validatePlan(v.plan)).not.toThrow();
    else {
      let caught: unknown;
      try { validatePlan(v.plan); } catch (e) { caught = e; }
      expect(caught).toBeInstanceOf(PlanError);
      expect((caught as PlanError).code).toBe(v.error);
    }
  });
  it("rejects NaN/Infinity that cannot occur in JSON but can in a JS caller", () => {
    const step = (d: number) => ({ schema: "vista.so101-plan", schemaVersion: "1.0", steps: [{ op: "move_joint", joint: "elbow_flex", degrees: d, duration_s: 2 }] });
    for (const bad of [NaN, Infinity, -Infinity]) expect(() => validatePlan(step(bad))).toThrow(/finite/);
  });
});
