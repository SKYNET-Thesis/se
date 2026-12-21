import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from "class-validator";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { CurrentUser } from "../identity/auth/current-user.decorator";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { DeviceAuthGuard, type DeviceRequest } from "../devices/device-auth.guard";
import { OperatorTokenGuard } from "./operator-token.guard";
import { RobotExecutionService } from "./robot-execution.service";

export class ApproveExecutionDto { @IsUUID() robotId!: string; /** A REAL robot run. Refused unless the server enables physical execution; absent = fake follower. */ @IsOptional() @IsBoolean() physical?: boolean; }
export class RerunGrantDto { @IsBoolean() allowed!: boolean; }
export class ExecutionResultDto {
  @IsString() @MaxLength(20) state!: string;
  @IsOptional() @IsString() @MaxLength(80) code?: string | null;
  @IsOptional() @IsInt() @Min(0) stepsDone?: number;
  @IsString() @MaxLength(20) engine!: string;
  @IsBoolean() physical!: boolean;
}

@ApiTags("Robot execution (WF-03)") @ApiBearerAuth() @UseGuards(SupabaseAuthGuard) @Controller()
export class RobotExecutionController {
  constructor(private readonly executions: RobotExecutionService) {}
  @Post("submissions/:submissionId/robot-executions") approve(@CurrentUser() user: AuthenticatedUser, @Param("submissionId", ParseUUIDPipe) id: string, @Body() dto: ApproveExecutionDto) { return this.executions.approve(user, id, dto); }
  @Post("submissions/:submissionId/robot-executions/reject") @HttpCode(200) reject(@CurrentUser() user: AuthenticatedUser, @Param("submissionId", ParseUUIDPipe) id: string, @Body() dto: ApproveExecutionDto) { return this.executions.reject(user, id, dto); }
  @Get("submissions/:submissionId/robot-executions") forSubmission(@CurrentUser() user: AuthenticatedUser, @Param("submissionId", ParseUUIDPipe) id: string) { return this.executions.forSubmission(user, id); }
  @Get("submissions/:submissionId/robot-executions/eligibility") eligibility(@CurrentUser() user: AuthenticatedUser, @Param("submissionId", ParseUUIDPipe) id: string) { return this.executions.eligibility(user, id); }
  @Get("robot-execution-capabilities") capabilities() { return this.executions.capabilities(); }
  @Get("me/robot-executions") mine(@CurrentUser() user: AuthenticatedUser) { return this.executions.mine(user); }
  @Post("robot-executions/:id/rerun-grant") @HttpCode(200) rerunGrant(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: RerunGrantDto) { return this.executions.setRerunGrant(user, id, dto.allowed); }
  @Post("robot-executions/:id/stop") @HttpCode(200) stop(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.executions.stop(user, id); }
}

/** The Edge device (outbound HTTPS, vd1 key). No motor endpoint: the device only reads approved plans and reports. */
@ApiTags("Robot execution Edge") @Controller("devices/me/robot-executions")
export class RobotExecutionDeviceController {
  constructor(private readonly executions: RobotExecutionService) {}
  @Get() @UseGuards(DeviceAuthGuard) pending(@Req() req: DeviceRequest, @Query() q: { limit?: string; cursor?: string; classroomId?: string; labSessionId?: string; q?: string; sources?: string }) { return this.executions.queue(req.device, { ...q, limit: q.limit ? Number(q.limit) : undefined }); }
  /** Read only: everything approved in the open Lab Session(s) of this device's robot, in any state. Needs the device AND a signed-in Operator of its school. */
  @Get("lab-session") @UseGuards(DeviceAuthGuard, OperatorTokenGuard) labSession(@Req() req: DeviceRequest, @CurrentUser() user: AuthenticatedUser, @Query("sources") sources?: string) { return this.executions.labSession(req.device, user, sources); }
  /** Read only: ended executions of this device's robot, limited to the classrooms the Operator manages. Outlives the Lab Session. */
  @Get("history") @UseGuards(DeviceAuthGuard, OperatorTokenGuard) history(@Req() req: DeviceRequest, @CurrentUser() user: AuthenticatedUser, @Query("sources") sources?: string) { return this.executions.history(req.device, user, sources); }
  /** Queues one more run of a program the Instructor allowed to run again. Needs the device AND a signed-in Operator. Starts nothing. */
  @Post(":id/rerun") @HttpCode(200) @UseGuards(DeviceAuthGuard, OperatorTokenGuard) rerun(@Req() req: DeviceRequest, @CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.executions.rerun(req.device, user, id); }
  @Post(":id/claim") @HttpCode(200) @UseGuards(DeviceAuthGuard) claim(@Req() req: DeviceRequest, @Param("id", ParseUUIDPipe) id: string) { return this.executions.claim(req.device, id); }
  @Post(":id/heartbeat") @HttpCode(200) @UseGuards(DeviceAuthGuard) heartbeat(@Req() req: DeviceRequest, @Param("id", ParseUUIDPipe) id: string) { return this.executions.heartbeat(req.device, id); }
  @Post(":id/result") @HttpCode(200) @UseGuards(DeviceAuthGuard) result(@Req() req: DeviceRequest, @Param("id", ParseUUIDPipe) id: string, @Body() body: ExecutionResultDto) { return this.executions.result(req.device, id, body); }
}
