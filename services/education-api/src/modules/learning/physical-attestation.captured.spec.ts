import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { judgePhysicalAttestation, loadPhysicalAttestationKeys, verifyPhysicalSignature } from "./physical-attestation";

/**
 * The `physical_attestation` event the Desktop Edge really published over mutual TLS (edge/tests/test_mtls_broker.py, scenario 07), verified by the server code. This proves
 * field and signature compatibility between the Python Edge and this verifier. The follower in that run is a FAKE one whose fake marker was removed ONLY to exercise the
 * signing path: it is not evidence of a physical run. Skipped unless VISTA_PHYSICAL_CAPTURE_DIR points at the capture.
 */
const dir = process.env.VISTA_PHYSICAL_CAPTURE_DIR;
const maybe = dir ? describe : describe.skip;

maybe("physical attestation captured from the Desktop Edge", () => {
  type Capture = { event: Record<string, unknown> & { occurredAtMs: number; attestation: string }; robotId: string; thingName: string; deviceId: string };
  let capture: Capture; let body: Record<string, unknown>; let now: number;
  beforeAll(() => {   // read lazily: a skipped suite must not touch the filesystem
    capture = JSON.parse(readFileSync(join(dir!, "physical-attestation.json"), "utf8")) as Capture;
    body = JSON.parse(capture.event.attestation) as Record<string, unknown>; now = capture.event.occurredAtMs + 1000;
  });
  const registry = (over: Record<string, unknown> = {}) => loadPhysicalAttestationKeys({ VISTA_EDGE_PHYSICAL_ATTESTATION_KEYS: JSON.stringify({ "kid-p1": { robotId: capture.robotId, runtimeIdentity: capture.thingName,
    deviceIdSha256: createHash("sha256").update(capture.deviceId).digest("hex"), calibrationDigests: [body.calibrationDigest], key: Buffer.from("0123456789abcdef0123456789abcdef").toString("base64"), ...over } }) });

  it("the Edge's own event verifies (signature) and is judged verified with the registered device and calibration", () => {
    const sig = verifyPhysicalSignature(capture.event, registry(), now);
    expect(sig.ok).toBe(true);
    if (sig.ok) expect(judgePhysicalAttestation(sig.attestation, sig.key, { nowMs: now, declaredAdapterMode: "so101_follower", kid: sig.kid })).toMatchObject({ verified: true, steps: 3 });
    expect(capture.event.attestation).not.toContain(capture.deviceId);   // the raw device id never leaves the Edge
  });
  it("tampering with any byte of what the Edge sent, or registering another key or device or calibration, breaks it", () => {
    expect(verifyPhysicalSignature({ ...capture.event, attestation: capture.event.attestation.replace('"steps":3', '"steps":9') }, registry(), now)).toEqual({ ok: false, reason: "signature_invalid" });
    expect(verifyPhysicalSignature(capture.event, registry({ key: Buffer.from("fedcba9876543210fedcba9876543210").toString("base64") }), now)).toEqual({ ok: false, reason: "signature_invalid" });
    const sig = verifyPhysicalSignature(capture.event, registry({ deviceIdSha256: "a".repeat(64) }), now);
    expect(sig.ok && judgePhysicalAttestation(sig.attestation, sig.key, { nowMs: now, declaredAdapterMode: "so101_follower", kid: "kid-p1" }).reason).toBe("device_mismatch");
    const other = verifyPhysicalSignature(capture.event, registry({ calibrationDigests: ["b".repeat(64)] }), now);
    expect(other.ok && judgePhysicalAttestation(other.attestation, other.key, { nowMs: now, declaredAdapterMode: "so101_follower", kid: "kid-p1" }).reason).toBe("calibration_mismatch");
  });
});
