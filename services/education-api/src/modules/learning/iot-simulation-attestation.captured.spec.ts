import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeMessageVisibilityCommand, DeleteMessageCommand, ReceiveMessageCommand } from "@aws-sdk/client-sqs";
import { createDb, describeDb } from "./db-test-support";
import { FeedbackRepository } from "./iot-feedback.repository";
import { IotFeedbackWorker } from "../../scripts/iot-feedback-worker";
import { classifyExecution } from "./execution-provenance";

/**
 * Events captured from a REAL run: R1 in `mujoco_simulation` mode with the real MuJoCo adapter, connected over mutual TLS to a local MQTT broker, publishing its ack/status/telemetry and the
 * signed attestation (`scripts` harness in docs/operations/iot-simulation-attestation.md). They are fed through the real SQS-worker code and repository against the real schema, in a
 * deliberately reordered sequence (attestation first). Skipped unless VISTA_IOT_E2E_DIR points at the captures.
 * (Named *.captured.spec.ts, not *.db.spec.ts: the CI database gate refuses skipped DB specs, and this one needs the local harness captures.)
 */
const dir = process.env.VISTA_IOT_E2E_DIR;
type Capture = { commandId: string; experimentId: string; robotId: string; runId: string; events: Array<Record<string, unknown>> };
const load = (name: string): Capture => JSON.parse(readFileSync(join(dir!, `${name}.json`), "utf8"));
const maybe = dir ? describeDb : describe.skip;

