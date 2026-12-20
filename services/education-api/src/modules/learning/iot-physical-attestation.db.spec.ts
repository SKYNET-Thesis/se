import { randomUUID } from "node:crypto";
import { ChangeMessageVisibilityCommand, DeleteMessageCommand, ReceiveMessageCommand } from "@aws-sdk/client-sqs";
import { createDb, describeDb } from "./db-test-support";
import { FeedbackRepository, IotFeedbackRejectedError, IotFeedbackRetryableError } from "./iot-feedback.repository";
import { IotFeedbackWorker } from "../../scripts/iot-feedback-worker";
import { classifyExecution } from "./execution-provenance";
import { loadPhysicalAttestationKeys, signPhysical } from "./physical-attestation";
import { signAttestation as signSimulation } from "./edge-attestation";

/** Edge-signed PHYSICAL attestation through the real feedback repository and SQS worker code against the real schema. Fake-follower events are test fixtures only. */
describeDb("IoT physical attestation (feedback worker + PostgreSQL)", () => {
  const db = createDb();
  const KEY = Buffer.from("0123456789abcdef0123456789abcdef");
  const THING = "vista-test-thing", DEVICE = "d".repeat(64), CAL = "c".repeat(64);
  const NOW = Date.now();
  const saved = { phys: process.env.VISTA_PHYSICAL_RUNTIME_MODES };
  let base: { userId: string; orgId: string; membershipId: string; modeId: string; safetyId: string };
  beforeAll(async () => {
    process.env.VISTA_PHYSICAL_RUNTIME_MODES = "so101_follower";
    await db.$connect();
    const sfx = randomUUID().slice(0, 8);
    const org = await db.organizations.create({ data: { name: `phys-${sfx}`, type: "institution", segment: "education" } });
    const role = await db.roles.upsert({ where: { code: "student" }, update: {}, create: { code: "student", name: "Student", scope: "organization" } });
    const user = await db.users.create({ data: { full_name: "Physical Student", signup_method: "admin_created", status: "active" } });
    const membership = await db.memberships.create({ data: { user_id: user.id, organization_id: org.id, role_id: role.id, status: "active" } });
    const mode = await db.control_modes.upsert({ where: { code: "blockly" }, update: {}, create: { code: "blockly" } });
    const safety = await db.safety_profiles.create({ data: { name: `phys-${sfx}`, max_speed_pct: 1, allowed_modes: ["blockly"] } });
    base = { userId: user.id, orgId: org.id, membershipId: membership.id, modeId: mode.id, safetyId: safety.id };
  });
  afterAll(async () => { if (saved.phys === undefined) delete process.env.VISTA_PHYSICAL_RUNTIME_MODES; else process.env.VISTA_PHYSICAL_RUNTIME_MODES = saved.phys; await db.$disconnect(); });

  async function newRun(state = "completed", adapterMode = "so101_follower") {
    const robot = await db.robots.create({ data: { serial_no: `phys-${randomUUID()}`, name: "phys robot", owner_organization_id: base.orgId } });
    const session = await db.control_sessions.create({ data: { organization_id: base.orgId, membership_id: base.membershipId, robot_id: robot.id, mode_id: base.modeId, safety_profile_id: base.safetyId, safety_profile_snapshot: {} } });
    const experimentId = randomUUID(), commandId = randomUUID(), runId = `wf03-${experimentId}`;
    await db.learning_experiments.create({ data: { id: experimentId, learner_user_id: base.userId, method: "blockly", execution_mode: "real_robot", status: "succeeded", control_session_id: session.id, input_snapshot: { runtimeRunId: runId, runtimeAdapterMode: adapterMode } } });
    await db.$executeRaw`INSERT INTO public.iot_command_lifecycles(command_id, experiment_id, control_session_id, robot_id, state, issued_at, expires_at, last_sequence)
      VALUES(${commandId}::uuid, ${experimentId}::uuid, ${session.id}::uuid, ${robot.id}::uuid, ${state}, now(), now() + interval '1 hour', 3)`;
    return { commandId, runId, robotId: robot.id, experimentId };
  }
  const attestation = (over: Record<string, unknown> = {}) => JSON.stringify({ v: 1, kind: "physical", adapterMode: "so101_follower", deviceKind: "so101_follower", arm: "left", deviceIdSha256: DEVICE, calibrationDigest: CAL,
    calibrationFileSha256: "e".repeat(64), safeStop: "hold_position", armingSessionSha256: "f".repeat(64), steps: 5, actionsSent: 40, startedAtMs: NOW - 5000, endedAtMs: NOW - 1000, ...over });
  const signed = (r: { commandId: string; runId: string; robotId: string }, text: string, over: Record<string, unknown> = {}, key = KEY, runtime = THING) => {
    const p = { commandId: r.commandId, runId: r.runId, robotId: r.robotId, runtimeIdentity: runtime, result: "completed", attestation: text };
    return { schemaVersion: 1, kind: "status", status: "physical_attestation", ...p, kid: "kid-p1", signature: signPhysical(key, p), eventId: `${r.commandId}:physical_attestation`, sequence: 9, occurredAtMs: NOW, ...over };
  };
  const repo = (robotId: string) => new FeedbackRepository(db as never, () => NOW + 1000, undefined, undefined, () => loadPhysicalAttestationKeys({ VISTA_EDGE_PHYSICAL_ATTESTATION_KEYS: JSON.stringify({
    "kid-p1": { robotId, runtimeIdentity: THING, deviceIdSha256: DEVICE, calibrationDigests: [CAL], key: KEY.toString("base64") } }) }));
  const stored = async (id: string) => (await db.learning_experiments.findUniqueOrThrow({ where: { id } })).output_snapshot as { physical?: { verified?: boolean; reason?: string | null } };
  const lifecycle = async (c: string) => (await db.$queryRaw<Array<{ state: string; last_sequence: bigint }>>`SELECT state,last_sequence FROM public.iot_command_lifecycles WHERE command_id=${c}::uuid`)[0];
  const ledger = async (c: string) => Number((await db.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) n FROM public.iot_inbound_events WHERE command_id=${c}::uuid`)[0].n);
  const label = (mode: string, verified: unknown) => classifyExecution({ executionMode: "real_robot", runtimeMode: mode, physicalVerified: verified === true });

  it("a valid Edge-signed attestation is verified on the server and only then is the run PHYSICAL_ROBOT (lifecycle untouched, no signature stored)", async () => {
    const r = await newRun();
    expect(label("so101_follower", undefined)).toBe("UNVERIFIED_RUNTIME");                           // before the attestation: a declaration is not proof
    await expect(repo(r.robotId).process(signed(r, attestation()))).resolves.toBe("processed");
    const v = (await stored(r.experimentId)).physical;
    expect(v).toMatchObject({ verified: true, reason: null, adapterMode: "so101_follower", kid: "kid-p1" });
    expect(label("so101_follower", v?.verified)).toBe("PHYSICAL_ROBOT");
    expect(await lifecycle(r.commandId)).toMatchObject({ state: "completed", last_sequence: 3n });
    const payload = (await db.$queryRaw<Array<{ payload: Record<string, unknown> }>>`SELECT payload FROM public.iot_inbound_events WHERE command_id=${r.commandId}::uuid`)[0].payload;
    expect(payload.signature).toBeUndefined(); expect(payload.attestation).toBeUndefined();
  });
  it("is safe against replay: the same event is a duplicate, a second attestation for the run is refused", async () => {
    const r = await newRun(); const e = signed(r, attestation());
    await expect(repo(r.robotId).process(e)).resolves.toBe("processed"); await expect(repo(r.robotId).process(e)).resolves.toBe("duplicate");
    await expect(repo(r.robotId).process(signed(r, attestation({ actionsSent: 99 }), { eventId: `${r.commandId}:physical_attestation:2` }))).rejects.toBeInstanceOf(IotFeedbackRejectedError);
    expect(await ledger(r.commandId)).toBe(1);
  });
  it.each([
    ["a signature made with the wrong key", (r: any) => signed(r, attestation(), {}, Buffer.from("fedcba9876543210fedcba9876543210"))],
    ["a tampered attestation", (r: any) => ({ ...signed(r, attestation()), attestation: attestation({ actionsSent: 99999 }) })],
    ["an unsigned attestation", (r: any) => ({ ...signed(r, attestation()), signature: undefined })],
    ["a proof that is too old", (r: any) => signed(r, attestation(), { occurredAtMs: NOW - 2 * 3_600_000 })],
    ["a proof signed for another command id", (r: any) => ({ ...signed({ ...r, commandId: randomUUID() }, attestation()), commandId: r.commandId })],
    ["a proof from another runtime identity", (r: any) => signed(r, attestation(), {}, KEY, "other-thing")],
    ["a result other than completed", (r: any) => signed(r, attestation(), { result: "failed" })],
    ["a MuJoCo-domain signature", (r: any) => ({ ...signed(r, attestation()), signature: signSimulation(KEY, { commandId: r.commandId, runId: r.runId, robotId: r.robotId, result: "completed", attestation: attestation() }) })],
  ])("refuses %s and changes nothing", async (_name, build) => {
    const r = await newRun();
    await expect(repo(r.robotId).process((build as (r: unknown) => unknown)(r))).rejects.toBeInstanceOf(IotFeedbackRejectedError);
    expect((await stored(r.experimentId)).physical).toBeUndefined(); expect(await ledger(r.commandId)).toBe(0);
    expect(label("so101_follower", undefined)).toBe("UNVERIFIED_RUNTIME");
  });
  it("refuses a proof for another robot: the registered key belongs to a different robot id", async () => {
    const r = await newRun(); const other = await newRun();
    await expect(repo(other.robotId).process(signed(r, attestation()))).rejects.toThrow(/key_robot_mismatch/);
    expect((await stored(r.experimentId)).physical).toBeUndefined();
  });
  it.each([
    ["a fake follower", { deviceKind: "fake_follower", adapterMode: "fake_follower" }, "fake_or_mock_device"],
    ["a different device", { deviceIdSha256: "a".repeat(64) }, "device_mismatch"],
    ["a calibration that was not registered", { calibrationDigest: "b".repeat(64) }, "calibration_mismatch"],
    ["a simulation-shaped payload", { kind: "simulation" }, "not_a_physical_attestation"],
  ])("a correctly signed attestation with %s is recorded as NOT verified and the run is never PHYSICAL_ROBOT", async (_name, over, reason) => {
    const r = await newRun();
    await expect(repo(r.robotId).process(signed(r, attestation(over)))).resolves.toBe("processed");
    const v = (await stored(r.experimentId)).physical; expect([v?.verified, v?.reason]).toEqual([false, reason]);
    expect(label("so101_follower", v?.verified)).toBe("UNVERIFIED_RUNTIME");
  });
  it("a fake follower run is never physical, whatever the verdict says", async () => {
    const r = await newRun("completed", "fake_follower");
    await expect(repo(r.robotId).process(signed(r, attestation()))).rejects.toThrow(/not a declared physical run/);
    expect(classifyExecution({ executionMode: "real_robot", runtimeMode: "fake_follower", physicalVerified: true }, { VISTA_PHYSICAL_RUNTIME_MODES: "so101_follower,fake_follower" })).toBe("MOCK_RUNTIME");
  });
  it("waits (retryable) until the run is completed, and for an unknown command", async () => {
    const early = await newRun("executing");
    await expect(repo(early.robotId).process(signed(early, attestation()))).rejects.toBeInstanceOf(IotFeedbackRetryableError);
    expect((await stored(early.experimentId)).physical).toBeUndefined(); expect(await ledger(early.commandId)).toBe(0);
    const ghost = { commandId: randomUUID(), runId: "wf03-x", robotId: randomUUID() };
    await expect(repo(ghost.robotId).process(signed(ghost, attestation()))).rejects.toBeInstanceOf(IotFeedbackRetryableError);
  });
  it("flows through the SQS worker, delivered before the result and retried", async () => {
    const r = await newRun("executing"); const deleted: string[] = []; const warnings: string[] = []; let calls = 0;
    const sqs = { send: async (c: unknown) => {
      if (c instanceof ReceiveMessageCommand) { calls += 1; if (calls === 2) await db.$executeRaw`UPDATE public.iot_command_lifecycles SET state='completed' WHERE command_id=${r.commandId}::uuid`; return { Messages: deleted.includes("rh-1") ? [] : [{ Body: JSON.stringify(signed(r, attestation())), ReceiptHandle: "rh-1" }] }; }
      if (c instanceof DeleteMessageCommand) { deleted.push(c.input.ReceiptHandle!); return {}; }
      if (c instanceof ChangeMessageVisibilityCommand) return {};
      throw new Error("unexpected");
    } };
    const worker = new IotFeedbackWorker("https://sqs.test/q", repo(r.robotId), sqs as never, { info: () => undefined, warn: (m: string) => { warnings.push(m); } }, 1);
    await worker.once(); expect(deleted).toEqual([]);                                  // retryable: not deleted, stays in the queue
    await worker.once(); expect(deleted).toEqual(["rh-1"]);
    expect((await stored(r.experimentId)).physical?.verified).toBe(true);
  });
});
