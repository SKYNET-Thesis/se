import { createHash } from "node:crypto";

/** Stable form of a validated plan, hashed the same way by the Edge executor (kept in its own file so every module that hashes a plan can import it without a cycle). */
export const planSha256 = (plan: unknown) => createHash("sha256").update(canonical(plan), "utf8").digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
