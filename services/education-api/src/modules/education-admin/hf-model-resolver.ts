import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import type { CatalogModel, ModelRegistryInfo } from "./ai-model-catalog";

/**
 * Reads the PUBLIC metadata of one Hugging Face model repository so a School Administrator only has to name it (name, type, repository id).
 * The server never downloads a checkpoint. It pins the exact commit, takes the checkpoint's SHA-256 from Hugging Face's own file listing, reads the
 * licence from the model card and the policy type and tensor sizes from config.json, then refuses anything that is not a plain, permissively licensed,
 * safetensors ACT or SmolVLA policy for a 6-joint arm. Hosts are fixed (huggingface.co); nothing in the request chooses a URL.
 */
export const HF_ID = /^[A-Za-z0-9][\w.-]{0,95}\/[A-Za-z0-9][\w.-]{0,95}$/;
const HOST = "https://huggingface.co";
export const ALLOWED_LICENSES = ["apache-2.0", "mit", "bsd-2-clause", "bsd-3-clause", "cc0-1.0"] as const;
export const MAX_CHECKPOINT_BYTES = 3 * 1024 ** 3;
const MAX_JSON_BYTES = 256 * 1024;
const POLICY_TYPES = ["act", "smolvla"] as const;
/** Files a LeRobot policy needs; everything else in the repository (README, code, pickles) is ignored and never fetched by a station. */
const WANTED = /^(config\.json|train_config\.json|model\.safetensors|policy_(pre|post)processor(_step_\d+_[a-z_]+)?\.(json|safetensors))$/;
const BACKBONES: Record<string, { huggingFaceId: string; revision: string }> = {
  smolvla: { huggingFaceId: "HuggingFaceTB/SmolVLM2-500M-Video-Instruct", revision: "4cde9d208e19519c36917aa170fffc7e381aa0ad" },
};

type Fetch = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;
type Sibling = { rfilename: string; size?: number; lfs?: { sha256?: string; size?: number } };
type Feature = { shape?: number[] };

export async function resolveHuggingFaceModel(input: { huggingFaceId: string; type: string; name: string }, fetchImpl: Fetch = fetch as never): Promise<CatalogModel> {
  const { huggingFaceId: id, type } = input;
  if (type === "yolo") throw new BadRequestException("YOLO_FORMAT_NOT_SUPPORTED");           // YOLO weights are .pt pickles, which can run code when loaded
  if (!(POLICY_TYPES as readonly string[]).includes(type)) throw new BadRequestException("MODEL_TYPE_NOT_SUPPORTED");
  if (!HF_ID.test(id)) throw new BadRequestException("HUGGINGFACE_ID_INVALID");
  const get = async (url: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try { return await fetchImpl(url, { signal: controller.signal, headers: { Accept: "application/json" } }); }
    catch { throw new ServiceUnavailableException("HUGGINGFACE_UNAVAILABLE"); }
    finally { clearTimeout(timer); }
  };
  const info = await get(`${HOST}/api/models/${id}?blobs=true`);
  if (info.status === 404 || info.status === 401 || info.status === 403) throw new BadRequestException("HUGGINGFACE_MODEL_NOT_FOUND");   // private or gated repositories are refused too
  if (!info.ok) throw new ServiceUnavailableException("HUGGINGFACE_UNAVAILABLE");
  const meta = (await info.json()) as { sha?: string; gated?: boolean | string; private?: boolean; cardData?: { license?: string | string[] }; tags?: string[]; siblings?: Sibling[] };
  if (meta.private || meta.gated) throw new BadRequestException("HUGGINGFACE_MODEL_NOT_FOUND");
  if (!meta.sha || !/^[0-9a-f]{40}$/.test(meta.sha)) throw new BadRequestException("HUGGINGFACE_REVISION_UNKNOWN");
  const licence = String(Array.isArray(meta.cardData?.license) ? meta.cardData?.license[0] : meta.cardData?.license ?? "").toLowerCase();
  if (!(ALLOWED_LICENSES as readonly string[]).includes(licence)) throw new BadRequestException("LICENSE_NOT_ALLOWED");
  const siblings = meta.siblings ?? [];
  const weights = siblings.find((f) => f.rfilename === "model.safetensors");
  const checkpoint = weights?.lfs?.sha256;
  if (!weights || !checkpoint || !/^[0-9a-f]{64}$/.test(checkpoint)) throw new BadRequestException("CHECKPOINT_NOT_SAFETENSORS");
  const size = weights.lfs?.size ?? weights.size ?? 0;
  if (!size || size > MAX_CHECKPOINT_BYTES) throw new BadRequestException("CHECKPOINT_TOO_LARGE");
  const config = await get(`${HOST}/${id}/resolve/${meta.sha}/config.json`);
  if (!config.ok) throw new BadRequestException("POLICY_CONFIG_MISSING");
  const raw = await config.text();
  if (raw.length > MAX_JSON_BYTES) throw new BadRequestException("POLICY_CONFIG_INVALID");
  let cfg: { type?: string; input_features?: Record<string, Feature>; output_features?: Record<string, Feature> };
  try { cfg = JSON.parse(raw); } catch { throw new BadRequestException("POLICY_CONFIG_INVALID"); }
  if (cfg.type !== type) throw new BadRequestException("MODEL_TYPE_MISMATCH");
  const state = cfg.input_features?.["observation.state"]?.shape?.[0];
  const action = cfg.output_features?.action?.shape?.[0];
  if (state !== 6 || action !== 6) throw new BadRequestException("ROBOT_NOT_COMPATIBLE");        // SO-101: five arm joints and a gripper
  const cameras = Object.keys(cfg.input_features ?? {}).filter((k) => k.startsWith("observation.images.")).map((k) => k.slice("observation.images.".length));
  if (!cameras.length) throw new BadRequestException("POLICY_CONFIG_INVALID");
  const files = siblings.map((f) => f.rfilename).filter((n) => WANTED.test(n));
  const registry: ModelRegistryInfo = { type: type as "act" | "smolvla", huggingFaceId: id, revision: meta.sha, files, cameras, stateDim: 6, actionDim: 6,
    ...(BACKBONES[type] ? { backbone: BACKBONES[type] } : {}), physicalAcceptance: "NOT_ACCEPTED", origin: "huggingface" };
  return {
    key: `hf:${id}`, name: input.name, version: meta.sha.slice(0, 8), source: `huggingface:${id}@${meta.sha}`,
    license: `${licence} (Hugging Face model card, read by the server)`, checksumSha256: checkpoint, robotType: "SO-101", runtime: `lerobot>=0.6,${type}`,
    description: `${type.toUpperCase()} policy read from Hugging Face. Compatibility checked: ${state}-value state and ${action}-value action only. Joint order, calibration and units are NOT verified.`, registry,
  };
}
