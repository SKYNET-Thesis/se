import { ATTESTATION_DOMAIN, attestationMessage, hasEdgeAttestationKey, loadEdgeAttestationKeys, signAttestation, verifyEdgeAttestationEvent } from "./edge-attestation";

const KEY = Buffer.from("0123456789abcdef0123456789abcdef");
const ROBOT = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";
const NOW = 1_800_000_000_000;
const keys = loadEdgeAttestationKeys({ VISTA_EDGE_ATTESTATION_KEYS: JSON.stringify({ "kid-1": { robotId: ROBOT, key: KEY.toString("base64") }, "kid-other": { robotId: OTHER, key: Buffer.from("fedcba9876543210fedcba9876543210").toString("base64") } }) });
const parts = { commandId: "11111111-1111-4111-8111-111111111111", runId: "wf03-22222222-2222-4222-8222-222222222222", robotId: ROBOT, result: "completed", attestation: '{"a":1}' };
const event = (over: Record<string, unknown> = {}) => ({ ...parts, kid: "kid-1", signature: signAttestation(KEY, parts), occurredAtMs: NOW - 1000, ...over });

describe("edge attestation signature", () => {
  it("matches the vector produced by R1 (Python), so both sides agree on the signed bytes", () => {
    expect(signAttestation(KEY, parts)).toBe("df5a183e7a4a3c8b303fc1549959d25df9a77c228e91b989be111825f77e7be2");
    expect(attestationMessage(parts).startsWith(`${ATTESTATION_DOMAIN}\n`)).toBe(true);
  });
  it("accepts a correctly signed, fresh attestation for the robot that owns the key", () => {
    expect(verifyEdgeAttestationEvent(event(), keys, NOW)).toEqual({ ok: true, attestation: { a: 1 }, kid: "kid-1" });
  });
  it.each([
    ["a tampered attestation", { attestation: '{"a":2}' }, "signature_invalid"],
    ["a different command (replay against another command)", { commandId: "99999999-9999-4999-8999-999999999999" }, "signature_invalid"],
    ["a different run", { runId: "wf03-other" }, "signature_invalid"],
    ["a different result", { result: "failed" }, "signature_invalid"],
    ["a signature made with another key", { signature: signAttestation(Buffer.from("fedcba9876543210fedcba9876543210"), parts) }, "signature_invalid"],
    ["an unknown key id", { kid: "kid-unknown" }, "unknown_key"],
    ["a missing signature", { signature: undefined }, "attestation_unsigned"],
    ["a non-hex signature", { signature: "zz".repeat(32) }, "attestation_unsigned"],
    ["a proof older than the freshness window", { occurredAtMs: NOW - 3_600_001 }, "proof_expired"],
    ["a proof from the future", { occurredAtMs: NOW + 120_000 }, "attestation_from_future"],
    ["a missing timestamp", { occurredAtMs: undefined }, "attestation_malformed"],
  ])("refuses %s", (_name, over, reason) => {
    expect(verifyEdgeAttestationEvent(event(over), keys, NOW)).toEqual({ ok: false, reason });
  });
  it("refuses a proof signed by another runtime's key even if the signature is valid (key is bound to its robot)", () => {
    const otherKey = Buffer.from("fedcba9876543210fedcba9876543210");
    const asOther = { ...parts, robotId: ROBOT };
    expect(verifyEdgeAttestationEvent({ ...asOther, kid: "kid-other", signature: signAttestation(otherKey, asOther), occurredAtMs: NOW }, keys, NOW)).toEqual({ ok: false, reason: "key_robot_mismatch" });
  });
  it("refuses an expired key and a signed non-JSON attestation", () => {
    const expiring = loadEdgeAttestationKeys({ VISTA_EDGE_ATTESTATION_KEYS: JSON.stringify({ "kid-1": { robotId: ROBOT, key: KEY.toString("base64"), notAfter: new Date(NOW - 1).toISOString() } }) });
    expect(verifyEdgeAttestationEvent(event(), expiring, NOW)).toEqual({ ok: false, reason: "key_expired" });
    expect(hasEdgeAttestationKey(expiring, ROBOT, NOW)).toBe(false);
    const bad = { ...parts, attestation: "not json" };
    expect(verifyEdgeAttestationEvent({ ...bad, kid: "kid-1", signature: signAttestation(KEY, bad), occurredAtMs: NOW }, keys, NOW)).toEqual({ ok: false, reason: "attestation_not_json" });
  });
  it("loads only well-formed keys (fail closed) and never exposes them", () => {
    const loaded = loadEdgeAttestationKeys({ VISTA_EDGE_ATTESTATION_KEYS: JSON.stringify({
      ok: { robotId: ROBOT, key: KEY.toString("base64") }, short: { robotId: ROBOT, key: Buffer.from("short").toString("base64") }, nodate: { robotId: ROBOT, key: KEY.toString("base64"), notAfter: "nope" }, "bad kid!": { robotId: ROBOT, key: KEY.toString("base64") } }) });
    expect([...loaded.keys()]).toEqual(["ok"]);
    expect(loadEdgeAttestationKeys({ VISTA_EDGE_ATTESTATION_KEYS: "{not json" }).size).toBe(0);
    expect(loadEdgeAttestationKeys({}).size).toBe(0);
    expect(hasEdgeAttestationKey(keys, ROBOT)).toBe(true);
    expect(hasEdgeAttestationKey(keys, "55555555-5555-4555-8555-555555555555")).toBe(false);
  });
});
