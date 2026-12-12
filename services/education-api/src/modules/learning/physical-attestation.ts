import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Edge-signed attestation of a PHYSICAL SO-101 run (`status: physical_attestation`). Separate from the MuJoCo attestation on purpose: its own domain string, its own key
 * registry (`VISTA_EDGE_PHYSICAL_ATTESTATION_KEYS`), its own verdict (`output_snapshot.physical`). A MuJoCo proof can never satisfy it and the other way round.
 *
 * Authenticity (this file, `verifyPhysicalSignature`) and content (`judgePhysicalAttestation`) are separate steps. The key is registered per robot together with the
 * runtime identity (the IoT Thing), the SHA-256 of the follower's device id and the calibration digests the owner verified; the Edge cannot widen any of them.
 * Nothing the Edge says about itself (Shadow, adapter mode, a flag) produces PHYSICAL_ROBOT; only a verified verdict does (see classifyExecution).
 */
export const PHYSICAL_DOMAIN = "vista-phys-attest-v1";
export const PHYSICAL_ATTESTATION_MAX_AGE_MS = 3_600_000;

export interface PhysicalAttestationKey {
  robotId: string; runtimeIdentity: string; deviceIdSha256: string; calibrationDigests: ReadonlySet<string>; key: Buffer; notAfterMs?: number;
}
export type PhysicalAttestationKeys = ReadonlyMap<string, PhysicalAttestationKey>;

const HEX64 = /^[0-9a-f]{64}$/;
const KID = /^[A-Za-z0-9._-]{1,64}$/;
const THING = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * `VISTA_EDGE_PHYSICAL_ATTESTATION_KEYS` = JSON `{ "<kid>": { "robotId", "runtimeIdentity", "deviceIdSha256", "calibrationDigests": ["<hex64>"], "key": "<base64, >=32 bytes>", "notAfter"?: ISO } }`.
 * A malformed entry is ignored (fail closed).
 */
export function loadPhysicalAttestationKeys(env: NodeJS.ProcessEnv = process.env): PhysicalAttestationKeys {
  const keys = new Map<string, PhysicalAttestationKey>();
  const raw = env.VISTA_EDGE_PHYSICAL_ATTESTATION_KEYS;
  if (!raw) return keys;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return keys; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return keys;
  for (const [kid, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!KID.test(kid) || !value || typeof value !== "object") continue;
    const e = value as Record<string, unknown>;
    if (typeof e.robotId !== "string" || !e.robotId || typeof e.runtimeIdentity !== "string" || !THING.test(e.runtimeIdentity) || typeof e.deviceIdSha256 !== "string" || !HEX64.test(e.deviceIdSha256) || typeof e.key !== "string") continue;
    const digests = Array.isArray(e.calibrationDigests) ? e.calibrationDigests.filter((d): d is string => typeof d === "string" && HEX64.test(d)) : [];
    if (digests.length === 0) continue;
    const key = Buffer.from(e.key, "base64");
    if (key.length < 32) continue;
    const notAfterMs = typeof e.notAfter === "string" ? Date.parse(e.notAfter) : undefined;
    if (e.notAfter !== undefined && (notAfterMs === undefined || !Number.isFinite(notAfterMs))) continue;
    keys.set(kid, { robotId: e.robotId.toLowerCase(), runtimeIdentity: e.runtimeIdentity, deviceIdSha256: e.deviceIdSha256, calibrationDigests: new Set(digests), key, ...(notAfterMs !== undefined ? { notAfterMs } : {}) });
  }
  return keys;
}

export const physicalMessage = (p: { commandId: string; runId: string; robotId: string; runtimeIdentity: string; result: string; attestation: string }) =>
  `${PHYSICAL_DOMAIN}\n${p.commandId}\n${p.runId}\n${p.robotId}\n${p.runtimeIdentity}\n${p.result}\n${p.attestation}`;

export const signPhysical = (key: Buffer, p: Parameters<typeof physicalMessage>[0]) => createHmac("sha256", key).update(physicalMessage(p), "utf8").digest("hex");

export type PhysicalSignatureResult = { ok: true; attestation: unknown; kid: string; key: PhysicalAttestationKey } | { ok: false; reason: string };

