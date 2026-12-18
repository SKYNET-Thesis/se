/**
 * System-trusted catalogue of VLA models a school may register. The catalogue is code, not data: a school cannot add an entry, upload code,
 * or point at an arbitrary URL. Each entry pins the artifact checksum the runtime must attest before the model can become READY.
 * Licence: the checkpoint states none; this is recorded as such (checked 2026-12-10); it is shown to the School Administrator and must be settled by the Owner before any production use.
 */
export interface CatalogModel {
  key: string; name: string; version: string; source: string; license: string; checksumSha256: string;
  robotType: string; runtime: string; description: string;
  /** Registry metadata the Desktop needs to fetch and check the checkpoint at the pinned revision (absent on older entries). */
  registry?: ModelRegistryInfo;
}

/** What a station needs to download, verify and describe a checkpoint. Everything is pinned: a branch name is never a revision. */
export interface ModelRegistryInfo {
  type: "act" | "smolvla" | "evo1";
  huggingFaceId: string;
  /** Full 40-character commit hash. */
  revision: string;
  /** Files fetched from that revision (safetensors and JSON only; never code). */
  files: string[];
  cameras: string[];
  stateDim: number;
  actionDim: number;
  /** A second repository the policy loads (SmolVLA's vision-language backbone), pinned the same way. */
  backbone?: { huggingFaceId: string; revision: string };
  /** Always "NOT_ACCEPTED" until a robot run by the Owner is recorded. Inference on recorded frames is not physical acceptance. */
  physicalAcceptance: "NOT_ACCEPTED";
  /** Where the entry came from: "catalogue" (code, reviewed) or "huggingface" (resolved by the server and reviewed by the School Administrator). */
  origin: "catalogue" | "huggingface";
  /** What the server could and could not check against the SO-101 runtime. Nothing here is a physical acceptance. */
  compatibility?: CompatibilityCheck[];
  /** Three different identifiers that are easy to confuse. `commitSha` pins the repository state; `gitBlobId` is Git's id of the file's pointer; `artifactSha256` is the SHA-256 of the real file bytes (the only one a checksum check can use). */
  reference?: ArtifactReference;
  /** Tasks the School Administrator declared after reading the model card and dataset. Importing declares nothing: a policy without a declaration is not run from a prompt. */
  supportedTasks?: SupportedTask[];
}

export interface ArtifactReference {
  commitSha: string;
  /** Git blob id reported by Hugging Face for model.safetensors (the id of the LFS pointer file, NOT a hash of the weights). */
  gitBlobId?: string;
  /** SHA-256 of model.safetensors as Hugging Face reports it for the LFS object. */
  artifactSha256: string;
  artifactSha256Source: "huggingface-lfs";
  sizeBytes?: number;
}

export interface CompatibilityCheck {
  check: "robotType" | "cameras" | "jointOrder" | "actionDimension" | "normalization";
  /** OK: the server read it from the checkpoint's own files. UNVERIFIED: the files do not say; the station and the Owner must confirm it. */
  status: "OK" | "UNVERIFIED";
  detail: string;
}

/** `objects` holds colour names, or null for "any object, colour not distinguished". */
export interface SupportedTask { task: string; objects: Array<string | null>; destinations: Array<"tray" | "box" | "bin"> }

const ENTRIES: CatalogModel[] = [
  {
    key: "evo1-so101", name: "Evo-1 SO-101", version: "final-40k",
    source: "huggingface:nauq-hna/evo1-final-40k",
    license: "Upstream code: MIT (MINT-SJTU/Evo-1). This checkpoint: no licence stated. Backbone InternVL3-1B: Qwen licence component. NOT VERIFIED for use.",
    checksumSha256: "62fe13e80743a1222c59a4099b588b5d17243b5033e78d2758383e97097bc6d5",
    robotType: "SO-101", runtime: "lerobot>=0.6,evo1",
    description: "External vision-language-action policy (LeRobot type evo1). Action units and absolute-vs-relative semantics are not verified as robot degrees; no execution path is enabled by registering it.",
  },
];

