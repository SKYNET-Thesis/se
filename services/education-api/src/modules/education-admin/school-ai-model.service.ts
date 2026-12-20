import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional, ServiceUnavailableException } from "@nestjs/common";
import { NotificationEvents } from "../notifications/notification-events.service";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { findCatalogModel, MODEL_CATALOG, type CatalogModel, type ModelRegistryInfo, type SupportedTask } from "./ai-model-catalog";
import { resolveHuggingFaceModel } from "./hf-model-resolver";
import { referenceApproval } from "./model-approval";
import type { DeclareModelTasksDto, DesktopModelVerificationDto, DisableSchoolAiModelDto, ImportHuggingFaceModelDto, RegisterSchoolAiModelDto, ValidateSchoolAiModelDto } from "./dto/school-ai-model.dto";

/** Dedicated permissions (staged migration AB): School Administrator holds both; Instructor holds VIEW only. */
const MANAGE = "education.ai_model.manage";
const VIEW = "education.ai_model.view";
const SELECT = `id, organization_id AS "organizationId", catalog_key AS "catalogKey", name, version, source, license, checksum_sha256 AS "checksumSha256",
  robot_type AS "robotType", runtime, status, active, validation, created_at AS "createdAt", updated_at AS "updatedAt"`;

type Row = { id: string; organizationId: string; status: string; active: boolean; robotType: string; checksumSha256: string; [k: string]: unknown };

/**
 * School Administrator management of VLA models for their own school. Registration is limited to the system catalogue; READY needs a checksum attestation
 * matching the catalogue pin; only READY can be active; a disabled or inactive model cannot be used (`assertUsable`). None of this executes a model or
 * moves a robot: it is a registry.
 */
@Injectable()
export class SchoolAiModelService {
  constructor(private readonly prisma: PrismaService, @Optional() private readonly events?: NotificationEvents) {}

  /**
   * Schema readiness (release scope AB). The registry table and both permissions must exist before any AI-model request touches the database; until the
   * release applies migration AB every call answers 503 AI_MODELS_NOT_AVAILABLE instead of a raw SQL error (500). A positive answer is cached briefly, a negative one is re-checked each time.
   */
  private schemaReadyUntil = 0;
  async schemaReady(): Promise<boolean> {
    if (Date.now() < this.schemaReadyUntil) return true;
    try {
      const [row] = await this.prisma.$queryRaw<Array<{ ready: boolean }>>`SELECT (to_regclass('public.school_ai_models') IS NOT NULL
        AND (SELECT count(*) FROM public.permissions WHERE code IN (${MANAGE}, ${VIEW})) = 2) AS ready`;
      if (row?.ready) this.schemaReadyUntil = Date.now() + 30_000;
      return Boolean(row?.ready);
    } catch { return false; }
  }
  private async requireSchema() {
    if (!(await this.schemaReady())) throw new ServiceUnavailableException({ code: "AI_MODELS_NOT_AVAILABLE", message: "AI Models are not available on this server yet (database release pending)." });
  }
  /** For the web: whether the AI Models pages may be offered. Needs a signed-in, active account; reveals nothing else. */
  async capability(user: AuthenticatedUser) { this.requireActive(user); return { available: await this.schemaReady() }; }

  catalog(user: AuthenticatedUser) {
    this.requireActive(user);
    return MODEL_CATALOG.map(({ checksumSha256: _pin, ...rest }) => rest);
  }

  async list(user: AuthenticatedUser, organizationId: string) {
    this.requireActive(user);
    const staff = this.isManager(user, organizationId);
    const viewer = user.status === "active" && user.memberships.some((m) => m.organizationId === organizationId && m.status === "active" && m.permissions.includes(VIEW));
    if (!staff && !viewer && !this.isSystem(user)) throw new NotFoundException("Organization was not found.");
    await this.requireSchema();
    const rows = await this.prisma.$queryRawUnsafe<Row[]>(`SELECT ${SELECT} FROM public.school_ai_models WHERE organization_id=$1::uuid ${staff || this.isSystem(user) ? "" : "AND active"} ORDER BY created_at DESC`, organizationId);
    return rows.map(({ checksumSha256: _c, ...r }) => (staff || this.isSystem(user) ? r : this.withoutHashes(r)));
  }