maybe("MQTT → SQS worker → server-side attestation (events captured from real MuJoCo)", () => {
  const db = createDb();
  let base: { userId: string; orgId: string; membershipId: string; modeId: string; safetyId: string };
  const saved = { modes: process.env.VISTA_SIMULATION_RUNTIME_MODES, pin: process.env.VISTA_SIMULATION_MODEL_SHA256 };
  beforeAll(async () => {
    process.env.VISTA_SIMULATION_RUNTIME_MODES = "mujoco_simulation";
    process.env.VISTA_SIMULATION_MODEL_SHA256 = readFileSync(join(dir!, "model.sha"), "utf8").trim();
    await db.$connect();
    const sfx = randomUUID().slice(0, 8);
    const org = await db.organizations.create({ data: { name: `e2e-${sfx}`, type: "institution", segment: "education" } });
    const role = await db.roles.upsert({ where: { code: "student" }, update: {}, create: { code: "student", name: "Student", scope: "organization" } });
    const user = await db.users.create({ data: { full_name: "E2E Student", signup_method: "admin_created", status: "active" } });
    const membership = await db.memberships.create({ data: { user_id: user.id, organization_id: org.id, role_id: role.id, status: "active" } });
    const mode = await db.control_modes.upsert({ where: { code: "blockly" }, update: {}, create: { code: "blockly" } });
    const safety = await db.safety_profiles.create({ data: { name: `e2e-${sfx}`, max_speed_pct: 1, allowed_modes: ["blockly"] } });
    base = { userId: user.id, orgId: org.id, membershipId: membership.id, modeId: mode.id, safetyId: safety.id };
  });
  afterAll(async () => {
    if (saved.modes === undefined) delete process.env.VISTA_SIMULATION_RUNTIME_MODES; else process.env.VISTA_SIMULATION_RUNTIME_MODES = saved.modes;
    if (saved.pin === undefined) delete process.env.VISTA_SIMULATION_MODEL_SHA256; else process.env.VISTA_SIMULATION_MODEL_SHA256 = saved.pin;
    await db.$disconnect();
  });

  async function seed(c: Capture) {
    // the captures are reused between runs: clear what an earlier run left for the same ids
    await db.$executeRaw`DELETE FROM public.iot_inbound_events WHERE command_id=${c.commandId}::uuid`;
    await db.$executeRaw`DELETE FROM public.iot_command_lifecycles WHERE command_id=${c.commandId}::uuid`;
    await db.$executeRaw`DELETE FROM public.learning_experiment_events WHERE experiment_id=${c.experimentId}::uuid`;
    await db.$executeRaw`DELETE FROM public.learning_experiments WHERE id=${c.experimentId}::uuid`;
    const robot = await db.robots.findUnique({ where: { id: c.robotId } }) ?? await db.robots.create({ data: { id: c.robotId, serial_no: `e2e-${c.robotId}`, name: "e2e robot", owner_organization_id: base.orgId } });
    const session = await db.control_sessions.create({ data: { organization_id: base.orgId, membership_id: base.membershipId, robot_id: robot.id, mode_id: base.modeId, safety_profile_id: base.safetyId, safety_profile_snapshot: {} } });
    await db.learning_experiments.create({ data: { id: c.experimentId, learner_user_id: base.userId, method: "blockly", execution_mode: "real_robot", status: "pending", control_session_id: session.id,
      input_snapshot: { runtimeRunId: c.runId, runtimeAdapterMode: "mujoco_simulation" } } });
    await db.$executeRaw`INSERT INTO public.iot_command_lifecycles(command_id, experiment_id, control_session_id, robot_id, state, issued_at, expires_at, last_sequence)
      VALUES(${c.commandId}::uuid, ${c.experimentId}::uuid, ${session.id}::uuid, ${robot.id}::uuid, 'queued', now(), now() + interval '1 hour', -1)`;
  }
  /** At-least-once, unordered queue: a message that is not deleted comes back on the next receive. */
  async function drain(events: Array<Record<string, unknown>>) {
    const queue = events.map((e, i) => ({ Body: JSON.stringify(e), ReceiptHandle: `rh-${i}` })); const deleted: string[] = []; const warnings: string[] = [];
    const sqs = { send: async (cmd: unknown) => {
      if (cmd instanceof ReceiveMessageCommand) return { Messages: queue.filter((m) => !deleted.includes(m.ReceiptHandle)).slice(0, 10) };
      if (cmd instanceof DeleteMessageCommand) { deleted.push(cmd.input.ReceiptHandle!); return {}; }
      if (cmd instanceof ChangeMessageVisibilityCommand) return {};
      throw new Error("unexpected");
    } };
    const worker = new IotFeedbackWorker("https://sqs.test/q", new FeedbackRepository(db as never), sqs as never, { info: () => undefined, warn: (m: string) => { warnings.push(m); } }, 1);
    for (let pass = 0; pass < 4 && deleted.length < queue.length; pass += 1) await worker.once();
    return { deleted: deleted.length, total: queue.length, warnings };
  }
  const state = async (c: Capture) => {
    const lc = (await db.$queryRaw<Array<{ state: string }>>`SELECT state FROM public.iot_command_lifecycles WHERE command_id=${c.commandId}::uuid`)[0].state;
    const ex = await db.learning_experiments.findUniqueOrThrow({ where: { id: c.experimentId } });
    const sim = (ex.output_snapshot as { simulation?: { verified?: boolean; reason?: string; mjStepCount?: number; stateDigest?: string; engine?: string } }).simulation;
    return { lifecycle: lc, experiment: ex.status, sim, provenance: classifyExecution({ executionMode: "real_robot", runtimeMode: "mujoco_simulation", simulationVerified: sim?.verified === true }) };
  };
  const attestationOf = (c: Capture) => c.events.find((e) => e.status === "simulation_attestation")!;
  const reordered = (c: Capture, replace?: Record<string, unknown>) => { const att = replace ?? attestationOf(c); return [att, ...c.events.filter((e) => e.status !== "simulation_attestation")]; };

  it("genuine run: a tampered attestation is refused, the genuine one (delivered first, then retried) is verified, a replay is a no-op → provenance SIMULATION", async () => {
    const c = load("good"); await seed(c);
    expect(attestationOf(c)).toBeTruthy();
    const genuine = attestationOf(c) as { attestation: string };
    const tampered = { ...genuine, eventId: `${c.commandId}:attestation:tampered`, attestation: genuine.attestation.replace(/"mjStepCount":(\d+)/, (_m, n) => `"mjStepCount":${Number(n) + 100000}`) };
    const first = await drain(reordered(c, tampered));
    expect(first.warnings.join(" ")).toMatch(/signature_invalid/);
    expect(await state(c)).toMatchObject({ lifecycle: "completed", experiment: "succeeded", provenance: "UNVERIFIED_RUNTIME" });
    expect((await state(c)).sim).toBeUndefined();
    const second = await drain(reordered(c)); expect(second.deleted).toBeGreaterThan(0);
    const done = await state(c);
    expect(done.sim).toMatchObject({ verified: true, engine: "MuJoCo" });
    expect(done.sim!.mjStepCount).toBeGreaterThan(0); expect(done.sim!.stateDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(done.provenance).toBe("SIMULATION");
    const replay = await drain([attestationOf(c)]);
    expect(replay).toMatchObject({ deleted: 1, warnings: [] });   // the same event again is an idempotent duplicate: acknowledged, nothing changes
    expect((await state(c)).provenance).toBe("SIMULATION");
  });
  it("an Edge that signs with a different key than the server holds is refused: the run completes but is NOT a verified simulation", async () => {
    const c = load("wrong"); await seed(c);
    const result = await drain(reordered(c));
    expect(result.warnings.join(" ")).toMatch(/signature_invalid/);
    expect(await state(c)).toMatchObject({ lifecycle: "completed", experiment: "succeeded", provenance: "UNVERIFIED_RUNTIME" });
  });
  it("an Edge without a signing key (older runtime) sends no attestation: the run completes, provenance stays UNVERIFIED_RUNTIME", async () => {
    const c = load("nokey"); await seed(c);
    expect(c.events.some((e) => e.status === "simulation_attestation")).toBe(false);
    await drain(c.events);
    expect(await state(c)).toMatchObject({ lifecycle: "completed", experiment: "succeeded", provenance: "UNVERIFIED_RUNTIME" });
  });
});
