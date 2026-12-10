/**
 * System-trusted catalogue of VLA models a school may register. The catalogue is code, not data: a school cannot add an entry, upload code,
 * or point at an arbitrary URL. Each entry pins the artifact checksum the runtime must attest before the model can become READY.
 * Licence: `NOT VERIFIED` is recorded as such; it is shown to the School Administrator and must be settled by the Owner before any production use.
 */
export interface CatalogModel {
  key: string; name: string; version: string; source: string; license: string; checksumSha256: string;
  robotType: string; runtime: string; description: string;
}

export const MODEL_CATALOG: readonly CatalogModel[] = [
  {
    key: "evo1-so101", name: "Evo-1 SO-101", version: "final-40k",
    source: "huggingface:nauq-hna/evo1-final-40k",
    license: "NOT VERIFIED",
    checksumSha256: "62fe13e80743a1222c59a4099b588b5d17243b5033e78d2758383e97097bc6d5",
    robotType: "SO-101", runtime: "lerobot>=0.6,evo1",
    description: "External vision-language-action policy (LeRobot type evo1). Action units are LeRobot-normalised, not degrees; no execution path is enabled by registering it.",
  },
];

export const findCatalogModel = (key: string): CatalogModel | undefined => MODEL_CATALOG.find((m) => m.key === key);
