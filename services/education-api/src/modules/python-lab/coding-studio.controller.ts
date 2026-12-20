import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min } from "class-validator";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { CurrentUser } from "../identity/auth/current-user.decorator";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { CodingStudioService } from "./coding-studio.service";
import { RobotExecutionService } from "./robot-execution.service";

export class SubmitCodingStudioDto {
  @IsUUID() jobId!: string;
  /** SHA-256 of the program as it is in the editor NOW. A mismatch with the simulated program means the code changed after the simulation. */
  @IsString() @Length(64, 64) sourceSha256!: string;
  @IsUUID() classroomId!: string;
  @IsOptional() @IsUUID() instructorUserId?: string;
  @IsString() @MaxLength(120) title!: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsString() @Length(8, 80) idempotencyKey!: string;
  /** Blockly programs only: the serialized workspace (<= 256 KB, checked by the service). */
  @IsOptional() @IsObject() blocklyWorkspace?: Record<string, unknown>;
  /** Sending a corrected program: the earlier request it revises (same Student). The old approval is never reused. */
  @IsOptional() @IsUUID() previousRequestId?: string;
}
export class AssessmentDto {
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100) score?: number | null;
  @IsOptional() @IsString() @MaxLength(4000) feedback?: string | null;
}
export class FeedbackOnlyDto { @IsOptional() @IsString() @MaxLength(4000) feedback?: string | null; }
export class CodingApprovalDto { @IsUUID() robotId!: string; @IsOptional() @IsBoolean() physical?: boolean; }
export class ListQuery {
  @IsOptional() @IsString() classroomId?: string; @IsOptional() @IsString() status?: string; @IsOptional() @IsIn(["python", "blockly"]) language?: string;
  @IsOptional() @IsString() @MaxLength(80) q?: string; @IsOptional() @IsString() limit?: string; @IsOptional() @IsString() offset?: string;
}

/** Coding Studio requests: a Student's own program sent to an Instructor, outside any assignment. Authorization lives in the service (classroom membership and permission). */
@ApiTags("Coding Studio requests") @ApiBearerAuth() @UseGuards(SupabaseAuthGuard) @Controller()
export class CodingStudioController {
  constructor(private readonly requests: CodingStudioService, private readonly executions: RobotExecutionService) {}

  @Get("me/coding-studio/classrooms") classrooms(@CurrentUser() user: AuthenticatedUser) { return this.requests.eligibleClassrooms(user); }
  @Post("me/coding-studio/requests") @HttpCode(200) submit(@CurrentUser() user: AuthenticatedUser, @Body() dto: SubmitCodingStudioDto) { return this.requests.submit(user, dto); }
  @Get("me/coding-studio/requests") mine(@CurrentUser() user: AuthenticatedUser, @Query() q: ListQuery) { return this.requests.listMine(user, { limit: q.limit ? Number(q.limit) : undefined, offset: q.offset ? Number(q.offset) : undefined }); }
  @Get("me/coding-studio/requests/:id") one(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.requests.getMine(user, id); }

  @Get("coding-studio/pending-review-count") pending(@CurrentUser() user: AuthenticatedUser) { return this.requests.pendingReviewCount(user); }
  @Get("coding-studio/requests") list(@CurrentUser() user: AuthenticatedUser, @Query() q: ListQuery) { return this.requests.listForInstructor(user, { ...q, limit: q.limit ? Number(q.limit) : undefined, offset: q.offset ? Number(q.offset) : undefined }); }
  @Get("coding-studio/requests/:id") detail(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.requests.detailForInstructor(user, id); }
  @Put("coding-studio/requests/:id/assessment") save(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: AssessmentDto) { return this.requests.saveAssessment(user, id, dto); }
  @Post("coding-studio/requests/:id/publish") @HttpCode(200) publish(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: AssessmentDto) { return this.requests.publish(user, id, dto); }
  @Post("coding-studio/requests/:id/request-changes") @HttpCode(200) changes(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: FeedbackOnlyDto) { return this.requests.requestChanges(user, id, dto); }
  @Post("coding-studio/requests/:id/reject") @HttpCode(200) reject(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: FeedbackOnlyDto) { return this.requests.reject(user, id, dto); }

  // Physical approval is its own decision. The robot and the kind come from the Instructor's body and are verified by the service; nothing here accepts a source type, student or submission.
  @Get("coding-studio/requests/:id/robot-executions") executionsOf(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.executions.forCodingStudio(user, id); }
  @Get("coding-studio/requests/:id/robot-executions/eligibility") eligibility(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.executions.eligibilityCodingStudio(user, id); }
  @Post("coding-studio/requests/:id/robot-executions") @HttpCode(200) approve(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: CodingApprovalDto) { return this.executions.approveCodingStudio(user, id, dto); }
  @Post("coding-studio/requests/:id/robot-executions/reject") @HttpCode(200) rejectRobot(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: CodingApprovalDto) { return this.executions.rejectCodingStudio(user, id, dto); }
}