const POLICY_FILES = ["config.json", "model.safetensors", "policy_preprocessor.json", "policy_postprocessor.json", "train_config.json"];
const APACHE = "Apache-2.0 (Hugging Face model card, checked 2026-12-17). Trained by a third party on other robots and cameras: inference is verified on recorded frames only, never on this school's robot.";

ENTRIES.push(
  {
    key: "act-so101-lichtphyz", name: "ACT SO-101 block to bin (lichtphyz)", version: "4a34c2c7",
    source: "huggingface:lichtphyz/act_v3_aug_desktop@4a34c2c77447daec12c6e787d83f118856ec2352", license: APACHE,
    checksumSha256: "d7ff22fddadd037686da70fd44416c80a225b0af98a180a09a34395e9ebd50f1", robotType: "SO-101", runtime: "lerobot>=0.6,act",
    description: "ACT policy for one task: pick a wooden block and drop it in a bin (front and wrist cameras, 6 joints, 100-step chunks).",
    registry: { type: "act", huggingFaceId: "lichtphyz/act_v3_aug_desktop", revision: "4a34c2c77447daec12c6e787d83f118856ec2352", files: [...POLICY_FILES, "policy_postprocessor_step_0_unnormalizer_processor.safetensors", "policy_preprocessor_step_3_normalizer_processor.safetensors"],
      cameras: ["front", "wrist"], stateDim: 6, actionDim: 6, physicalAcceptance: "NOT_ACCEPTED", origin: "catalogue" },
  },
  {
    key: "act-so101-jenyao", name: "ACT SO-101 pick and place (jenyao)", version: "8d534f74",
    source: "huggingface:jenyao/so101_act_policy@8d534f741b3148cc167b2e630c1930fa4f00d230", license: APACHE,
    checksumSha256: "bdda6c0f9818703c9ef559a3c5e9401a4c588170015503830451d12f0e854f3e", robotType: "SO-101", runtime: "lerobot>=0.6,act",
    description: "ACT policy trained on a 30-episode pick-and-place dataset (front and hand-eye cameras, 6 joints). A technical trial model.",
    registry: { type: "act", huggingFaceId: "jenyao/so101_act_policy", revision: "8d534f741b3148cc167b2e630c1930fa4f00d230", files: [...POLICY_FILES, "policy_postprocessor_step_0_unnormalizer_processor.safetensors", "policy_preprocessor_step_3_normalizer_processor.safetensors"],
      cameras: ["front", "handeye"], stateDim: 6, actionDim: 6, physicalAcceptance: "NOT_ACCEPTED", origin: "catalogue" },
  },
  {
    key: "smolvla-so101-elbarbary", name: "SmolVLA SO-101 (Elbarbary)", version: "3df582af",
    source: "huggingface:Elbarbary/so101_smolvla@3df582afb90979b9f31294c2a149f8cd4a61eb58", license: APACHE,
    checksumSha256: "73f32e8357711dfce8b997e7a164245911c9ba8ec4c214d442faaf9e487999df", robotType: "SO-101", runtime: "lerobot>=0.6,smolvla",
    description: "SmolVLA policy fine-tuned from lerobot/smolvla_base on an SO-100 pick-and-place dataset (top and wrist cameras, 6 joints, 50-step chunks). Loads the SmolVLM2-500M backbone.",
    registry: { type: "smolvla", huggingFaceId: "Elbarbary/so101_smolvla", revision: "3df582afb90979b9f31294c2a149f8cd4a61eb58", files: [...POLICY_FILES, "policy_postprocessor_step_0_unnormalizer_processor.safetensors", "policy_preprocessor_step_5_normalizer_processor.safetensors"],
      cameras: ["top", "wrist"], stateDim: 6, actionDim: 6, backbone: { huggingFaceId: "HuggingFaceTB/SmolVLM2-500M-Video-Instruct", revision: "4cde9d208e19519c36917aa170fffc7e381aa0ad" }, physicalAcceptance: "NOT_ACCEPTED", origin: "catalogue" },
  },
);

export const MODEL_CATALOG: readonly CatalogModel[] = ENTRIES;
export const findCatalogModel = (key: string): CatalogModel | undefined => MODEL_CATALOG.find((m) => m.key === key);