  /** A viewer (Instructor) never sees an artifact hash: not the pin, not the Hugging Face reference, not what a station reported. */
  private withoutHashes<T extends object>(row: T): T {
    const v = { ...(((row as { validation?: unknown }).validation as Record<string, unknown> | null) ?? {}) } as Record<string, unknown>;
    const registry = v.registry as Record<string, unknown> | undefined;
    if (registry) { const { reference: _r, ...rest } = registry; v.registry = rest; }
    if (v.approval) { const { referenceSha256: _p, ...rest } = v.approval as Record<string, unknown>; v.approval = rest; }
    if (v.desktopVerifications) v.desktopVerifications = Object.fromEntries(Object.entries(v.desktopVerifications as Record<string, Record<string, unknown>>).map(([k, { artifactSha256: _a, ...e }]) => [k, e]));
    return { ...row, validation: v };
  }

  async register(user: AuthenticatedUser, organizationId: string, dto: RegisterSchoolAiModelDto) {
    await this.authorize(user, organizationId);
    const entry = findCatalogModel(dto.catalogKey);
    if (!entry) throw new BadRequestException("MODEL_NOT_SUPPORTED");
    if (dto.version !== entry.version) throw new BadRequestException("MODEL_VERSION_MISMATCH");
    return this.insert(user, organizationId, entry);
  }

  /** What the server read from Hugging Face for this name/type/repository: shown to the School Administrator before anything is stored. Nothing is downloaded or saved. */
  async resolve(user: AuthenticatedUser, organizationId: string, dto: ImportHuggingFaceModelDto) {
    await this.authorize(user, organizationId);
    const { checksumSha256, ...entry } = await resolveHuggingFaceModel(dto, this.fetchHf);
    return { ...entry, checksumSha256 };   // `registry.reference` tells the commit, the Git blob id and the file SHA-256 apart
  }

  /**
   * Register a Hugging Face model by name, type and repository id. The server resolves and pins everything itself (the client supplies no metadata), so the
   * registered row is exactly what `resolve` shows: commit hash, checkpoint SHA-256, licence, tensor sizes. It still starts REGISTERED: READY needs the checksum
   * attestation from the runtime machine, and nothing is executed.
   */
  async registerFromHuggingFace(user: AuthenticatedUser, organizationId: string, dto: ImportHuggingFaceModelDto) {
    await this.authorize(user, organizationId);
    return this.insert(user, organizationId, await resolveHuggingFaceModel(dto, this.fetchHf));
  }

  /** Test seam: replaces the network read of Hugging Face. */
  fetchHf: Parameters<typeof resolveHuggingFaceModel>[1];

  private async insert(user: AuthenticatedUser, organizationId: string, entry: CatalogModel) {
    const robots = await this.prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM public.robots WHERE owner_organization_id=${organizationId}::uuid AND model_name ILIKE ${`%${entry.robotType}%`} AND status<>'retired'`;
    if (Number(robots[0]?.n ?? 0) === 0) throw new BadRequestException("NO_COMPATIBLE_ROBOT");
    const existing = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.school_ai_models WHERE organization_id=${organizationId}::uuid AND catalog_key=${entry.key} AND version=${entry.version}`;
    if (existing[0]) throw new ConflictException("MODEL_ALREADY_REGISTERED");
    const validation = JSON.stringify({ registry: entry.registry ?? null });
    const [row] = await this.prisma.$queryRaw<Row[]>`INSERT INTO public.school_ai_models(organization_id,catalog_key,name,version,source,license,checksum_sha256,robot_type,runtime,validation,registered_by,updated_by)
      VALUES(${organizationId}::uuid,${entry.key},${entry.name},${entry.version},${entry.source},${entry.license},${entry.checksumSha256},${entry.robotType},${entry.runtime},${validation}::jsonb,${user.vistaUserId}::uuid,${user.vistaUserId}::uuid)
      RETURNING id, status, active`;
    await this.audit(user, organizationId, "ai_model.registered", row!.id, { catalogKey: entry.key, origin: entry.registry?.origin ?? "catalogue", source: entry.source, revision: entry.registry?.revision ?? null, referenceSha256: entry.checksumSha256 });
    this.events?.aiModel(row!.id, "registered");
    return { id: row!.id, status: row!.status, active: row!.active };
  }

