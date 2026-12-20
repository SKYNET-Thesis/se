import type { ModelRegistryInfo } from "./ai-model-catalog";
import { referenceApproval } from "./model-approval";

const rev = (c: string) => c.repeat(40);
const sha = (c: string) => c.repeat(64);
/** Built from parameters on purpose: the rule must hold for any repository, family, revision and checksum. */
const registry = (over: Partial<ModelRegistryInfo> = {}, revision = rev("a"), checksum = sha("b")): ModelRegistryInfo => ({
  type: "act", huggingFaceId: "any-owner/any-model", revision, files: ["config.json", "model.safetensors"], cameras: ["front"], stateDim: 6, actionDim: 6,
  physicalAcceptance: "NOT_ACCEPTED", origin: "huggingface", reference: { commitSha: revision, artifactSha256: checksum, artifactSha256Source: "huggingface-lfs" }, ...over,
});

describe("referenceApproval: approve on the server's own pins, never on a file", () => {
  it.each([["act", "o1/m1", "1", "2"], ["smolvla", "o2/m2", "3", "4"], ["act", "someone/else", "e", "f"]])("approves a complete, consistent reference (%s %s)", (type, id, r, c) => {
    const reg = registry({ type: type as "act", huggingFaceId: id }, rev(r), sha(c));
    expect(referenceApproval(reg, sha(c))).toEqual({ ok: true, revision: rev(r), referenceSha256: sha(c) });
  });
  it("refuses without a registry, without a pinned commit, or with a mutable ref", () => {
    expect(referenceApproval(null, sha("b"))).toEqual({ ok: false, reason: "NO_REGISTRY" });
    expect(referenceApproval(registry({ revision: "main" }), sha("b"))).toEqual({ ok: false, reason: "NO_PINNED_REVISION" });
  });
  it("refuses when Hugging Face gave no trusted file checksum (no silent skip of verification)", () => {
    expect(referenceApproval(registry({ reference: undefined }), sha("b")).ok).toBe(false);
    expect(referenceApproval(registry({ reference: { commitSha: rev("a"), artifactSha256: "", artifactSha256Source: "huggingface-lfs" } }), sha("b"))).toEqual({ ok: false, reason: "NO_TRUSTED_REFERENCE" });
    expect(referenceApproval(registry({ reference: { commitSha: rev("a"), artifactSha256: sha("b"), artifactSha256Source: "manual" as never } }), sha("b"))).toEqual({ ok: false, reason: "NO_TRUSTED_REFERENCE" });
  });
  it("refuses inconsistent pins: reference commit differs from revision, or stored checksum differs from the reference", () => {
    expect(referenceApproval(registry({ reference: { commitSha: rev("c"), artifactSha256: sha("b"), artifactSha256Source: "huggingface-lfs" } }), sha("b"))).toEqual({ ok: false, reason: "REFERENCE_INCONSISTENT" });
    expect(referenceApproval(registry(), sha("d"))).toEqual({ ok: false, reason: "REFERENCE_INCONSISTENT" });
  });
});
