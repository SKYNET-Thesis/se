import type { ModelRegistryInfo } from "./ai-model-catalog";

/**
 * Can the School Administrator approve (activate) a model for distribution WITHOUT supplying a file or a hash?
 * Yes only when the server itself pinned everything at import and the pins agree with each other:
 *   - a full 40-character commit (never a branch name),
 *   - a reference SHA-256 that Hugging Face reported for that same commit, read by the server (`artifactSha256Source` is the server's own marker, not client input),
 *   - the stored checksum the stations compare against is that same reference.
 * Nothing here is a verification of any file. It only says the reference is complete and consistent; the file is verified on the station that downloads it.
 * Nothing in this module names a repository, a model family, a hash or a revision: it checks the shape of what the server recorded for THIS model.
 */
export type ApprovalDecision = { ok: true; revision: string; referenceSha256: string } | { ok: false; reason: "NO_REGISTRY" | "NO_PINNED_REVISION" | "NO_TRUSTED_REFERENCE" | "REFERENCE_INCONSISTENT" };

const SHA40 = /^[0-9a-f]{40}$/;
const SHA64 = /^[0-9a-f]{64}$/;

export function referenceApproval(registry: ModelRegistryInfo | null | undefined, storedChecksum: string): ApprovalDecision {
  if (!registry) return { ok: false, reason: "NO_REGISTRY" };
  if (!SHA40.test(String(registry.revision ?? ""))) return { ok: false, reason: "NO_PINNED_REVISION" };
  const ref = registry.reference;
  if (!ref || ref.artifactSha256Source !== "huggingface-lfs" || !SHA64.test(String(ref.artifactSha256 ?? ""))) return { ok: false, reason: "NO_TRUSTED_REFERENCE" };
  if (ref.commitSha !== registry.revision || ref.artifactSha256 !== storedChecksum || !SHA64.test(storedChecksum)) return { ok: false, reason: "REFERENCE_INCONSISTENT" };
  return { ok: true, revision: registry.revision, referenceSha256: ref.artifactSha256 };
}