  /**
   * The Desktop's view of the school's models: only ACTIVE and READY ones, with the pins a station needs to fetch and verify a checkpoint. It needs the VIEW
   * permission (Instructor, School Administrator) and says nothing about robot control: managing or viewing models and controlling a robot are separate rights.
   * `generatedAt` and the per-model `updatedAt` let the Desktop tell a model that was disabled since its last sync.
   */
  async sync(user: AuthenticatedUser, organizationId: string) {
    this.requireActive(user);
    const member = user.memberships.some((m) => m.organizationId === organizationId && m.status === "active" && (m.permissions.includes(VIEW) || m.permissions.includes(MANAGE)));
    if (!member) throw new NotFoundException("Organization was not found.");
    await this.requireSchema();
    const rows = await this.prisma.$queryRawUnsafe<Row[]>(`SELECT ${SELECT} FROM public.school_ai_models WHERE organization_id=$1::uuid AND active AND status='READY' ORDER BY created_at DESC`, organizationId);
    const models = rows.map((r) => {
      const registry = (r.validation as { registry?: unknown } | null)?.registry ?? findCatalogModel(String(r.catalogKey))?.registry ?? null;
      return { id: r.id, catalogKey: r.catalogKey, name: r.name, version: r.version, source: r.source, license: r.license, robotType: r.robotType, runtime: r.runtime,
        checksumSha256: r.checksumSha256, registry, physicalAcceptance: "NOT_ACCEPTED", updatedAt: r.updatedAt };
    });
    return { generatedAt: new Date().toISOString(), organizationId, models };
  }

  /**
   * Checksum attestation by the School Administrator. The hash comes from the browser (computed over a file the administrator chose; the file never reaches the
   * server) or was typed in; either way it is compared with the pin the server resolved at import. The server never reads the file, so this proves the file the
   * administrator holds equals the pinned artifact, nothing about inference or a robot.
   */
  async validate(user: AuthenticatedUser, organizationId: string, id: string, dto: ValidateSchoolAiModelDto) {
    await this.authorize(user, organizationId);
    const row = await this.own(organizationId, id);
    if (row.status === "DISABLED") throw new ConflictException("MODEL_DISABLED");
    const ok = dto.artifactSha256 === row.checksumSha256;
    const method = dto.method ?? "operator-supplied-sha256-attestation";
    const validation = JSON.stringify({ checkedAt: new Date().toISOString(), method, checksumMatches: ok, ...(dto.fileName ? { fileName: dto.fileName.replace(/[^\w.\- ]/g, "_").slice(0, 120) } : {}),
      ...(dto.sizeBytes ? { sizeBytes: dto.sizeBytes } : {}), artifactVerifiedByServer: false, inferenceVerified: false });
    const status = ok ? "READY" : "FAILED";
    await this.prisma.$executeRaw`UPDATE public.school_ai_models SET status=${status}, active=CASE WHEN ${ok} THEN active ELSE false END, validation=COALESCE(validation,'{}'::jsonb) || ${validation}::jsonb, updated_by=${user.vistaUserId}::uuid, updated_at=now() WHERE id=${id}::uuid`;
    await this.audit(user, organizationId, ok ? "ai_model.validated" : "ai_model.validation_failed", id, { method, checksumMatches: ok });
    if (!ok) this.events?.aiModel(id, "activation_failed");
    return { id, status, checksumMatches: ok, method };
  }

