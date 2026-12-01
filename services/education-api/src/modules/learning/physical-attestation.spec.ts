import { PHYSICAL_DOMAIN, judgePhysicalAttestation, loadPhysicalAttestationKeys, physicalMessage, signPhysical, verifyPhysicalSignature } from "./physical-attestation";

const KEY = Buffer.from("0123456789abcdef0123456789abcdef");
const ROBOT = "0838e65d-c50d-4b9c-92ce-7ec520b3d5d2";
const OTHER_ROBOT = "44444444-4444-4444-8444-444444444444";
const THING = "vista-test-thing";
const DEVICE = "d".repeat(64), CAL = "c".repeat(64);
const NOW = 1_800_000_000_000;
const registry = (over: Record<string, unknown> = {}) => loadPhysicalAttestationKeys({ VISTA_EDGE_PHYSICAL_ATTESTATION_KEYS: JSON.stringify({
  "kid-p1": { robotId: ROBOT, runtimeIdentity: THING, deviceIdSha256: DEVICE, calibrationDigests: [CAL], key: KEY.toString("base64"), ...over },
  "kid-other": { robotId: OTHER_ROBOT, runtimeIdentity: "other-thing", deviceIdSha256: DEVICE, calibrationDigests: [CAL], key: Buffer.from("fedcba9876543210fedcba9876543210").toString("base64") } }) });
const body = (over: Record<string, unknown> = {}) => JSON.stringify({ v: 1, kind: "physical", adapterMode: "so101_follower", deviceKind: "so101_follower", arm: "left", deviceIdSha256: DEVICE, calibrationDigest: CAL,
  calibrationFileSha256: "e".repeat(64), safeStop: "hold_position", armingSessionSha256: "f".repeat(64), steps: 5, actionsSent: 40, startedAtMs: NOW - 5000, endedAtMs: NOW - 1000, ...over });
const parts = (attestation = body()) => ({ commandId: "11111111-1111-4111-8111-111111111111", runId: "wf03-22222222-2222-4222-8222-222222222222", robotId: ROBOT, runtimeIdentity: THING, result: "completed", attestation });
const event = (over: Record<string, unknown> = {}, p = parts()) => ({ ...p, kid: "kid-p1", signature: signPhysical(KEY, p), occurredAtMs: NOW - 1000, ...over });

