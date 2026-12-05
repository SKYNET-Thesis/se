import { BadRequestException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../common/database/prisma.service";
import { FeedbackEvent, IotFeedbackService, IotLifecycle, LifecycleRecord } from "./iot-feedback.service";
import { EdgeAttestationKeys, loadEdgeAttestationKeys, verifyEdgeAttestationEvent } from "./edge-attestation";
import { declaredSimulationModes } from "./execution-provenance";
import { pinnedSimulationModel, verifySimulationAttestation } from "./simulation-attestation";
import { isDeclaredPhysicalMode } from "./execution-provenance";
import { PhysicalAttestationKeys, judgePhysicalAttestation, loadPhysicalAttestationKeys, verifyPhysicalSignature } from "./physical-attestation";

export type FeedbackProcessResult = "processed" | "duplicate";

/** A permanent input/correlation failure. SQS consumers may acknowledge it safely. */
export class IotFeedbackRejectedError extends Error {}
/** A transient correlation failure. SQS must retain it for redelivery or DLQ. */
export class IotFeedbackRetryableError extends Error {}

type LifecycleRow = {
  command_id: string; robot_id: string; experiment_id: string; control_session_id: string;
  session_robot_id: string; experiment_control_session_id: string | null;
  expires_at: Date; state: IotLifecycle; last_sequence: bigint;
};

@Injectable()
export class FeedbackRepository {
  constructor(private readonly prisma: Pick<PrismaService, "$transaction">, private readonly now: () => number = () => Date.now(), private readonly transitions = new IotFeedbackService(), private readonly attestationKeys: () => EdgeAttestationKeys = () => loadEdgeAttestationKeys(), private readonly physicalKeys: () => PhysicalAttestationKeys = () => loadPhysicalAttestationKeys()) {}

  async process(input: unknown): Promise<FeedbackProcessResult> {
    const event = this.parse(input);
    if ((event as { status?: string }).status === "simulation_attestation") return this.processAttestation(event, input);
    if ((event as { status?: string }).status === "physical_attestation") return this.processPhysicalAttestation(event, input);
    if (["telemetry", "physical_telemetry"].includes(String((event as { status?: string }).status))) throw new IotFeedbackRejectedError("iot telemetry is not a command lifecycle event");
    return this.prisma.$transaction(async (tx) => {
      if (!event.commandId) throw new IotFeedbackRejectedError("iot feedback commandId is required");
      const rows = await tx.$queryRaw<LifecycleRow[]>(Prisma.sql`
        SELECT lifecycle.command_id,lifecycle.robot_id,lifecycle.experiment_id,lifecycle.control_session_id,
          session.robot_id AS session_robot_id,experiment.control_session_id AS experiment_control_session_id,
          lifecycle.expires_at,lifecycle.state,lifecycle.last_sequence
        FROM public.iot_command_lifecycles lifecycle
        JOIN public.control_sessions session ON session.id=lifecycle.control_session_id
        JOIN public.learning_experiments experiment ON experiment.id=lifecycle.experiment_id
        WHERE lifecycle.command_id=${event.commandId}::uuid FOR UPDATE`);
      const lifecycle = rows[0];
      if (!lifecycle) throw new IotFeedbackRetryableError("iot feedback command is unknown");
      if (lifecycle.robot_id !== event.robotId) throw new IotFeedbackRejectedError("iot feedback robot mismatch");
      if (lifecycle.robot_id !== lifecycle.session_robot_id || lifecycle.control_session_id !== lifecycle.experiment_control_session_id) throw new IotFeedbackRejectedError("iot feedback lifecycle targets are inconsistent");

      const inserted = await tx.$queryRaw<{ event_id: string }[]>(Prisma.sql`
        INSERT INTO public.iot_inbound_events(event_id,command_id,robot_id,kind,sequence,occurred_at,payload)
        VALUES(${event.eventId},${event.commandId}::uuid,${event.robotId}::uuid,${event.kind},${BigInt(event.sequence)},
          to_timestamp(${event.occurredAtMs}::double precision/1000),${JSON.stringify(event)}::jsonb)
        ON CONFLICT (event_id) DO NOTHING RETURNING event_id`);
      if (!inserted[0]) return "duplicate";

      const now = this.now();
      if (event.sequence <= Number(lifecycle.last_sequence)) {
        // D-04: ACK and status travel through SQS independently, so the ACK can arrive after the run already reports executing/completed.
        // That is not a stale command event: it is history that has not been recorded yet. Record it exactly once and never move the state.
        if (this.isLateAckCandidate(event, lifecycle.state)) {
          if (event.occurredAtMs > now + 60_000) throw new IotFeedbackRejectedError("iot feedback occurredAt is too far in the future");
          if (await this.recordLateAck(tx, event, lifecycle)) return "processed";
        }
        throw new IotFeedbackRejectedError("iot feedback sequence is stale");
      }
      if (event.occurredAtMs > now + 60_000) throw new IotFeedbackRejectedError("iot feedback occurredAt is too far in the future");

      const current: LifecycleRecord = { commandId: lifecycle.command_id, robotId: lifecycle.robot_id, expiresAtMs: lifecycle.expires_at.getTime(), state: lifecycle.state, sequence: Number(lifecycle.last_sequence) };
      let next: LifecycleRecord;
      try { next = this.transitions.apply(current, event, now); }
      catch (error) { throw new IotFeedbackRejectedError(error instanceof Error ? error.message : "iot feedback rejected"); }

      const mapped = this.mapState(next.state);
      await tx.$executeRaw(Prisma.sql`
        UPDATE public.iot_command_lifecycles
        SET state=${next.state},last_sequence=${BigInt(next.sequence)},
          acknowledged_at=CASE WHEN ${next.state}='acknowledged' THEN COALESCE(acknowledged_at,to_timestamp(${event.occurredAtMs}::double precision/1000)) ELSE acknowledged_at END,
          completed_at=CASE WHEN ${next.state} IN ('completed','failed','timed_out') THEN COALESCE(completed_at,to_timestamp(${event.occurredAtMs}::double precision/1000)) ELSE completed_at END,
          error_code=CASE WHEN ${next.state} IN ('failed','timed_out') THEN ${event.code ?? event.status ?? null} ELSE error_code END,
          updated_at=now()
        WHERE command_id=${lifecycle.command_id}::uuid`);
      await tx.$executeRaw(Prisma.sql`
        UPDATE public.learning_experiments SET status=${mapped.experiment},
          output_snapshot=output_snapshot || ${JSON.stringify({ iot: { commandId: event.commandId, state: next.state, lastEventId: event.eventId, lastSequence: next.sequence } })}::jsonb,
          started_at=CASE WHEN ${mapped.experiment}='running' THEN COALESCE(started_at,to_timestamp(${event.occurredAtMs}::double precision/1000)) ELSE started_at END,
          ended_at=CASE WHEN ${mapped.terminal} THEN COALESCE(ended_at,to_timestamp(${event.occurredAtMs}::double precision/1000)) ELSE ended_at END
        WHERE id=${lifecycle.experiment_id}::uuid`);
      await tx.$executeRaw(Prisma.sql`
        UPDATE public.control_sessions SET state=${mapped.session},
          ended_at=CASE WHEN ${mapped.terminal} THEN COALESCE(ended_at,to_timestamp(${event.occurredAtMs}::double precision/1000)) ELSE ended_at END
        WHERE id=${lifecycle.control_session_id}::uuid`);
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO public.learning_experiment_events(experiment_id,event_index,event_type,event_data,occurred_at)
        SELECT ${lifecycle.experiment_id}::uuid,COALESCE(MAX(event_index),-1)+1,${`iot_${event.kind}_${next.state}`},${JSON.stringify(event)}::jsonb,to_timestamp(${event.occurredAtMs}::double precision/1000)
        FROM public.learning_experiment_events WHERE experiment_id=${lifecycle.experiment_id}::uuid
        ON CONFLICT (experiment_id,event_index) DO NOTHING`);
      return "processed";
    });
  }


  /**
   * Edge-signed MuJoCo attestation. Authenticity first (no database write for a forged, unknown-key, other-robot, tampered or expired proof), then the existing server-side verdict
   * (`verifySimulationAttestation`) bound to THIS command's run and robot and the operator-pinned model. The verdict is stored exactly like the HTTP path stores it
   * (`output_snapshot.simulation`), so provenance stays decided by `classifyExecution` alone. It never changes the lifecycle state or sequence.
   */
  private async processAttestation(event: FeedbackEvent, raw: unknown): Promise<FeedbackProcessResult> {
    if (!event.commandId) throw new IotFeedbackRejectedError("iot attestation commandId is required");
    const signed = verifyEdgeAttestationEvent(raw, this.attestationKeys(), this.now());
    if (!signed.ok) throw new IotFeedbackRejectedError(`iot attestation refused: ${signed.reason}`);
    const body = raw as { runId: string; result: string };
    if (body.result !== "completed") throw new IotFeedbackRejectedError("iot attestation refused: result_not_completed");
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ robot_id: string; state: IotLifecycle; experiment_id: string; run_id: string | null; adapter_mode: string | null; existing: unknown }>>(Prisma.sql`
        SELECT lifecycle.robot_id,lifecycle.state,lifecycle.experiment_id,experiment.input_snapshot->>'runtimeRunId' AS run_id,
          experiment.input_snapshot->>'runtimeAdapterMode' AS adapter_mode,experiment.output_snapshot->'simulation' AS existing
        FROM public.iot_command_lifecycles lifecycle JOIN public.learning_experiments experiment ON experiment.id=lifecycle.experiment_id
        WHERE lifecycle.command_id=${event.commandId}::uuid FOR UPDATE OF lifecycle,experiment`);
      const row = rows[0];
      if (!row) throw new IotFeedbackRetryableError("iot attestation command is unknown");
      if (row.robot_id !== event.robotId) throw new IotFeedbackRejectedError("iot attestation robot mismatch");
      if (!row.run_id || row.run_id !== body.runId) throw new IotFeedbackRejectedError("iot attestation run mismatch");
      if (!row.adapter_mode || !declaredSimulationModes().has(row.adapter_mode) || /(fake|mock)/i.test(row.adapter_mode)) throw new IotFeedbackRejectedError("iot attestation refused: not a declared simulation run");
      if (row.state !== "executing" && row.state !== "completed") throw new IotFeedbackRetryableError("iot attestation arrived before the run was executing");   // SQS may reorder; redeliver
      const inserted = await tx.$queryRaw<{ event_id: string }[]>(Prisma.sql`
        INSERT INTO public.iot_inbound_events(event_id,command_id,robot_id,kind,sequence,occurred_at,payload)
        VALUES(${event.eventId},${event.commandId}::uuid,${event.robotId}::uuid,${event.kind},${BigInt(event.sequence)},
          to_timestamp(${event.occurredAtMs}::double precision/1000),${JSON.stringify({ ...event, attestation: undefined, signature: undefined })}::jsonb)
        ON CONFLICT (event_id) DO NOTHING RETURNING event_id`);
      if (!inserted[0]) return "duplicate";
      if (row.existing) throw new IotFeedbackRejectedError("iot attestation refused: run already attested");                                                                  // one verdict per run
      const verdict = verifySimulationAttestation(signed.attestation, { runId: row.run_id, robotId: row.robot_id, pinnedModelSha256: pinnedSimulationModel() });
      await tx.$executeRaw(Prisma.sql`
        UPDATE public.learning_experiments SET output_snapshot=output_snapshot || ${JSON.stringify({ simulation: verdict })}::jsonb WHERE id=${row.experiment_id}::uuid`);
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO public.learning_experiment_events(experiment_id,event_index,event_type,event_data,occurred_at)
        SELECT ${row.experiment_id}::uuid,COALESCE(MAX(event_index),-1)+1,${verdict.verified ? "iot_simulation_attestation_verified" : "iot_simulation_attestation_rejected"},
          ${JSON.stringify({ commandId: event.commandId, kid: signed.kid, verified: verdict.verified, reason: verdict.reason })}::jsonb,to_timestamp(${event.occurredAtMs}::double precision/1000)
        FROM public.learning_experiment_events WHERE experiment_id=${row.experiment_id}::uuid
        ON CONFLICT (experiment_id,event_index) DO NOTHING`);
      return "processed";
    });
  }

  /**
   * Edge-signed PHYSICAL attestation. Same shape as the simulation one but its own domain, keys and verdict (`output_snapshot.physical`). Authenticity first (no write for a
   * forged / unknown-key / other-robot / other-runtime / tampered / expired proof), then the command's lifecycle (must be COMPLETED: an attestation never precedes the result it
   * attests), then the content (real follower, registered device, registered calibration). A fake or mock follower, a different device or a different calibration is
   * recorded as `verified:false` and the run stays UNVERIFIED_RUNTIME.
   */
  private async processPhysicalAttestation(event: FeedbackEvent, raw: unknown): Promise<FeedbackProcessResult> {
    if (!event.commandId) throw new IotFeedbackRejectedError("iot attestation commandId is required");
    const signed = verifyPhysicalSignature(raw, this.physicalKeys(), this.now());
    if (!signed.ok) throw new IotFeedbackRejectedError(`iot physical attestation refused: ${signed.reason}`);
    const body = raw as { runId: string; result: string };
    if (body.result !== "completed") throw new IotFeedbackRejectedError("iot physical attestation refused: result_not_completed");
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ robot_id: string; state: IotLifecycle; experiment_id: string; run_id: string | null; adapter_mode: string | null; execution_mode: string; existing: unknown }>>(Prisma.sql`
        SELECT lifecycle.robot_id,lifecycle.state,lifecycle.experiment_id,experiment.input_snapshot->>'runtimeRunId' AS run_id,experiment.execution_mode,
          experiment.input_snapshot->>'runtimeAdapterMode' AS adapter_mode,experiment.output_snapshot->'physical' AS existing
        FROM public.iot_command_lifecycles lifecycle JOIN public.learning_experiments experiment ON experiment.id=lifecycle.experiment_id
        WHERE lifecycle.command_id=${event.commandId}::uuid FOR UPDATE OF lifecycle,experiment`);
      const row = rows[0];
      if (!row) throw new IotFeedbackRetryableError("iot physical attestation command is unknown");
      if (row.robot_id !== event.robotId) throw new IotFeedbackRejectedError("iot physical attestation robot mismatch");
      if (!row.run_id || row.run_id !== body.runId) throw new IotFeedbackRejectedError("iot physical attestation run mismatch");
      if (row.execution_mode !== "real_robot" || !isDeclaredPhysicalMode(row.adapter_mode)) throw new IotFeedbackRejectedError("iot physical attestation refused: not a declared physical run");
      if (row.state !== "completed") throw new IotFeedbackRetryableError("iot physical attestation arrived before the run was completed");   // SQS may reorder; redeliver
      const inserted = await tx.$queryRaw<{ event_id: string }[]>(Prisma.sql`
        INSERT INTO public.iot_inbound_events(event_id,command_id,robot_id,kind,sequence,occurred_at,payload)
        VALUES(${event.eventId},${event.commandId}::uuid,${event.robotId}::uuid,${event.kind},${BigInt(event.sequence)},
          to_timestamp(${event.occurredAtMs}::double precision/1000),${JSON.stringify({ ...event, attestation: undefined, signature: undefined })}::jsonb)
        ON CONFLICT (event_id) DO NOTHING RETURNING event_id`);
      if (!inserted[0]) return "duplicate";
      if (row.existing) throw new IotFeedbackRejectedError("iot physical attestation refused: run already attested");                                  // one verdict per run
      const verdict = judgePhysicalAttestation(signed.attestation, signed.key, { nowMs: this.now(), declaredAdapterMode: row.adapter_mode, kid: signed.kid });
      await tx.$executeRaw(Prisma.sql`
        UPDATE public.learning_experiments SET output_snapshot=output_snapshot || ${JSON.stringify({ physical: verdict })}::jsonb WHERE id=${row.experiment_id}::uuid`);
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO public.learning_experiment_events(experiment_id,event_index,event_type,event_data,occurred_at)
        SELECT ${row.experiment_id}::uuid,COALESCE(MAX(event_index),-1)+1,${verdict.verified ? "iot_physical_attestation_verified" : "iot_physical_attestation_rejected"},
          ${JSON.stringify({ commandId: event.commandId, kid: signed.kid, verified: verdict.verified, reason: verdict.reason })}::jsonb,to_timestamp(${event.occurredAtMs}::double precision/1000)
        FROM public.learning_experiment_events WHERE experiment_id=${row.experiment_id}::uuid
        ON CONFLICT (experiment_id,event_index) DO NOTHING`);
      return "processed";
    });
  }

  /** An accepted ACK for a run that is already executing, completed or failed (the ACK was emitted first but delivered last). */
  private isLateAckCandidate(event: FeedbackEvent, state: IotLifecycle): boolean {
    return event.kind === "ack" && event.status === "accepted" && (state === "executing" || state === "completed" || state === "failed");
  }

  /** Records the late ACK as history only: no lifecycle state, sequence, experiment or session change. Returns false when an ACK is already recorded. */
  private async recordLateAck(tx: Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">, event: FeedbackEvent, lifecycle: LifecycleRow): Promise<boolean> {
    const earlier = await tx.$queryRaw<{ event_id: string }[]>(Prisma.sql`
      SELECT event_id FROM public.iot_inbound_events WHERE command_id=${lifecycle.command_id}::uuid AND kind='ack' AND event_id<>${event.eventId} LIMIT 1`);
    if (earlier[0]) return false;
    await tx.$executeRaw(Prisma.sql`
      UPDATE public.iot_command_lifecycles SET acknowledged_at=COALESCE(acknowledged_at,to_timestamp(${event.occurredAtMs}::double precision/1000)),updated_at=now()
      WHERE command_id=${lifecycle.command_id}::uuid`);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO public.learning_experiment_events(experiment_id,event_index,event_type,event_data,occurred_at)
      SELECT ${lifecycle.experiment_id}::uuid,COALESCE(MAX(event_index),-1)+1,'iot_ack_acknowledged',${JSON.stringify(event)}::jsonb,to_timestamp(${event.occurredAtMs}::double precision/1000)
      FROM public.learning_experiment_events WHERE experiment_id=${lifecycle.experiment_id}::uuid
      ON CONFLICT (experiment_id,event_index) DO NOTHING`);
    return true;
  }

  private parse(value: unknown): FeedbackEvent {
    const event = value && typeof value === "object" ? value as Record<string, unknown> : null;
    if (!event || typeof event.eventId !== "string" || !event.eventId || (event.kind !== "ack" && event.kind !== "status") || typeof event.robotId !== "string" || !event.robotId || (event.commandId !== undefined && typeof event.commandId !== "string") || !Number.isSafeInteger(event.sequence) || !Number.isSafeInteger(event.occurredAtMs) || (event.status !== undefined && typeof event.status !== "string") || (event.code !== undefined && typeof event.code !== "string")) throw new IotFeedbackRejectedError("iot feedback malformed");
    return event as unknown as FeedbackEvent;
  }

  private mapState(state: IotLifecycle) {
    if (state === "executing") return { experiment: "running", session: "active", terminal: false };
    if (state === "completed") return { experiment: "succeeded", session: "completed", terminal: true };
    if (state === "failed" || state === "timed_out") return { experiment: "failed", session: "fault", terminal: true };
    return { experiment: "pending", session: "created", terminal: false };
  }
}
