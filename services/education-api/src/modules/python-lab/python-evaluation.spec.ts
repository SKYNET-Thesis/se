import { evaluatePythonRun } from "./python-evaluation";

/** Synthetic reports shaped like the Edge MuJoCo engine output (edge/ubuntu-agent/vista_edge/mujoco_engine.py). They are unit-test inputs, not recorded runs. */
const plan = (steps: Array<Record<string, unknown>>) => ({ schema: "vista.so101-plan", schemaVersion: "1.0", steps });
const mujoco = (over: Record<string, unknown> = {}) => ({
  engine: "mujoco", ok: true, duration_s: 9.5, finalPose: { shoulder_pan: 30.2, shoulder_lift: 0.1, elbow_flex: 0, wrist_flex: 0, wrist_roll: 0 }, ...over,
});
const joint = (j: string, degrees: number) => ({ op: "move_joint", joint: j, degrees, duration_s: 2 });
const basePlan = plan([{ op: "home" }, joint("shoulder_pan", 30), { op: "gripper", percent: 100, duration_s: 1 }, { op: "gripper", percent: 0, duration_s: 1 }]);
const run = (over: Record<string, unknown>) => evaluatePythonRun({ state: "COMPLETED", plan: basePlan, simulation: mujoco(), criteria: { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } } }, ...over } as any);

describe("evaluatePythonRun: honest verdict", () => {
  it("PASS only for a COMPLETED MuJoCo run that meets every criterion", () => {
    const e = run({});
    expect(e).toMatchObject({ verdict: "PASS", reason: null, engine: "mujoco", criteriaVersion: 1 });
    expect(e.checks).toEqual([expect.objectContaining({ id: "finalPose.shoulder_pan", status: "pass", expected: { target: 30, tolerance: 5 }, actual: 30.2 })]);
  });

  it("FAIL, with the failing check named, when the measured pose is outside the tolerance", () => {
    const e = run({ simulation: mujoco({ finalPose: { shoulder_pan: 12, shoulder_lift: 0, elbow_flex: 0, wrist_flex: 0, wrist_roll: 0 } }) });
    expect(e.verdict).toBe("FAIL");
    expect(e.reason).toBe("CRITERIA_NOT_MET");
    expect(e.checks.find((c) => c.id === "finalPose.shoulder_pan")).toMatchObject({ status: "fail", actual: 12 });
  });

  it.each([["mock"], [undefined], ["something-else"]])("never PASS for engine %s", (engine) => {
    const e = run({ simulation: { ...mujoco(), engine } });
    expect(e.verdict).toBe("NOT_EVALUATED");
    expect(e.reason).toBe("ENGINE_NOT_MUJOCO");
  });

  it.each([["FAILED", "JOB_FAILED"], ["TIMED_OUT", "JOB_TIMED_OUT"], ["CANCELLED", "JOB_CANCELLED"], ["SIMULATING", "JOB_NOT_COMPLETED"]])("state %s is never PASS or FAIL", (state, reason) => {
    const e = run({ state });
    expect(e).toMatchObject({ verdict: "NOT_EVALUATED", reason });
  });

  it("a mock run is not evaluated even when its numbers would satisfy the criteria", () => {
    expect(run({ simulation: mujoco({ engine: "mock" }) }).verdict).not.toBe("PASS");
  });

  it("NOT_EVALUATED when the assignment has no criteria", () => {
    for (const criteria of [undefined, null, { version: 1 }]) expect(run({ criteria })).toMatchObject({ verdict: "NOT_EVALUATED", reason: "NO_CRITERIA" });
  });

  it.each([
    ["wrong version", { version: 2, endsAtHome: true }],
    ["unknown key (a typo must not silently weaken the check)", { version: 1, finalpose: {} }],
    ["unknown joint", { version: 1, finalPose: { gripper: { target: 1, tolerance: 1 } } }],
    ["target outside the joint limit", { version: 1, finalPose: { shoulder_pan: { target: 200, tolerance: 5 } } }],
    ["non-positive tolerance", { version: 1, finalPose: { shoulder_pan: { target: 10, tolerance: 0 } } }],
    ["bad gripperFinal", { version: 1, gripperFinal: "half" }],
    ["bad requiredOps", { version: 1, requiredOps: ["fly"] }],
    ["duplicate requiredOps", { version: 1, requiredOps: ["wait", "wait"] }],
    ["maxDurationS over the plan limit", { version: 1, maxDurationS: 500 }],
    ["not an object", "finalPose"],
  ])("CRITERIA_INVALID: %s", (_name, criteria) => {
    const e = run({ criteria });
    expect(e).toMatchObject({ verdict: "NOT_EVALUATED", reason: "CRITERIA_INVALID" });
    expect(typeof e.detail).toBe("string");
  });

  it("NOT_EVALUATED (EVIDENCE_MISSING) when the report lacks the measurement a criterion needs", () => {
    const e = run({ simulation: mujoco({ finalPose: undefined }) });
    expect(e).toMatchObject({ verdict: "NOT_EVALUATED", reason: "EVIDENCE_MISSING" });
    expect(e.checks[0].status).toBe("unknown");
    expect(run({ simulation: mujoco({ finalPose: { shoulder_pan: "30" } }) }).reason).toBe("EVIDENCE_MISSING");
    // finalPose is measured by MuJoCo, so a missing plan does not matter for it; requiredOps/gripperFinal read the plan and need it
    expect(run({ plan: null }).verdict).toBe("PASS");
    expect(run({ plan: null, criteria: { version: 1, requiredOps: ["home"] } })).toMatchObject({ verdict: "NOT_EVALUATED", reason: "EVIDENCE_MISSING" });
    expect(run({ plan: null, criteria: { version: 1, gripperFinal: "closed" } })).toMatchObject({ verdict: "NOT_EVALUATED", reason: "EVIDENCE_MISSING" });
  });

  it("a definite failure wins over a missing measurement", () => {
    const e = run({ criteria: { version: 1, finalPose: { shoulder_pan: { target: 30, tolerance: 5 } }, requiredOps: ["wait"], maxDurationS: 5 }, simulation: mujoco({ duration_s: undefined }) });
    expect(e.verdict).toBe("FAIL"); // no `wait` step in the plan, even though the duration is unknown
  });
});

