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
    ["minCounts not an object", { version: 1, minCounts: ["move_joint"] }],
    ["minCounts empty", { version: 1, minCounts: {} }],
    ["minCounts unknown operation", { version: 1, minCounts: { teleport: 1 } }],
    ["minCounts zero", { version: 1, minCounts: { move_joint: 0 } }],
    ["minCounts not a whole number", { version: 1, minCounts: { move_joint: 1.5 } }],
    ["minCounts over the step limit", { version: 1, minCounts: { move_joint: 201 } }],
    ["minCounts as text", { version: 1, minCounts: { move_joint: "2" } }],
    ["sequence empty", { version: 1, sequence: [] }],
    ["sequence not a list", { version: 1, sequence: "home" }],
    ["sequence over 50 steps", { version: 1, sequence: Array(51).fill("wait") }],
    ["sequence unknown step", { version: 1, sequence: ["home", "fly"] }],
    ["sequence unknown joint", { version: 1, sequence: ["move_joint:gripper"] }],
    ["sequence bad gripper state", { version: 1, sequence: ["gripper:half"] }],
    ["sequence detail on an op that takes none", { version: 1, sequence: ["wait:1"] }],
    ["sequence step that is not text", { version: 1, sequence: [{ op: "home" }] }],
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
    expect(run({ plan: null, criteria: { version: 1, minCounts: { home: 1 } } })).toMatchObject({ verdict: "NOT_EVALUATED", reason: "EVIDENCE_MISSING" });
    expect(run({ plan: null, criteria: { version: 1, sequence: ["home"] } })).toMatchObject({ verdict: "NOT_EVALUATED", reason: "EVIDENCE_MISSING" });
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

  it("a criteria object with requiredOps only gives exactly the verdict and checks it gave before minCounts and sequence existed", () => {
    const e = run(crit({ requiredOps: ["home", "move_joint"] }));
    expect(e).toEqual({ verdict: "PASS", reason: null, engine: "mujoco", criteriaVersion: 1, checks: [
      { id: "requiredOps.home", status: "pass", expected: true, actual: true, message: "The program uses home." },
      { id: "requiredOps.move_joint", status: "pass", expected: true, actual: true, message: "The program uses move_joint." },
    ] });
    expect(run(crit({ requiredOps: ["wait"] })).checks).toEqual([{ id: "requiredOps.wait", status: "fail", expected: true, actual: false, message: "The program never uses wait." }]);
  });

  it("minCounts: one check per operation, with the number found", () => {
    const e = run(crit({ minCounts: { gripper: 2, move_joint: 1 } }));
    expect(e.verdict).toBe("PASS");
    expect(e.checks).toEqual([
      { id: "minCounts.gripper", status: "pass", expected: 2, actual: 2, message: "The program uses gripper at least 2 times (found 2)." },
      { id: "minCounts.move_joint", status: "pass", expected: 1, actual: 1, message: "The program uses move_joint at least 1 time (found 1)." },
    ]);
    const short = run(crit({ minCounts: { move_joint: 2 } }));
    expect(short.verdict).toBe("FAIL");
    expect(short.checks[0]).toMatchObject({ id: "minCounts.move_joint", status: "fail", expected: 2, actual: 1, message: "The program must use move_joint at least 2 times (found 1)." });
    expect(run(crit({ minCounts: { wait: 1 } })).checks[0]).toMatchObject({ status: "fail", actual: 0 });
  });

  describe("sequence", () => {
    // home, open, pan, lift, close, wait, home
    const steps = plan([{ op: "home" }, { op: "gripper", percent: 100, duration_s: 1 }, joint("shoulder_pan", 30), joint("shoulder_lift", 20), { op: "gripper", percent: 0, duration_s: 1 }, { op: "wait", seconds: 1 }, { op: "home" }]);
    const seq = (sequence: string[], p: unknown = steps) => run({ ...crit({ sequence }), plan: p });

    it("passes when the steps appear in order, with other commands in between", () => {
      const e = seq(["home", "gripper:open", "move_joint:shoulder_lift", "wait", "home"]);
      expect(e.verdict).toBe("PASS");
      expect(e.checks).toEqual([{ id: "sequence", status: "pass", expected: ["home", "gripper:open", "move_joint:shoulder_lift", "wait", "home"], actual: 5, message: "The program performs all 5 required steps in order." }]);
    });

    it("fails when a step is missing, naming the first step not found", () => {
      const e = seq(["home", "gripper:open", "move_joint", "gripper:close", "wait", "gripper:open", "home"]);
      expect(e.verdict).toBe("FAIL");
      expect(e.checks[0]).toMatchObject({ status: "fail", actual: 5, message: "Step 6 of 7 (gripper:open) was not found after step 5." });
      expect(seq(["wait", "home"], plan([joint("shoulder_pan", 10)])).checks[0].message).toBe("Step 1 of 2 (wait) was not found.");
    });

    it("fails when the steps are in the wrong order", () => {
      const e = seq(["gripper:close", "gripper:open"]);
      expect(e.verdict).toBe("FAIL");
      expect(e.checks[0].message).toBe("Step 2 of 2 (gripper:open) was not found after step 1.");
    });

    it("gripper:open / gripper:close use the gripperFinal rule: 50% and above is open", () => {
      const at = (percent: number) => plan([{ op: "gripper", percent, duration_s: 1 }]);
      expect(seq(["gripper:open"], at(50)).verdict).toBe("PASS");
      expect(seq(["gripper:close"], at(50)).verdict).toBe("FAIL");
      expect(seq(["gripper:close"], at(49)).verdict).toBe("PASS");
      expect(seq(["gripper:open"], at(49)).verdict).toBe("FAIL");
      expect(seq(["gripper"], at(49)).verdict).toBe("PASS");
      // the same plan, judged by gripperFinal, gives the same state
      expect(run({ ...crit({ gripperFinal: "open" }), plan: at(50) }).verdict).toBe("PASS");
      expect(run({ ...crit({ gripperFinal: "closed" }), plan: at(49) }).verdict).toBe("PASS");
    });

    it("move_joint:<joint> matches only that joint", () => {
      expect(seq(["move_joint:shoulder_pan", "move_joint:shoulder_lift"]).verdict).toBe("PASS");
      expect(seq(["move_joint:elbow_flex"]).verdict).toBe("FAIL");
      expect(seq(["move_joint:shoulder_lift", "move_joint:shoulder_pan"]).verdict).toBe("FAIL");
      expect(seq(["move_joint", "move_joint"]).verdict).toBe("PASS");
      expect(seq(["move_joint", "move_joint", "move_joint"]).verdict).toBe("FAIL");
    });
  });

  describe("proposed criteria for the pick-and-release practical", () => {
    // The model answer of "Python 2 — Pick and Place Sequence" (so101-practical-demo.data.ts), as the plan the Edge records for it.
    const move = (j: string, degrees: number, s = 2) => ({ op: "move_joint", joint: j, degrees, duration_s: s });
    const open = { op: "gripper", percent: 100, duration_s: 1 }; const close = { op: "gripper", percent: 0, duration_s: 1 };
    const answer = plan([
      { op: "home" }, open,
      move("shoulder_pan", 30), move("shoulder_lift", 40), move("elbow_flex", -30),
      close, { op: "wait", seconds: 1 },
      move("shoulder_lift", 10),
      move("shoulder_pan", -30, 3), move("shoulder_lift", 40),
      open, { op: "wait", seconds: 1 },
      close, { op: "home" },
    ]);
    const proposed = {
      version: 1, requiredOps: ["home", "move_joint", "gripper", "wait"], gripperFinal: "closed", endsAtHome: true, maxDurationS: 60,
      minCounts: { move_joint: 6, gripper: 4, wait: 2, home: 2 },
      sequence: ["home", "gripper:open", "move_joint:shoulder_pan", "gripper:close", "wait", "move_joint:shoulder_lift", "move_joint:shoulder_pan", "gripper:open", "wait", "gripper:close", "home"],
    };
    const atHome = mujoco({ duration_s: 25, finalPose: { shoulder_pan: 0, shoulder_lift: 0, elbow_flex: 0, wrist_flex: 0, wrist_roll: 0 } });

    it("the model answer passes", () => {
      const e = evaluatePythonRun({ state: "COMPLETED", plan: answer, simulation: atHome, criteria: proposed });
      expect(e.verdict).toBe("PASS");
      expect(e.checks.every((c) => c.status === "pass")).toBe(true);
    });

    it("a program with a single move_joint, which passed requiredOps alone, now fails", () => {
      const lazy = plan([{ op: "home" }, open, move("shoulder_pan", 30), close, { op: "wait", seconds: 1 }, { op: "home" }]);
      const old = evaluatePythonRun({ state: "COMPLETED", plan: lazy, simulation: atHome, criteria: { version: 1, requiredOps: ["home", "move_joint", "gripper", "wait"], gripperFinal: "closed", endsAtHome: true, maxDurationS: 60 } });
      expect(old.verdict).toBe("PASS"); // the gap this change closes
      const e = evaluatePythonRun({ state: "COMPLETED", plan: lazy, simulation: atHome, criteria: proposed });
      expect(e.verdict).toBe("FAIL");
      expect(e.checks.filter((c) => c.status === "fail").map((c) => c.id)).toEqual(["minCounts.move_joint", "minCounts.gripper", "minCounts.wait", "sequence"]);
    });
  });

  it("is a pure function: inputs are not mutated and the result is JSON-safe", () => {
    const input = { state: "COMPLETED", plan: basePlan, simulation: mujoco(), criteria: { version: 1, endsAtHome: false } };
    const before = JSON.stringify(input);
    const e = evaluatePythonRun(input);
    expect(JSON.stringify(input)).toBe(before);
    expect(JSON.parse(JSON.stringify(e))).toEqual(e);
  });
});

