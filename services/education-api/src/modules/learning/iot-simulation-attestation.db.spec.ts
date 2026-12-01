import { randomUUID } from "node:crypto";
import { ChangeMessageVisibilityCommand, DeleteMessageCommand, ReceiveMessageCommand } from "@aws-sdk/client-sqs";
import { createDb, describeDb } from "./db-test-support";
import { FeedbackRepository, IotFeedbackRejectedError, IotFeedbackRetryableError } from "./iot-feedback.repository";
import { IotFeedbackWorker } from "../../scripts/iot-feedback-worker";
import { classifyExecution } from "./execution-provenance";
import { loadEdgeAttestationKeys, signAttestation } from "./edge-attestation";

/** Edge-signed MuJoCo attestation arriving through the real feedback repository and worker against the real schema. */
describeDb("IoT simulation attestation (feedback worker + PostgreSQL)", () => {
  const db = createDb();
  const KEY = Buffer.from("0123456789abcdef0123456789abcdef");
  const PIN = "ab".repeat(32);
  const NOW = Date.now();
  const saved = { modes: process.env.VISTA_SIMULATION_RUNTIME_MODES, pin: process.env.VISTA_SIMULATION_MODEL_SHA256 };
  let base: { userId: string; orgId: string; membershipId: string; modeId: string; safetyId: string };
  beforeAll(async () => {
    process.env.VISTA_SIMULATION_RUNTIME_MODES = "mujoco_simulation"; process.env.VISTA_SIMULATION_MODEL_SHA256 = PIN;
    await db.$connect();
    const sfx = randomUUID().slice(0, 8);
    const org = await db.organizations.create({ data: { name: `attest-${sfx}`, type: "institution", segment: "education" } });
    const role = await db.roles.upsert({ where: { code: "student" }, update: {}, create: { code: "student", name: "Student", scope: "organization" } });
    const user = await db.users.create({ data: { full_name: "Attest Student", signup_method: "admin_created", status: "active" } });
    const membership = await db.memberships.create({ data: { user_id: user.id, organization_id: org.id, role_id: role.id, status: "active" } });
    const mode = await db.control_modes.upsert({ where: { code: "blockly" }, update: {}, create: { code: "blockly" } });
    const safety = await db.safety_profiles.create({ data: { name: `attest-${sfx}`, max_speed_pct: 1, allowed_modes: ["blockly"] } });
    base = { userId: user.id, orgId: org.id, membershipId: membership.id, modeId: mode.id, safetyId: safety.id };
  });
  afterAll(async () => {
    if (saved.modes === undefined) delete process.env.VISTA_SIMULATION_RUNTIME_MODES; else process.env.VISTA_SIMULATION_RUNTIME_MODES = saved.modes;
    if (saved.pin === undefined) delete process.env.VISTA_SIMULATION_MODEL_SHA256; else process.env.VISTA_SIMULATION_MODEL_SHA256 = saved.pin;
    await db.$disconnect();
  });

  async function newRun(state = "executing", adapterMode = "mujoco_simulation") {
    const robot = await db.robots.create({ data: { serial_no: `attest-${randomUUID()}`, name: "attest robot", owner_organization_id: base.orgId } });
    const session = await db.control_sessions.create({ data: { organization_id: base.orgId, membership_id: base.membershipId, robot_id: robot.id, mode_id: base.modeId, safety_profile_id: base.safetyId, safety_profile_snapshot: {} } });
    const experimentId = randomUUID(), commandId = randomUUID(), runId = `wf03-${experimentId}`;
    await db.learning_experiments.create({ data: { id: experimentId, learner_user_id: base.userId, method: "blockly", execution_mode: "real_robot", status: "running", control_session_id: session.id,
      input_snapshot: { runtimeRunId: runId, runtimeAdapterMode: adapterMode } } });
    await db.$executeRaw`INSERT INTO public.iot_command_lifecycles(command_id, experiment_id, control_session_id, robot_id, state, issued_at, expires_at, last_sequence)
      VALUES(${commandId}::uuid, ${experimentId}::uuid, ${session.id}::uuid, ${robot.id}::uuid, ${state}, now(), now() + interval '1 hour', 3)`;
    return { commandId, runId, robotId: robot.id, experimentId };
  }
  const attestation = (r: { runId: string; robotId: string }, over: Record<string, unknown> = {}) => ({ adapterVerified: true, engine: "MuJoCo", engineVersion: "3.17.0", runId: r.runId, robotId: r.robotId,
    modelSha256: PIN, mjStepCount: 1200, timestep: 0.005, simTime: 6, stateDigest: "a".repeat(64), stepCount: 3, ...over });
  const signedEvent = (r: { commandId: string; runId: string; robotId: string }, att: unknown, over: Record<string, unknown> = {}, key = KEY) => {
    const text = JSON.stringify(att);
    return { schemaVersion: 1, kind: "status", status: "simulation_attestation", robotId: r.robotId, commandId: r.commandId, runId: r.runId, result: "completed", kid: "kid-1", attestation: text,
      signature: signAttestation(key, { commandId: r.commandId, runId: r.runId, robotId: r.robotId, result: "completed", attestation: text }), eventId: `${r.commandId}:attestation`, sequence: 5, occurredAtMs: NOW, ...over };
  };
  const repo = (robotId: string) => new FeedbackRepository(db as never, () => NOW + 1000, undefined, () => loadEdgeAttestationKeys({ VISTA_EDGE_ATTESTATION_KEYS: JSON.stringify({ "kid-1": { robotId, key: KEY.toString("base64") } }) }));
  const stored = async (experimentId: string) => (await db.learning_experiments.findUniqueOrThrow({ where: { id: experimentId } })).output_snapshot as { simulation?: { verified?: boolean; reason?: string | null } };
  const lifecycle = async (commandId: string) => (await db.$queryRaw<Array<{ state: string; last_sequence: bigint }>>`SELECT state,last_sequence FROM public.iot_command_lifecycles WHERE command_id=${commandId}::uuid`)[0];
  const ledger = async (commandId: string) => Number((await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) n FROM public.iot_inbound_events WHERE command_id=${commandId}::uuid`)[0].n);
  const provenance = (mode: string, verified: unknown) => classifyExecution({ executionMode: "real_robot", runtimeMode: mode, simulationVerified: verified === true });

  it("a valid Edge-signed attestation is verified on the server and makes the run SIMULATION (lifecycle untouched, no signature stored)", async () => {
    const r = await newRun();
    await expect(repo(r.robotId).process(signedEvent(r, attestation(r)))).resolves.toBe("processed");
    const sim = (await stored(r.experimentId)).simulation;
    expect(sim?.verified).toBe(true);
    expect(provenance("mujoco_simulation", sim?.verified)).toBe("SIMULATION");
    expect(await lifecycle(r.commandId)).toMatchObject({ state: "executing", last_sequence: 3n });
    const payload = (await db.$queryRaw<Array<{ payload: Record<string, unknown> }>>`SELECT payload FROM public.iot_inbound_events WHERE command_id=${r.commandId}::uuid`)[0].payload;
    expect(payload.signature).toBeUndefined(); expect(payload.attestation).toBeUndefined();
  });
  it("is safe against replay: the same event is a duplicate, a second attestation for the run is refused", async () => {
    const r = await newRun("completed"); const event = signedEvent(r, attestation(r));
    await expect(repo(r.robotId).process(event)).resolves.toBe("processed");
    await expect(repo(r.robotId).process(event)).resolves.toBe("duplicate");
    await expect(repo(r.robotId).process(signedEvent(r, attestation(r, { mjStepCount: 5000, simTime: 25 }), { eventId: `${r.commandId}:attestation:2` }))).rejects.toBeInstanceOf(IotFeedbackRejectedError);
    expect(await ledger(r.commandId)).toBe(1);
  });
  it.each([
    ["a signature made with the wrong key", (r: any) => signedEvent(r, attestation(r), {}, Buffer.from("fedcba9876543210fedcba9876543210"))],
    ["a tampered attestation (signature of the original)", (r: any) => ({ ...signedEvent(r, attestation(r)), attestation: JSON.stringify(attestation(r, { mjStepCount: 99999, simTime: 499.995 })) })],
    ["an unsigned attestation", (r: any) => ({ ...signedEvent(r, attestation(r)), signature: undefined })],
    ["a proof that is too old", (r: any) => signedEvent(r, attestation(r), { occurredAtMs: NOW - 2 * 3_600_000 })],
    ["a proof signed for another command id", (r: any) => ({ ...signedEvent({ ...r, commandId: randomUUID() }, attestation(r)), commandId: r.commandId })],
    ["a result other than completed", (r: any) => signedEvent(r, attestation(r), { result: "failed" })],
  ])("refuses %s and changes nothing", async (_name, build) => {
    const r = await newRun();
    await expect(repo(r.robotId).process((build as (r: unknown) => unknown)(r))).rejects.toBeInstanceOf(IotFeedbackRejectedError);
    expect((await stored(r.experimentId)).simulation).toBeUndefined();
    expect(await ledger(r.commandId)).toBe(0);
    expect(provenance("mujoco_simulation", undefined)).toBe("UNVERIFIED_RUNTIME");
  });
  it("refuses a proof from another runtime: its own valid key does not vouch for this robot", async () => {
    const r = await newRun(); const other = await newRun();
    const keysOfOther = new FeedbackRepository(db as never, () => NOW + 1000, undefined, () => loadEdgeAttestationKeys({ VISTA_EDGE_ATTESTATION_KEYS: JSON.stringify({ "kid-1": { robotId: other.robotId, key: KEY.toString("base64") } }) }));
    await expect(keysOfOther.process(signedEvent(r, attestation(r)))).rejects.toThrow(/key_robot_mismatch/);
    expect((await stored(r.experimentId)).simulation).toBeUndefined();
  });
  it("a correctly signed but inconsistent attestation is recorded as NOT verified and never becomes SIMULATION", async () => {
    for (const [name, over, reason] of [["model not pinned", { modelSha256: "cd".repeat(32) }, "model_not_pinned"], ["bound to another run", { runId: "wf03-someone-else" }, "binding_mismatch"], ["no steps", { mjStepCount: 0, simTime: 0 }, "counters_invalid"]] as const) {
      const r = await newRun();
      await expect(repo(r.robotId).process(signedEvent(r, attestation(r, over)))).resolves.toBe("processed");
      const sim = (await stored(r.experimentId)).simulation;
      expect([name, sim?.verified, sim?.reason]).toEqual([name, false, reason]);
      expect(provenance("mujoco_simulation", sim?.verified)).toBe("UNVERIFIED_RUNTIME");
    }
  });
  it("waits (retryable) for a run that is not executing yet, and for an unknown command; refuses a fake follower run", async () => {
    const early = await newRun("acknowledged");
    await expect(repo(early.robotId).process(signedEvent(early, attestation(early)))).rejects.toBeInstanceOf(IotFeedbackRetryableError);
    expect((await stored(early.experimentId)).simulation).toBeUndefined(); expect(await ledger(early.commandId)).toBe(0);
    const ghost = { commandId: randomUUID(), runId: "wf03-x", robotId: randomUUID() };
    await expect(repo(ghost.robotId).process(signedEvent(ghost, attestation(ghost)))).rejects.toBeInstanceOf(IotFeedbackRetryableError);
    const fake = await newRun("executing", "fake_follower");
    await expect(repo(fake.robotId).process(signedEvent(fake, attestation(fake)))).rejects.toThrow(/not a declared simulation run/);
    expect(provenance("fake_follower", true)).toBe("MOCK_RUNTIME");
  });
  it("flows through the SQS worker like every other feedback event", async () => {
    const r = await newRun(); const deleted: string[] = [];
    const sqs = { send: async (c: unknown) => {
      if (c instanceof ReceiveMessageCommand) return { Messages: [{ Body: JSON.stringify(signedEvent(r, attestation(r))), ReceiptHandle: "rh-1" }] };
      if (c instanceof DeleteMessageCommand) { deleted.push(c.input.ReceiptHandle!); return {}; }
      if (c instanceof ChangeMessageVisibilityCommand) return {};
      throw new Error("unexpected");
    } };
    await new IotFeedbackWorker("https://sqs.test/queue", repo(r.robotId), sqs as never, { info: () => undefined, warn: () => undefined }).once();
    expect(deleted).toEqual(["rh-1"]);
    expect((await stored(r.experimentId)).simulation?.verified).toBe(true);
  });
});
