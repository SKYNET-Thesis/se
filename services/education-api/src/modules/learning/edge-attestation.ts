import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Edge-signed MuJoCo execution attestation, carried by an MQTT `status` event of kind `simulation_attestation`.
 *
 * Trust model (see docs/operations/iot-simulation-attestation.md): R1 has already verified every step's adapter proof. R1 then signs the attestation of the finished run with a
 * per-robot key that only the Edge host and this verifier hold, bound to the command, the run, the robot and the result. This module only proves "this exact attestation was
 * produced by the holder of robot X's key for command Y"; whether the attestation itself is acceptable (engine, model pin, counters, binding) is judged by the existing
 * `verifySimulationAttestation`. A label, a Shadow field or a declared mode never produces a verdict.
 */
export interface EdgeAttestationKey { robotId: string; key: Buffer; notAfterMs?: number }
export type EdgeAttestationKeys = ReadonlyMap<string, EdgeAttestationKey>;

export const ATTESTATION_DOMAIN = "vista-sim-attest-v1";
/** An attestation older than this when it is processed is refused (SQS redelivery after an outage still has an hour; a captured proof cannot be replayed later). */
export const DEFAULT_ATTESTATION_MAX_AGE_MS = 3_600_000;

const HEX64 = /^[0-9a-f]{64}$/;
const KID = /^[A-Za-z0-9._-]{1,64}$/;

/** `VISTA_EDGE_ATTESTATION_KEYS` = JSON `{ "<kid>": { "robotId": "<uuid>", "key": "<base64, >=32 bytes>", "notAfter": "<ISO date, optional>" } }`. Malformed entries are ignored (fail closed). */
export function loadEdgeAttestationKeys(env: NodeJS.ProcessEnv = process.env): EdgeAttestationKeys {
  const keys = new Map<string, EdgeAttestationKey>();
  const raw = env.VISTA_EDGE_ATTESTATION_KEYS;
  if (!raw) return keys;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return keys; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return keys;
  for (const [kid, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!KID.test(kid) || !value || typeof value !== "object") continue;
    const entry = value as { robotId?: unknown; key?: unknown; notAfter?: unknown };
    if (typeof entry.robotId !== "string" || !entry.robotId || typeof entry.key !== "string") continue;
    const key = Buffer.from(entry.key, "base64");
    if (key.length < 32) continue;
    const notAfterMs = typeof entry.notAfter === "string" ? Date.parse(entry.notAfter) : undefined;
    if (entry.notAfter !== undefined && (notAfterMs === undefined || !Number.isFinite(notAfterMs))) continue;
    keys.set(kid, { robotId: entry.robotId.toLowerCase(), key, ...(notAfterMs !== undefined ? { notAfterMs } : {}) });
  }
  return keys;
}

export const hasEdgeAttestationKey = (keys: EdgeAttestationKeys, robotId: string, now = Date.now()) =>
  [...keys.values()].some((entry) => entry.robotId === robotId.toLowerCase() && (entry.notAfterMs === undefined || entry.notAfterMs > now));

/** The exact bytes that are signed. `attestation` is the string the Edge signed (not re-serialised here), so no canonical-JSON agreement between languages is needed. */
export const attestationMessage = (parts: { commandId: string; runId: string; robotId: string; result: string; attestation: string }) =>
  `${ATTESTATION_DOMAIN}\n${parts.commandId}\n${parts.runId}\n${parts.robotId}\n${parts.result}\n${parts.attestation}`;

export const signAttestation = (key: Buffer, parts: Parameters<typeof attestationMessage>[0]) => createHmac("sha256", key).update(attestationMessage(parts), "utf8").digest("hex");

export type EdgeSignatureResult = { ok: true; attestation: unknown; kid: string } | { ok: false; reason: string };

/** Pure: checks authenticity, binding to this robot's key, freshness and that the signed string is JSON. Writes nothing. */
export function verifyEdgeAttestationEvent(event: unknown, keys: EdgeAttestationKeys, now: number, maxAgeMs = DEFAULT_ATTESTATION_MAX_AGE_MS): EdgeSignatureResult {
  const fail = (reason: string): EdgeSignatureResult => ({ ok: false, reason });
  if (!event || typeof event !== "object") return fail("attestation_malformed");
  const e = event as Record<string, unknown>;
  const { commandId, runId, robotId, result, attestation, kid, signature, occurredAtMs } = e;
  if (typeof commandId !== "string" || typeof runId !== "string" || typeof robotId !== "string" || typeof result !== "string" || typeof attestation !== "string" || attestation.length > 8192) return fail("attestation_malformed");
  if (typeof kid !== "string" || typeof signature !== "string" || !HEX64.test(signature)) return fail("attestation_unsigned");
  if (!Number.isSafeInteger(occurredAtMs)) return fail("attestation_malformed");
  const entry = keys.get(kid);
  if (!entry) return fail("unknown_key");
  if (entry.robotId !== robotId.toLowerCase()) return fail("key_robot_mismatch");        // the key of another runtime can never vouch for this one
  if (entry.notAfterMs !== undefined && entry.notAfterMs <= now) return fail("key_expired");
  const expected = createHmac("sha256", entry.key).update(attestationMessage({ commandId, runId, robotId, result, attestation }), "utf8").digest();
  const given = Buffer.from(signature, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return fail("signature_invalid");
  const at = occurredAtMs as number;
  if (at > now + 60_000) return fail("attestation_from_future");
  if (now - at > maxAgeMs) return fail("proof_expired");
  let parsed: unknown;
  try { parsed = JSON.parse(attestation); } catch { return fail("attestation_not_json"); }
  return { ok: true, attestation: parsed, kid };
}