describe("reachedPose: an angle the program has to reach at some step", () => {
  // The assignment: "turn shoulder_pan to 20 degrees, then return Home".
  const home = { shoulder_pan: 0, shoulder_lift: 0, elbow_flex: 0, wrist_flex: 0, wrist_roll: 0 };
  const criteria = { version: 1, reachedPose: { shoulder_pan: { target: 20, tolerance: 3 } }, endsAtHome: true };
  const grade = (steps: Array<Record<string, unknown>>) => evaluatePythonRun({ state: "COMPLETED", plan: plan(steps), simulation: mujoco({ finalPose: home }), criteria });

  it("requirements on commands alone accept any angle (why an angle has to be a criterion of its own)", () => {
    const vague = { version: 1, requiredOps: ["move_joint"], endsAtHome: true };
    expect(evaluatePythonRun({ state: "COMPLETED", plan: plan([joint("shoulder_pan", 30), { op: "home" }]), simulation: mujoco({ finalPose: home }), criteria: vague }).verdict).toBe("PASS");
  });

  it("20 degrees passes, with a valid Home afterwards, and reports expected and actual", () => {
    const e = grade([{ op: "home" }, joint("shoulder_pan", 20), { op: "home" }]);
    expect(e.verdict).toBe("PASS");
    expect(e.checks.find((c) => c.id === "reachedPose.shoulder_pan")).toMatchObject({ status: "pass", expected: { target: 20, tolerance: 3 }, actual: 20 });
  });

  it.each([23, 17])("%s degrees is inside the tolerance", (degrees) => expect(grade([joint("shoulder_pan", degrees), { op: "home" }]).verdict).toBe("PASS"));

  it("30 degrees fails a 20 degree assignment", () => {
    const e = grade([joint("shoulder_pan", 30), { op: "home" }]);
    expect(e.verdict).toBe("FAIL");
    expect(e.checks.find((c) => c.id === "reachedPose.shoulder_pan")).toMatchObject({ status: "fail", actual: 30 });
  });

  it("the wrong joint fails", () => expect(grade([joint("shoulder_lift", 20), { op: "home" }]).verdict).toBe("FAIL"));

  it("a program with no move fails", () => {
    const e = grade([{ op: "home" }]);
    expect(e.verdict).toBe("FAIL");
    expect(e.checks.find((c) => c.id === "reachedPose.shoulder_pan")).toMatchObject({ status: "fail", actual: null });
  });

  it("the right angle in the wrong order fails when an order is required", () => {
    const e = evaluatePythonRun({ state: "COMPLETED", plan: plan([{ op: "gripper", percent: 100, duration_s: 1 }, joint("shoulder_pan", 20)]), simulation: mujoco(), criteria: { ...criteria, endsAtHome: undefined, sequence: ["move_joint:shoulder_pan", "gripper:open"] } });
    expect(e.checks.filter((c) => c.status === "fail").map((c) => c.id)).toEqual(["sequence"]);
    expect(e.verdict).toBe("FAIL");
  });

  it("a mock engine is never PASS, and a malformed target is refused", () => {
    expect(evaluatePythonRun({ state: "COMPLETED", plan: plan([joint("shoulder_pan", 20)]), simulation: mujoco({ engine: "mock" }), criteria }).verdict).toBe("NOT_EVALUATED");
    expect(evaluatePythonRun({ state: "COMPLETED", plan: basePlan, simulation: mujoco(), criteria: { version: 1, reachedPose: { shoulder_pan: { target: 200, tolerance: 3 } } } })).toMatchObject({ verdict: "NOT_EVALUATED", reason: "CRITERIA_INVALID" });
  });
});