  /**
   * A Desktop station's evidence about the checkpoint it downloaded: the commit it fetched and the SHA-256 it computed over the file on disk. The server compares
   * both with what is registered and stores the outcome per station. Three things are kept apart and none implies another: `checksum` (the bytes equal the pin),
   * `runtime` (what the station's own LeRobot said about loading the configuration; never "it can run") and `physical` (always NOT_VERIFIED here: only a recorded
   * robot run by the Owner changes that). A model whose metadata was merely fetched has no verification at all.
   */
  async reportVerification(user: AuthenticatedUser, organizationId: string, id: string, dto: DesktopModelVerificationDto) {
    this.requireActive(user);
    const member = user.memberships.some((m) => m.organizationId === organizationId && m.status === "active" && (m.permissions.includes(VIEW) || m.permissions.includes(MANAGE)));
    if (!member) throw new NotFoundException("Organization was not found.");
    await this.requireSchema();
    const row = await this.own(organizationId, id);
    if (row.status === "DISABLED") throw new ConflictException("MODEL_DISABLED");
    const robot = await this.prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM public.robots WHERE id=${dto.robotId}::uuid AND owner_organization_id=${organizationId}::uuid`;
    if (!robot[0]) throw new NotFoundException("Robot was not found.");
    const registry = (row.validation as { registry?: { revision?: string } } | null)?.registry ?? findCatalogModel(String(row.catalogKey))?.registry;
    const registeredRevision = registry?.revision ?? null;
    const checksum = registeredRevision && dto.revision !== registeredRevision ? "REVISION_MISMATCH" : dto.artifactSha256 === row.checksumSha256 ? "VERIFIED" : "CHECKSUM_MISMATCH";
    const entry = { robotId: dto.robotId, checksum, revision: dto.revision, registeredRevision, artifactSha256: dto.artifactSha256, runtime: dto.runtime, runtimeVersion: dto.runtimeVersion ?? null,
      physical: "NOT_VERIFIED", reportedAt: new Date().toISOString(), reportedBy: user.vistaUserId };
    const current = ((row.validation as { desktopVerifications?: Record<string, unknown> } | null)?.desktopVerifications) ?? {};
    const keep = Object.entries({ ...current, [dto.robotId]: entry }).sort((a, b) => String((b[1] as { reportedAt: string }).reportedAt).localeCompare(String((a[1] as { reportedAt: string }).reportedAt))).slice(0, 50);
    const patch = JSON.stringify({ desktopVerifications: Object.fromEntries(keep) });
    await this.prisma.$executeRaw`UPDATE public.school_ai_models SET validation=COALESCE(validation,'{}'::jsonb) || ${patch}::jsonb, updated_at=now() WHERE id=${id}::uuid`;
    await this.audit(user, organizationId, checksum === "VERIFIED" ? "ai_model.desktop_verified" : "ai_model.desktop_verification_failed", id, { robotId: dto.robotId, checksum, runtime: dto.runtime, revision: dto.revision });
    return { id, robotId: dto.robotId, checksum, runtime: dto.runtime, physical: "NOT_VERIFIED" as const };
  }

  /**
   * Declare what a checkpoint was trained to do (replaces the previous declaration). The station reads it with the next sync and refuses any prompt outside it, so
   * an administrator never edits a file on a robot machine. It states what the model card says: it is not a test and never marks the model physically accepted.
   * Colours are plain names (the station knows the ones its detector has); null means "any object, colour not distinguished".
   */
  async declareTasks(user: AuthenticatedUser, organizationId: string, id: string, dto: DeclareModelTasksDto) {
    await this.authorize(user, organizationId);
    const row = await this.own(organizationId, id);
    if (row.status === "DISABLED") throw new ConflictException("MODEL_DISABLED");
    const tasks: SupportedTask[] = [];
    for (const t of Array.isArray(dto.tasks) ? dto.tasks : []) {
      const task = typeof t?.task === "string" ? t.task.trim() : "";
      const objects = Array.isArray(t?.objects) ? t.objects : [];
      const destinations = Array.isArray(t?.destinations) ? t.destinations : [];
      const colours = objects.every((o) => o === null || (typeof o === "string" && /^[a-z]{3,16}$/.test(o)));
      const places = destinations.every((d) => d === "tray" || d === "box" || d === "bin");
      if (task.length < 3 || task.length > 200 || !objects.length || objects.length > 12 || !destinations.length || !colours || !places) throw new BadRequestException("MODEL_TASK_INVALID");
      tasks.push({ task, objects: [...new Set(objects)], destinations: [...new Set(destinations)] as SupportedTask["destinations"] });
    }
    const current = (row.validation as { registry?: Record<string, unknown> } | null)?.registry ?? findCatalogModel(String(row.catalogKey))?.registry;
    if (!current) throw new BadRequestException("MODEL_HAS_NO_REGISTRY");
    const registry = JSON.stringify({ registry: { ...current, supportedTasks: tasks } });
    await this.prisma.$executeRaw`UPDATE public.school_ai_models SET validation=COALESCE(validation,'{}'::jsonb) || ${registry}::jsonb, updated_by=${user.vistaUserId}::uuid, updated_at=now() WHERE id=${id}::uuid`;
    await this.audit(user, organizationId, "ai_model.tasks_declared", id, { tasks: tasks.length });
    return { id, supportedTasks: tasks };
  }

  /**
   * Approve a model for distribution to the school's stations. Two ways in, and neither says "the file is verified":
   *  - READY by file validation (the administrator's own file matched the pin; the advanced path), or
   *  - REGISTERED with a complete reference the server pinned itself (commit + file SHA-256 read from the source): approved on the reference. No file and no
   *    hash are needed from the administrator; `validation.approval` records the basis and `checksumMatches` stays unset, so the Web never shows "verified".
   * The artifact is verified by the station that downloads it (revision and SHA-256 of the file on its disk, reported through `reportVerification`).
   * A model without a trustworthy reference is NOT approved by this path: it needs the file validation.
   * The `status='READY'` column is the registry's "approved for distribution" gate (the `active` CHECK needs it); it is not a checksum verdict.
   */
  async activate(user: AuthenticatedUser, organizationId: string, id: string) {
    await this.authorize(user, organizationId);
    const row = await this.own(organizationId, id);
    if (row.status === "DISABLED") throw new ConflictException("MODEL_DISABLED");
    if (row.status === "READY") {
      await this.prisma.$executeRaw`UPDATE public.school_ai_models SET active=true, updated_by=${user.vistaUserId}::uuid, updated_at=now() WHERE id=${id}::uuid`;
      await this.audit(user, organizationId, "ai_model.activated", id, {});
      this.events?.aiModel(id, "activated");
      return { id, status: row.status, active: true, approvedOn: "file-validation" as const };
    }
    if (row.status !== "REGISTERED") throw new ConflictException("MODEL_NOT_READY");
    const registry = (row.validation as { registry?: ModelRegistryInfo } | null)?.registry ?? findCatalogModel(String(row.catalogKey))?.registry;
    const decision = referenceApproval(registry, row.checksumSha256);
    if (!decision.ok) throw new ConflictException("MODEL_REFERENCE_UNTRUSTED");
    const approval = JSON.stringify({ approval: { method: "reference-checksum", approvedAt: new Date().toISOString(), approvedBy: user.vistaUserId, revision: decision.revision, referenceSha256: decision.referenceSha256, artifactVerifiedByServer: false } });
    const done = await this.prisma.$executeRaw`UPDATE public.school_ai_models SET status='READY', active=true, validation=COALESCE(validation,'{}'::jsonb) || ${approval}::jsonb, updated_by=${user.vistaUserId}::uuid, updated_at=now() WHERE id=${id}::uuid AND status='REGISTERED'`;
    if (done !== 1) throw new ConflictException("MODEL_NOT_READY");     // the row changed between the read and the write (for example it was just disabled)
    await this.audit(user, organizationId, "ai_model.approved_on_reference", id, { revision: decision.revision, referenceSha256: decision.referenceSha256 });
    this.events?.aiModel(id, "activated");
    return { id, status: "READY", active: true, approvedOn: "reference-checksum" as const };
  }

  async disable(user: AuthenticatedUser, organizationId: string, id: string, dto: DisableSchoolAiModelDto) {
    await this.authorize(user, organizationId);
    await this.own(organizationId, id);
    await this.prisma.$executeRaw`UPDATE public.school_ai_models SET status='DISABLED', active=false, updated_by=${user.vistaUserId}::uuid, updated_at=now() WHERE id=${id}::uuid`;
    await this.audit(user, organizationId, "ai_model.disabled", id, { reason: dto.reason ?? null });
    return { id, status: "DISABLED", active: false };
  }

  /** Gate for any future inference request: only an active, READY model of the caller's own school passes. */
  async assertUsable(user: AuthenticatedUser, organizationId: string, id: string) {
    this.requireActive(user);
    const member = user.memberships.some((m) => m.organizationId === organizationId && m.status === "active" && (m.permissions.includes(MANAGE) || m.permissions.includes(VIEW)));
    if (!member) throw new NotFoundException("Organization was not found.");
    await this.requireSchema();
    const row = await this.own(organizationId, id);
    if (!row.active || row.status !== "READY") throw new ConflictException("MODEL_NOT_ACTIVE");
    return { id, status: row.status };
  }

  /**
   * Instructor prompt → proposal. There is no inference runtime configured on the server and the model's action units are not verified, so this never
   * returns an action: an unusable model is refused first (MODEL_NOT_ACTIVE), a usable one answers UNAVAILABLE with the exact reason. Nothing is queued or sent to a robot.
   */
  async propose(user: AuthenticatedUser, organizationId: string, id: string, dto: { prompt: string }) {
    await this.assertUsable(user, organizationId, id);
    if (!dto.prompt?.trim()) throw new BadRequestException("PROMPT_REQUIRED");
    return { state: "UNAVAILABLE" as const, code: "INFERENCE_RUNTIME_NOT_CONFIGURED", actionDecoding: "BLOCKED",
      message: "No inference runtime is connected to the server, and this model's action units are not verified as robot degrees. No action was produced and nothing was sent to a robot.", proposal: null };
  }

  private requireActive(user: AuthenticatedUser) { if (user.status !== "active") throw new ForbiddenException("Account is not active."); }
  private isSystem(user: AuthenticatedUser) { return user.status === "active" && user.systemRoleCodes.includes("system_admin"); }
  private isManager(user: AuthenticatedUser, organizationId: string) {
    return user.status === "active" && user.memberships.some((m) => m.organizationId === organizationId && m.status === "active" && m.permissions.includes(MANAGE));
  }
  private async authorize(user: AuthenticatedUser, organizationId: string) {
    this.requireActive(user);
    if (!this.isManager(user, organizationId)) throw new NotFoundException("Organization was not found.");
    await this.requireSchema();
  }
  private async own(organizationId: string, id: string): Promise<Row> {
    const rows = await this.prisma.$queryRawUnsafe<Row[]>(`SELECT ${SELECT} FROM public.school_ai_models WHERE id=$1::uuid AND organization_id=$2::uuid`, id, organizationId);
    if (!rows[0]) throw new NotFoundException("Model was not found.");
    return rows[0];
  }
  private audit(user: AuthenticatedUser, organizationId: string, action: string, id: string, details: object) {
    return this.prisma.$executeRaw`INSERT INTO public.audit_logs(actor_user_id,organization_id,action,target_type,target_id,details) VALUES(${user.vistaUserId}::uuid,${organizationId}::uuid,${action},'school_ai_model',${id}::uuid,${JSON.stringify(details)}::jsonb)`;
  }
}