describe("physical attestation: signature", () => {
  it("matches the vector produced by the Desktop Edge (Python)", () => {
    const p = { commandId: "11111111-1111-4111-8111-111111111111", runId: "wf03-22222222-2222-4222-8222-222222222222", robotId: ROBOT, runtimeIdentity: "vista-test-thing", result: "completed", attestation: '{"a":1}' };
    expect(signPhysical(KEY, p)).toBe("87bc8e04f71b157b9c634ca709c67639c5a834bfe71ea224cdab87c280f5a478");
    expect(physicalMessage(p).startsWith(`${PHYSICAL_DOMAIN}\n`)).toBe(true);
  });
  it("accepts a correctly signed, fresh attestation for the robot and runtime that own the key", () => {
    const r = verifyPhysicalSignature(event(), registry(), NOW); expect(r.ok).toBe(true);
  });
  it.each([
    ["a tampered attestation", { attestation: body({ actionsSent: 9999 }) }, "signature_invalid"],
    ["another command (replay)", { commandId: "99999999-9999-4999-8999-999999999999" }, "signature_invalid"],
    ["another run", { runId: "wf03-other" }, "signature_invalid"],
    ["another result", { result: "failed" }, "signature_invalid"],
    ["a signature of another key", { signature: signPhysical(Buffer.from("fedcba9876543210fedcba9876543210"), parts()) }, "signature_invalid"],
    ["an unknown key id", { kid: "kid-unknown" }, "unknown_key"],
    ["no signature", { signature: undefined }, "attestation_unsigned"],
    ["another runtime identity (even if the signature was recomputed)", { runtimeIdentity: "other-thing", signature: signPhysical(KEY, { ...parts(), runtimeIdentity: "other-thing" }) }, "runtime_identity_mismatch"],
    ["a proof older than the window", { occurredAtMs: NOW - 3_600_001 }, "proof_expired"],
    ["a proof from the future", { occurredAtMs: NOW + 120_000 }, "attestation_from_future"],
  ])("refuses %s", (_n, over, reason) => { expect(verifyPhysicalSignature(event(over), registry(), NOW)).toEqual({ ok: false, reason }); });
  it("refuses a proof for the wrong robot: the other robot's own valid key does not vouch for this one", () => {
    const p = { ...parts(), robotId: ROBOT };
    expect(verifyPhysicalSignature({ ...p, kid: "kid-other", signature: signPhysical(Buffer.from("fedcba9876543210fedcba9876543210"), p), occurredAtMs: NOW }, registry(), NOW)).toEqual({ ok: false, reason: "key_robot_mismatch" });
  });
  it("refuses an expired key and loads only well-formed registry entries", () => {
    expect(verifyPhysicalSignature(event(), registry({ notAfter: new Date(NOW - 1).toISOString() }), NOW)).toEqual({ ok: false, reason: "key_expired" });
    const loaded = loadPhysicalAttestationKeys({ VISTA_EDGE_PHYSICAL_ATTESTATION_KEYS: JSON.stringify({ ok: { robotId: ROBOT, runtimeIdentity: THING, deviceIdSha256: DEVICE, calibrationDigests: [CAL], key: KEY.toString("base64") },
      nocal: { robotId: ROBOT, runtimeIdentity: THING, deviceIdSha256: DEVICE, calibrationDigests: [], key: KEY.toString("base64") }, short: { robotId: ROBOT, runtimeIdentity: THING, deviceIdSha256: DEVICE, calibrationDigests: [CAL], key: "c2hvcnQ=" },
      baddev: { robotId: ROBOT, runtimeIdentity: THING, deviceIdSha256: "xyz", calibrationDigests: [CAL], key: KEY.toString("base64") } }) });
    expect([...loaded.keys()]).toEqual(["ok"]); expect(loadPhysicalAttestationKeys({}).size).toBe(0); expect(loadPhysicalAttestationKeys({ VISTA_EDGE_PHYSICAL_ATTESTATION_KEYS: "{bad" }).size).toBe(0);
  });
  it("is not satisfied by the MuJoCo attestation: different domain and a different key registry", () => {
    const sim = "vista-sim-attest-v1\n11111111-1111-4111-8111-111111111111\nwf03-22222222-2222-4222-8222-222222222222\n" + ROBOT + "\ncompleted\n{}";
    expect(physicalMessage(parts()).startsWith("vista-phys-attest-v1")).toBe(true); expect(sim.startsWith(PHYSICAL_DOMAIN)).toBe(false);
    expect(loadPhysicalAttestationKeys({ VISTA_EDGE_ATTESTATION_KEYS: JSON.stringify({ "kid-p1": { robotId: ROBOT, key: KEY.toString("base64") } }) }).size).toBe(0);   // the simulation registry variable is not read
  });
});

describe("physical attestation: content", () => {
  const key = registry().get("kid-p1")!; const ctx = { nowMs: NOW, declaredAdapterMode: "so101_follower", kid: "kid-p1" };
  it("verifies a real follower with the registered device and a registered calibration", () => { expect(judgePhysicalAttestation(JSON.parse(body()), key, ctx)).toMatchObject({ verified: true, reason: null, adapterMode: "so101_follower", kid: "kid-p1" }); });
  it.each([
    ["a fake follower", { deviceKind: "fake_follower", adapterMode: "fake_follower" }, "fake_or_mock_device"],
    ["a mock device kind", { deviceKind: "mock_follower" }, "fake_or_mock_device"],
    ["a MuJoCo-shaped payload", { kind: "simulation" }, "not_a_physical_attestation"],
    ["another device", { deviceIdSha256: "a".repeat(64) }, "device_mismatch"],
    ["an unregistered calibration", { calibrationDigest: "b".repeat(64) }, "calibration_mismatch"],
    ["no actions", { actionsSent: 0 }, "counters_invalid"],
    ["time going backwards", { startedAtMs: NOW, endedAtMs: NOW - 1 }, "time_inconsistent"],
    ["an unknown arm", { arm: "middle" }, "arm_invalid"],
  ])("does not verify %s", (_n, over, reason) => { expect(judgePhysicalAttestation(JSON.parse(body(over)), key, ctx)).toEqual({ verified: false, reason }); });
  it("does not verify a run whose persisted adapter mode is not the physical follower", () => { expect(judgePhysicalAttestation(JSON.parse(body()), key, { ...ctx, declaredAdapterMode: "fake_follower" }).reason).toBe("adapter_mode_mismatch"); });
});