describe("evaluatePythonRun: criteria", () => {
  const crit = (c: Record<string, unknown>) => ({ criteria: { version: 1, ...c } });

  it("requiredOps are read from the validated plan, one check per op", () => {
    const e = run(crit({ requiredOps: ["gripper", "home"] }));
    expect(e.verdict).toBe("PASS");
    expect(e.checks.map((c) => c.id)).toEqual(["requiredOps.gripper", "requiredOps.home"]);
    expect(run(crit({ requiredOps: ["wait"] })).verdict).toBe("FAIL");
  });

  it("gripperFinal uses the last commanded gripper value (open >= 50%), or closed when never commanded", () => {
    expect(run(crit({ gripperFinal: "closed" })).verdict).toBe("PASS"); // last step is percent 0
    expect(run(crit({ gripperFinal: "open" })).verdict).toBe("FAIL");
    const openAtEnd = plan([{ op: "gripper", percent: 100, duration_s: 1 }]);
    expect(run({ ...crit({ gripperFinal: "open" }), plan: openAtEnd }).verdict).toBe("PASS");
    expect(run({ ...crit({ gripperFinal: "closed" }), plan: plan([{ op: "home" }]) }).verdict).toBe("PASS");
    expect(run({ ...crit({ gripperFinal: "open" }), plan: plan([{ op: "home" }]) }).verdict).toBe("FAIL");
  });

  it("endsAtHome compares the MEASURED pose with zero (3 degrees)", () => {
    const home = mujoco({ finalPose: { shoulder_pan: 1, shoulder_lift: -2, elbow_flex: 0, wrist_flex: 0.5, wrist_roll: 0 } });
    expect(run({ ...crit({ endsAtHome: true }), simulation: home }).verdict).toBe("PASS");
    expect(run({ ...crit({ endsAtHome: false }), simulation: home }).verdict).toBe("FAIL");
    expect(run(crit({ endsAtHome: true })).verdict).toBe("FAIL"); // shoulder_pan is at 30.2
    expect(run(crit({ endsAtHome: false })).verdict).toBe("PASS");
  });

  it("maxDurationS compares the simulated duration", () => {
    expect(run(crit({ maxDurationS: 10 })).verdict).toBe("PASS");
    expect(run(crit({ maxDurationS: 9 })).verdict).toBe("FAIL");
  });

  it("every criterion must hold: one failure makes the run FAIL", () => {
    const e = run(crit({ finalPose: { shoulder_pan: { target: 30, tolerance: 5 } }, gripperFinal: "open" }));
    expect(e.verdict).toBe("FAIL");
    expect(e.checks.map((c) => c.status)).toEqual(["pass", "fail"]);
  });

  it("is a pure function: inputs are not mutated and the result is JSON-safe", () => {
    const input = { state: "COMPLETED", plan: basePlan, simulation: mujoco(), criteria: { version: 1, endsAtHome: false } };
    const before = JSON.stringify(input);
    const e = evaluatePythonRun(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(JSON.parse(JSON.stringify(e))).toEqual(e);
  });
});
