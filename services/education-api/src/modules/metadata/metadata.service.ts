import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../common/database/prisma.service";
import { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { PaginationDto } from "../learning/dto/pagination.dto";
import { modelAccess, stripOwnerReferences, type ModelAccess } from "./model-access";

/**
 * Read-only provenance/catalogue APIs.  These methods deliberately do not
 * create a capture, dataset, training run, inference result, or evaluation:
 * no provider/storage/runtime has been configured for those workflows.
 */
@Injectable()
export class MetadataService {
  constructor(private readonly prisma: PrismaService) {}

  async levels() { return this.prisma.$queryRaw`SELECT id,code,title,description,ordinal FROM public.learning_levels ORDER BY ordinal`; }
  async competencies(page: PaginationDto) { return this.page(this.prisma.$queryRaw`SELECT id,code,title,description,domain,difficulty_level FROM public.learning_competencies ORDER BY code LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`, page); }
  async myCompetencies(user: AuthenticatedUser, page: PaginationDto) { return this.page(this.prisma.$queryRaw`SELECT p.id,p.competency_id,p.mastery_score,p.evidence_count,p.last_evaluated_at,p.updated_at,c.code,c.title,c.description,c.domain,c.difficulty_level FROM public.learning_competency_progress p JOIN public.learning_competencies c ON c.id=p.competency_id WHERE p.learner_user_id=${user.vistaUserId}::uuid ORDER BY c.code LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`, page); }
  async myCompetency(user: AuthenticatedUser, id: string) { return this.one(await this.prisma.$queryRaw`SELECT p.id,p.competency_id,p.mastery_score,p.evidence_count,p.last_evaluated_at,p.updated_at,c.code,c.title,c.description,c.domain,c.difficulty_level FROM public.learning_competency_progress p JOIN public.learning_competencies c ON c.id=p.competency_id WHERE p.learner_user_id=${user.vistaUserId}::uuid AND p.competency_id=${id}::uuid`, "Competency progress was not found."); }

  async offerings(user: AuthenticatedUser, page: PaginationDto) { return this.page(this.visibleOfferings(user, undefined, page), page); }
  async offering(user: AuthenticatedUser, id: string) { return this.one(await this.visibleOfferings(user, id, { page: 1, pageSize: 1 }), "Course offering was not found."); }
  async classroomCourse(user: AuthenticatedUser, classroomId: string) { return this.one(await this.prisma.$queryRaw`SELECT c.id,c.title,c.description,c.status,c.level_id,o.id AS offering_id,o.code AS offering_code,o.title AS offering_title,o.status AS offering_status FROM public.learning_classrooms cl JOIN public.learning_course_offerings o ON o.id=cl.offering_id JOIN public.learning_courses c ON c.id=o.course_id WHERE cl.id=${classroomId}::uuid AND (${this.systemAdmin(user)} OR EXISTS (SELECT 1 FROM public.learning_classroom_members cm JOIN public.memberships m ON m.id=cm.membership_id WHERE cm.classroom_id=cl.id AND cm.user_id=${user.vistaUserId}::uuid AND cm.status='active' AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND m.organization_id=cl.organization_id))`, "Classroom was not found."); }

  async challenges(user: AuthenticatedUser, page: PaginationDto) { return this.page(this.visibleChallenges(user, undefined, page).then((rows) => rows.map(publicChallenge)), page); }
  async challenge(user: AuthenticatedUser, id: string) { return publicChallenge(this.one(await this.visibleChallenges(user, id, { page: 1, pageSize: 1 }), "Challenge was not found.")); }
  async challengeObjects(user: AuthenticatedUser, id: string) { await this.challenge(user, id); return this.prisma.$queryRaw`SELECT id,challenge_id,object_key,object_type,label,properties,initial_pose,target_pose,metadata,created_at FROM public.learning_challenge_objects WHERE challenge_id=${id}::uuid ORDER BY object_key`; }
  async challengeConditions(user: AuthenticatedUser, id: string) { await this.challenge(user, id); const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>`SELECT id,challenge_id,condition_type,description,ordinal,created_at FROM public.learning_challenge_conditions WHERE challenge_id=${id}::uuid ORDER BY ordinal,id`; return rows.map(publicChallengeCondition); }

  async benchmarkTasks(page: PaginationDto) { return this.page(this.prisma.$queryRaw`SELECT id,code,name,object_type,target_container,instruction_template,pass_criterion,metadata FROM public.benchmark_tasks WHERE active=true ORDER BY code LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`, page); }
  async benchmarkTask(id: string) { return this.one(await this.prisma.$queryRaw`SELECT id,code,name,object_type,target_container,instruction_template,pass_criterion,metadata FROM public.benchmark_tasks WHERE id=${id}::uuid AND active=true`, "Benchmark task was not found."); }

  async demonstrations(user: AuthenticatedUser, page: PaginationDto) { return this.page(this.prisma.$queryRaw`SELECT d.id,d.organization_id,d.benchmark_task_id,d.source,d.instruction,d.outcome,d.started_at,d.ended_at,d.frame_count,d.provenance,d.metrics,d.created_at,b.code AS benchmark_task_code,b.name AS benchmark_task_name FROM public.demonstration_episodes d JOIN public.benchmark_tasks b ON b.id=d.benchmark_task_id WHERE d.recorded_by=${user.vistaUserId}::uuid ORDER BY d.created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`, page); }
  async demonstration(user: AuthenticatedUser, id: string) { return this.ownedDemo(user, id); }
  async demonstrationSegments(user: AuthenticatedUser, id: string) { await this.ownedDemo(user, id); return this.prisma.$queryRaw`SELECT id,demonstration_episode_id,segment_index,start_ms,end_ms,semantic_action,arm_side,object_label,segment_data,created_at FROM public.learning_demonstration_segments WHERE demonstration_episode_id=${id}::uuid ORDER BY segment_index`; }
  async demonstrationAnnotations(user: AuthenticatedUser, id: string) { await this.ownedDemo(user, id); return this.prisma.$queryRaw`SELECT id,demonstration_episode_id,author_user_id,start_ms,end_ms,label,notes,created_at FROM public.learning_demonstration_annotations WHERE demonstration_episode_id=${id}::uuid ORDER BY start_ms,id`; }
  async demonstrationObservationConfiguration(user: AuthenticatedUser, id: string) { const demo = await this.ownedDemo(user, id); if (!demo.observation_configuration_id) throw new NotFoundException("Observation configuration was not found."); return this.one(await this.prisma.$queryRaw`SELECT id,name,version,camera_sources,robot_observation,arm_mapping,active,created_at FROM public.observation_configurations WHERE id=${demo.observation_configuration_id}::uuid`, "Observation configuration was not found."); }
  async demonstrationDatasets(user: AuthenticatedUser, id: string) { await this.ownedDemo(user, id); return this.prisma.$queryRaw`SELECT dv.id,dv.name,dv.version,dv.is_frozen,de.split,dv.created_at FROM public.dataset_episodes de JOIN public.dataset_versions dv ON dv.id=de.dataset_version_id WHERE de.demonstration_episode_id=${id}::uuid AND dv.created_by=${user.vistaUserId}::uuid ORDER BY dv.created_at DESC`; }

  async datasetVersions(user: AuthenticatedUser, page: PaginationDto) { return this.page(this.prisma.$queryRaw`SELECT id,organization_id,name,version,split_definition,huggingface_repo,huggingface_revision,provenance,is_frozen,created_at FROM public.dataset_versions WHERE created_by=${user.vistaUserId}::uuid ORDER BY created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`, page); }
  async datasetVersion(user: AuthenticatedUser, id: string) { return this.ownedDataset(user, id); }
  async datasetEpisodes(user: AuthenticatedUser, id: string) { await this.ownedDataset(user, id); return this.prisma.$queryRaw`SELECT de.split,d.id AS demonstration_id,d.benchmark_task_id,d.source,d.instruction,d.outcome,d.started_at,d.ended_at,d.frame_count,d.provenance,d.metrics,d.created_at FROM public.dataset_episodes de JOIN public.demonstration_episodes d ON d.id=de.demonstration_episode_id WHERE de.dataset_version_id=${id}::uuid ORDER BY de.split,d.created_at`; }
  async datasetSummary(user: AuthenticatedUser, id: string) { await this.ownedDataset(user, id); return this.one(await this.prisma.$queryRaw`SELECT dv.id,dv.name,dv.version,dv.is_frozen,COUNT(de.demonstration_episode_id)::int AS episode_count,COALESCE(json_object_agg(de.split,counts.count) FILTER (WHERE de.split IS NOT NULL),'{}'::json) AS split_counts FROM public.dataset_versions dv LEFT JOIN public.dataset_episodes de ON de.dataset_version_id=dv.id LEFT JOIN (SELECT dataset_version_id,split,COUNT(*)::int AS count FROM public.dataset_episodes GROUP BY dataset_version_id,split) counts ON counts.dataset_version_id=de.dataset_version_id AND counts.split=de.split WHERE dv.id=${id}::uuid GROUP BY dv.id`, "Dataset version was not found."); }
  async datasetEpisode(user: AuthenticatedUser, datasetId: string, episodeId: string) { await this.ownedDataset(user, datasetId); return this.one(await this.prisma.$queryRaw`SELECT de.dataset_version_id,de.split,d.id,d.benchmark_task_id,d.source,d.instruction,d.outcome,d.started_at,d.ended_at,d.frame_count,d.provenance,d.metrics,d.created_at FROM public.dataset_episodes de JOIN public.demonstration_episodes d ON d.id=de.demonstration_episode_id WHERE de.dataset_version_id=${datasetId}::uuid AND d.id=${episodeId}::uuid`, "Dataset episode was not found."); }
  async datasetTrainingRuns(user: AuthenticatedUser, datasetId: string) { await this.ownedDataset(user, datasetId); return this.prisma.$queryRaw`SELECT id,dataset_version_id,policy_name,status,configuration,compute_source,metrics,started_at,ended_at,created_at FROM public.training_runs WHERE dataset_version_id=${datasetId}::uuid AND requested_by=${user.vistaUserId}::uuid ORDER BY created_at DESC`; }

  async trainingRuns(user: AuthenticatedUser, page: PaginationDto) { return this.page(this.prisma.$queryRaw`SELECT tr.id,tr.dataset_version_id,tr.policy_name,tr.status,tr.configuration,tr.compute_source,tr.metrics,tr.started_at,tr.ended_at,tr.created_at,d.name AS dataset_name,d.version AS dataset_version FROM public.training_runs tr JOIN public.dataset_versions d ON d.id=tr.dataset_version_id WHERE tr.requested_by=${user.vistaUserId}::uuid ORDER BY tr.created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`, page); }
  async trainingRun(user: AuthenticatedUser, id: string) { return this.ownedTrainingRun(user, id); }
  async trainingCheckpoints(user: AuthenticatedUser, id: string) { await this.ownedTrainingRun(user, id); return this.prisma.$queryRaw`SELECT id,ai_model_id,training_run_id,version,step,huggingface_repo,huggingface_revision,metrics,created_at FROM public.model_checkpoints WHERE training_run_id=${id}::uuid ORDER BY created_at`; }
  async trainingCheckpoint(user: AuthenticatedUser, trainingRunId: string, checkpointId: string) { await this.ownedTrainingRun(user, trainingRunId); return this.one(await this.prisma.$queryRaw`SELECT id,ai_model_id,training_run_id,version,step,huggingface_repo,huggingface_revision,metrics,created_at FROM public.model_checkpoints WHERE training_run_id=${trainingRunId}::uuid AND id=${checkpointId}::uuid`, "Training checkpoint was not found."); }
  async trainingMetrics(user: AuthenticatedUser, trainingRunId: string) { const row = await this.ownedTrainingRun(user, trainingRunId); return { id: row.id, status: row.status, metrics: row.metrics, startedAt: row.started_at, endedAt: row.ended_at }; }
  async trainingDataset(user: AuthenticatedUser, trainingRunId: string) { const row = await this.ownedTrainingRun(user, trainingRunId); return this.ownedDataset(user, row.dataset_version_id); }

  async models(user: AuthenticatedUser, page: PaginationDto) {
    const access = this.modelAccessOrThrow(user);
    const rows = (await this.visibleModels(user, undefined, page, access === "public")) as Array<Record<string, unknown>>;
    return this.page(Promise.resolve(access === "public" ? rows.map(stripOwnerReferences) : rows), page);
  }
  async model(user: AuthenticatedUser, id: string) {
    const access = this.modelAccessOrThrow(user);
    const row = this.one(await this.visibleModels(user, id, { page: 1, pageSize: 1 }, access === "public"), "AI model was not found.");
    return access === "public" ? stripOwnerReferences(row) : row;
  }
  async modelCheckpoints(user: AuthenticatedUser, id: string) { await this.model(user, id); return this.prisma.$queryRaw`SELECT id,ai_model_id,training_run_id,version,step,huggingface_repo,huggingface_revision,metrics,created_at FROM public.model_checkpoints WHERE ai_model_id=${id}::uuid ORDER BY created_at DESC`; }
  async checkpoint(user: AuthenticatedUser, id: string) { const publicOnly = this.modelAccessOrThrow(user) === "public"; return this.one(await this.prisma.$queryRaw`SELECT mc.id,mc.ai_model_id,mc.training_run_id,mc.version,mc.step,mc.huggingface_repo,mc.huggingface_revision,mc.metrics,mc.created_at FROM public.model_checkpoints mc JOIN public.ai_models a ON a.id=mc.ai_model_id WHERE mc.id=${id}::uuid AND (${publicOnly}::boolean IS FALSE OR a.visibility='public') AND (${this.systemAdmin(user)} OR a.visibility='public' OR a.owner_user_id=${user.vistaUserId}::uuid OR EXISTS (SELECT 1 FROM public.user_assignments ua JOIN public.memberships m ON m.id=ua.membership_id AND m.organization_id=ua.organization_id WHERE ua.entitlement_id IN (SELECT oe.id FROM public.org_entitlements oe WHERE oe.ai_model_id=a.id AND oe.organization_id=m.organization_id) AND ua.revoked_at IS NULL AND m.user_id=${user.vistaUserId}::uuid AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())))`, "Model checkpoint was not found."); }
  async checkpointModel(user: AuthenticatedUser, id: string) { const checkpoint = await this.checkpoint(user, id); return this.model(user, checkpoint.ai_model_id); }
  /**
   * Training-data lineage of a visible checkpoint: the dataset version its training run used, as name, version, source and frozen state only.
   * No provenance blob, split, organization or creator is returned. A public-only reader sees it only for frozen (released) dataset versions.
   */
  async checkpointTrainingData(user: AuthenticatedUser, id: string) {
    const checkpoint = await this.checkpoint(user, id);
    const publicOnly = this.modelAccessOrThrow(user) === "public";
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT d.name,d.version,d.huggingface_repo,d.huggingface_revision,d.is_frozen,d.created_at
      FROM public.training_runs tr JOIN public.dataset_versions d ON d.id=tr.dataset_version_id
      WHERE tr.id=${checkpoint.training_run_id ?? null}::uuid AND (${publicOnly}::boolean IS FALSE OR d.is_frozen)`;
    return this.one(rows, "Training data is not available for this version.");
  }

  async evaluationRuns(user: AuthenticatedUser, page: PaginationDto) { return this.page(this.prisma.$queryRaw`SELECT id,model_checkpoint_id,benchmark_task_id,simulation_scenario_id,target_mode,status,outcome,trial_count,success_count,metrics,started_at,ended_at,created_at FROM public.evaluation_runs WHERE requested_by=${user.vistaUserId}::uuid ORDER BY created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`, page); }
  async evaluationRun(user: AuthenticatedUser, id: string) { return this.ownedEvaluation(user, id); }
  async evaluationMetrics(user: AuthenticatedUser, id: string) { const row = await this.ownedEvaluation(user, id); return { id: row.id, status: row.status, outcome: row.outcome, trialCount: row.trial_count, successCount: row.success_count, metrics: row.metrics }; }
  async evaluationBenchmark(user: AuthenticatedUser, id: string) { const row = await this.ownedEvaluation(user, id); return this.one(await this.prisma.$queryRaw`SELECT id,code,name,object_type,target_container,instruction_template,pass_criterion,metadata FROM public.benchmark_tasks WHERE id=${row.benchmark_task_id}::uuid`, "Benchmark task was not found."); }
  async evaluationCheckpoint(user: AuthenticatedUser, id: string) { const row = await this.ownedEvaluation(user, id); return this.checkpoint(user, row.model_checkpoint_id); }

  async vlaInteractions(user: AuthenticatedUser, experimentId: string) { await this.ownedExperiment(user, experimentId); return this.prisma.$queryRaw`SELECT id,experiment_id,learner_user_id,language_instruction,observation_snapshot,perceived_entities,generated_plan,proposed_actions,confidence,safety_validation,execution_authorized,execution_result,created_at FROM public.learning_vla_interactions WHERE experiment_id=${experimentId}::uuid AND learner_user_id=${user.vistaUserId}::uuid ORDER BY created_at`; }
  async vlaInteraction(user: AuthenticatedUser, id: string) { return this.one(await this.prisma.$queryRaw`SELECT i.id,i.experiment_id,i.learner_user_id,i.language_instruction,i.observation_snapshot,i.perceived_entities,i.generated_plan,i.proposed_actions,i.confidence,i.safety_validation,i.execution_authorized,i.execution_result,i.created_at FROM public.learning_vla_interactions i JOIN public.learning_experiments e ON e.id=i.experiment_id WHERE i.id=${id}::uuid AND e.learner_user_id=${user.vistaUserId}::uuid AND i.learner_user_id=${user.vistaUserId}::uuid`, "VLA interaction was not found."); }
  async vlaActionSteps(user: AuthenticatedUser, id: string) { await this.vlaInteraction(user, id); return this.prisma.$queryRaw`SELECT id,interaction_id,step_index,arm_side,action_type,action_parameters,reasoning_summary,validation_status,execution_status,result,created_at FROM public.learning_vla_action_steps WHERE interaction_id=${id}::uuid ORDER BY step_index`; }
  async vlaSummary(user: AuthenticatedUser, id: string) { const row = await this.vlaInteraction(user, id); return { id: row.id, experimentId: row.experiment_id, createdAt: row.created_at, executionAuthorized: row.execution_authorized, actionStepCount: (await this.prisma.$queryRaw<{count:number}[]>`SELECT COUNT(*)::int AS count FROM public.learning_vla_action_steps WHERE interaction_id=${id}::uuid`)[0]?.count ?? 0 }; }
  async vlaExperiment(user: AuthenticatedUser, id: string) { const row = await this.vlaInteraction(user, id); return this.ownedExperiment(user, row.experiment_id); }

  private async visibleOfferings(user: AuthenticatedUser, id: string | undefined, page: PaginationDto) { return this.prisma.$queryRaw`SELECT DISTINCT o.id,o.course_id,o.organization_id,o.code,o.title,o.academic_term,o.academic_year,o.start_at,o.end_at,o.enrollment_open_at,o.enrollment_close_at,o.max_students,o.status,o.created_at,o.updated_at,c.title AS course_title FROM public.learning_course_offerings o JOIN public.learning_courses c ON c.id=o.course_id LEFT JOIN public.learning_classrooms cl ON cl.offering_id=o.id LEFT JOIN public.learning_classroom_members cm ON cm.classroom_id=cl.id AND cm.user_id=${user.vistaUserId}::uuid AND cm.status='active' LEFT JOIN public.memberships m ON m.id=cm.membership_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND m.organization_id=cl.organization_id LEFT JOIN public.learning_enrollments e ON e.offering_id=o.id AND e.learner_user_id=${user.vistaUserId}::uuid AND e.status='active' WHERE (${id ?? null}::uuid IS NULL OR o.id=${id ?? null}::uuid) AND (${this.systemAdmin(user)} OR m.id IS NOT NULL OR e.id IS NOT NULL) ORDER BY o.created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`; }
  private async visibleChallenges(user: AuthenticatedUser, id: string | undefined, page: PaginationDto) { return this.prisma.$queryRaw<Record<string, unknown>[]>`SELECT DISTINCT ch.id,ch.title,ch.description,ch.tabletop_config,ch.permitted_modes,ch.status,ch.created_at,ch.updated_at FROM public.learning_challenges ch JOIN public.learning_assignments a ON a.challenge_id=ch.id JOIN public.learning_classroom_assignments ca ON ca.assignment_id=a.id JOIN public.learning_classrooms cl ON cl.id=ca.classroom_id LEFT JOIN public.learning_classroom_members cm ON cm.classroom_id=cl.id AND cm.user_id=${user.vistaUserId}::uuid AND cm.status='active' LEFT JOIN public.memberships m ON m.id=cm.membership_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND m.organization_id=cl.organization_id WHERE (${id ?? null}::uuid IS NULL OR ch.id=${id ?? null}::uuid) AND (${this.systemAdmin(user)} OR m.id IS NOT NULL) AND (ch.status='published' OR ${this.systemAdmin(user)} OR cm.classroom_role IN ('teacher','teaching_assistant')) ORDER BY ch.created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`; }
  private async visibleModels(user: AuthenticatedUser, id: string | undefined, page: PaginationDto, publicOnly = false) { return this.prisma.$queryRaw`SELECT DISTINCT a.id,a.name,a.description,a.owner_type,a.owner_organization_id,a.owner_user_id,a.visibility,a.status,a.created_at,a.updated_at FROM public.ai_models a WHERE (${id ?? null}::uuid IS NULL OR a.id=${id ?? null}::uuid) AND (${publicOnly}::boolean IS FALSE OR a.visibility='public') AND (${this.systemAdmin(user)} OR a.visibility='public' OR a.owner_user_id=${user.vistaUserId}::uuid OR EXISTS (SELECT 1 FROM public.org_entitlements oe JOIN public.user_assignments ua ON ua.entitlement_id=oe.id AND ua.organization_id=oe.organization_id JOIN public.memberships m ON m.id=ua.membership_id AND m.organization_id=ua.organization_id WHERE oe.ai_model_id=a.id AND ua.revoked_at IS NULL AND m.user_id=${user.vistaUserId}::uuid AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()))) ORDER BY a.created_at DESC LIMIT ${page.pageSize} OFFSET ${(page.page - 1) * page.pageSize}`; }
  private async ownedDemo(user: AuthenticatedUser, id: string) { return this.one(await this.prisma.$queryRaw`SELECT d.id,d.organization_id,d.benchmark_task_id,d.observation_configuration_id,d.source,d.instruction,d.outcome,d.started_at,d.ended_at,d.frame_count,d.provenance,d.metrics,d.created_at,b.code AS benchmark_task_code,b.name AS benchmark_task_name FROM public.demonstration_episodes d JOIN public.benchmark_tasks b ON b.id=d.benchmark_task_id WHERE d.id=${id}::uuid AND d.recorded_by=${user.vistaUserId}::uuid`, "Demonstration was not found."); }
  private async ownedDataset(user: AuthenticatedUser, id: string) { return this.one(await this.prisma.$queryRaw`SELECT id,organization_id,name,version,split_definition,huggingface_repo,huggingface_revision,provenance,is_frozen,created_at FROM public.dataset_versions WHERE id=${id}::uuid AND created_by=${user.vistaUserId}::uuid`, "Dataset version was not found."); }
  private async ownedTrainingRun(user: AuthenticatedUser, id: string) { return this.one(await this.prisma.$queryRaw`SELECT tr.id,tr.dataset_version_id,tr.policy_name,tr.status,tr.configuration,tr.compute_source,tr.metrics,tr.started_at,tr.ended_at,tr.created_at,d.name AS dataset_name,d.version AS dataset_version FROM public.training_runs tr JOIN public.dataset_versions d ON d.id=tr.dataset_version_id WHERE tr.id=${id}::uuid AND tr.requested_by=${user.vistaUserId}::uuid`, "Training run was not found."); }
  private async ownedEvaluation(user: AuthenticatedUser, id: string): Promise<any> { return this.one(await this.prisma.$queryRaw`SELECT id,model_checkpoint_id,benchmark_task_id,simulation_scenario_id,target_mode,status,outcome,trial_count,success_count,metrics,started_at,ended_at,created_at FROM public.evaluation_runs WHERE id=${id}::uuid AND requested_by=${user.vistaUserId}::uuid`, "Evaluation run was not found."); }
  private async ownedExperiment(user: AuthenticatedUser, id: string) { this.requireExperimentCapability(user); return this.one(await this.prisma.$queryRaw`SELECT id FROM public.learning_experiments WHERE id=${id}::uuid AND learner_user_id=${user.vistaUserId}::uuid`, "Experiment was not found."); }
  /** Read access to the registry: full, public-only, or none (reported as a missing model so existence is not disclosed). */
  private modelAccessOrThrow(user: AuthenticatedUser): ModelAccess { const access = modelAccess(user); if (access === "none") throw new NotFoundException("AI model was not found."); return access; }
  private requireExperimentCapability(user: AuthenticatedUser) { if (!user.systemPermissions.includes("learning.experiment.execute") && !user.memberships.some((m) => m.status === "active" && m.permissions.includes("learning.experiment.execute"))) throw new NotFoundException("Experiment was not found."); }
  private systemAdmin(user: AuthenticatedUser) { return user.systemPermissions.includes("org.manage"); }
  private async page<T>(promise: Promise<T>, page: PaginationDto) { return { items: await promise, page: page.page, pageSize: page.pageSize }; }
  // Raw SQL has intentionally narrow projections per endpoint. Prisma exposes
  // untyped raw rows, so the HTTP boundary returns the selected row unchanged.
  private one(rows: any, message: string): any { if (!rows[0]) throw new NotFoundException(message); return rows[0]; }
}

function publicChallenge(row: Record<string, unknown>) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    tabletop_config: row.tabletop_config,
    permitted_modes: row.permitted_modes,
    status: row.status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function publicChallengeCondition(row: Record<string, unknown>) {
  return {
    id: row.id,
    challenge_id: row.challenge_id,
    condition_type: row.condition_type,
    description: row.description,
    ordinal: row.ordinal,
    created_at: row.created_at,
  };
}