/** Pure. Authenticity, key↔robot and key↔runtime binding, freshness, JSON. Writes nothing. */
export function verifyPhysicalSignature(event: unknown, keys: PhysicalAttestationKeys, now: number, maxAgeMs = PHYSICAL_ATTESTATION_MAX_AGE_MS): PhysicalSignatureResult {
  const fail = (reason: string): PhysicalSignatureResult => ({ ok: false, reason });
  if (!event || typeof event !== "object") return fail("attestation_malformed");
  const e = event as Record<string, unknown>;
  const { commandId, runId, robotId, runtimeIdentity, result, attestation, kid, signature, occurredAtMs } = e;
  if ([commandId, runId, robotId, runtimeIdentity, result, attestation].some((v) => typeof v !== "string") || (attestation as string).length > 8192) return fail("attestation_malformed");
  if (typeof kid !== "string" || typeof signature !== "string" || !HEX64.test(signature)) return fail("attestation_unsigned");
  if (!Number.isSafeInteger(occurredAtMs)) return fail("attestation_malformed");
  const entry = keys.get(kid);
  if (!entry) return fail("unknown_key");
  if (entry.robotId !== (robotId as string).toLowerCase()) return fail("key_robot_mismatch");            // another robot's key never vouches for this one
  if (entry.runtimeIdentity !== runtimeIdentity) return fail("runtime_identity_mismatch");               // nor does a key of another runtime/Thing
  if (entry.notAfterMs !== undefined && entry.notAfterMs <= now) return fail("key_expired");
  const expected = createHmac("sha256", entry.key).update(physicalMessage({ commandId: commandId as string, runId: runId as string, robotId: robotId as string, runtimeIdentity: runtimeIdentity as string, result: result as string, attestation: attestation as string }), "utf8").digest();
  const given = Buffer.from(signature, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return fail("signature_invalid");
  const at = occurredAtMs as number;
  if (at > now + 60_000) return fail("attestation_from_future");
  if (now - at > maxAgeMs) return fail("proof_expired");
  let parsed: unknown;
  try { parsed = JSON.parse(attestation as string); } catch { return fail("attestation_not_json"); }
  return { ok: true, attestation: parsed, kid, key: entry };
}

export interface PhysicalVerdict {
  verified: boolean; reason: string | null; adapterMode?: string; deviceIdSha256?: string; calibrationDigest?: string; arm?: string; steps?: number; actionsSent?: number; kid?: string;
}
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);

/** The content of a correctly signed attestation. A signature proves who spoke; this decides whether what was said is acceptable. */
export function judgePhysicalAttestation(value: unknown, key: PhysicalAttestationKey, context: { nowMs: number; declaredAdapterMode: string | null; kid: string }): PhysicalVerdict {
  const fail = (reason: string): PhysicalVerdict => ({ verified: false, reason });
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail("attestation_missing");
  const a = value as Record<string, unknown>;
  if (a.v !== 1 || a.kind !== "physical") return fail("not_a_physical_attestation");
  if (a.deviceKind !== "so101_follower" || a.adapterMode !== "so101_follower" || /fake|mock/i.test(String(a.deviceKind) + String(a.adapterMode))) return fail("fake_or_mock_device");
  if (context.declaredAdapterMode !== "so101_follower") return fail("adapter_mode_mismatch");
  if (a.deviceIdSha256 !== key.deviceIdSha256) return fail("device_mismatch");
  if (typeof a.calibrationDigest !== "string" || !key.calibrationDigests.has(a.calibrationDigest)) return fail("calibration_mismatch");
  if (a.arm !== "left" && a.arm !== "right") return fail("arm_invalid");
  if (!isInt(a.steps) || a.steps < 1 || !isInt(a.actionsSent) || a.actionsSent < 1) return fail("counters_invalid");
  if (!isInt(a.startedAtMs) || !isInt(a.endedAtMs) || a.endedAtMs <= a.startedAtMs || a.endedAtMs > context.nowMs + 60_000) return fail("time_inconsistent");
  return { verified: true, reason: null, adapterMode: "so101_follower", deviceIdSha256: a.deviceIdSha256 as string, calibrationDigest: a.calibrationDigest, arm: a.arm as string, steps: a.steps, actionsSent: a.actionsSent, kid: context.kid };
}
