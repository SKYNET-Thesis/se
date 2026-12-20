import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { CurrentUser } from "../identity/auth/current-user.decorator";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { DeviceAuthGuard, type DeviceRequest } from "../devices/device-auth.guard";
import { PythonLabService, type DeviceResultBody } from "./python-lab.service";
import { PythonLabSubmissionService } from "./python-lab-submission.service";

export class CreatePythonJobDto {
  @IsUUID() organizationId!: string;
  @IsOptional() @IsUUID() classroomAssignmentId?: string;
  /** A Guided Practice opened from a Lesson: the activity whose practical template this run belongs to. */
  @IsOptional() @IsUUID() activityId?: string;
  @IsString() @MaxLength(40000) source!: string;
  @IsString() @MaxLength(80) idempotencyKey!: string;
  @IsOptional() @IsUUID() classroomId?: string;
  @IsOptional() @IsString() @MaxLength(120) lessonRef?: string;
  @IsOptional() @IsString() mode?: string;
}
export class SubmitPythonJobDto {
  @IsUUID() classroomAssignmentId!: string;
  @IsOptional() @IsString() @MaxLength(5000) reflection?: string;
  /** Blockly assignments only: the serialized workspace (<= 256 KB, checked by the service). */
  @IsOptional() @IsObject() blocklyWorkspace?: Record<string, unknown>;
}
export class SimulationStatusQuery { @IsUUID() organizationId!: string; }
export class ProgressDto { @IsIn(["SIMULATING"]) state!: string; }

/** Students and instructors. Authorization lives in the service (active membership inside its validity window). */
@ApiTags("Python Lab") @ApiBearerAuth() @UseGuards(SupabaseAuthGuard) @Controller()
export class PythonLabController {
  constructor(private readonly jobs: PythonLabService, private readonly submissions: PythonLabSubmissionService) {}
  @Get("me/python-assignments") assignments(@CurrentUser() user: AuthenticatedUser) { return this.submissions.availableAssignments(user); }
  @Post("me/python-jobs/:jobId/submit") @HttpCode(200) submit(@CurrentUser() user: AuthenticatedUser, @Param("jobId", ParseUUIDPipe) id: string, @Body() dto: SubmitPythonJobDto) { return this.submissions.submit(user, id, dto); }
  @Post("me/python-jobs") create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreatePythonJobDto) { return this.jobs.create(user, dto); }
  @Get("me/python-jobs") list(@CurrentUser() user: AuthenticatedUser) { return this.jobs.listMine(user); }
  // Static route BEFORE the :jobId route, which would otherwise reject "simulation-status" as an invalid UUID.
  @Get("me/python-jobs/simulation-status") simulationStatus(@CurrentUser() user: AuthenticatedUser, @Query() query: SimulationStatusQuery) { return this.jobs.simulationStatus(user, query.organizationId); }
  @Get("me/python-jobs/:jobId") get(@CurrentUser() user: AuthenticatedUser, @Param("jobId", ParseUUIDPipe) id: string) { return this.jobs.getMine(user, id); }
  @Post("me/python-jobs/:jobId/cancel") @HttpCode(200) cancel(@CurrentUser() user: AuthenticatedUser, @Param("jobId", ParseUUIDPipe) id: string) { return this.jobs.cancel(user, id); }
  @Get("education/organizations/:organizationId/python-jobs") forOrganization(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) org: string) { return this.jobs.listForOrganization(user, org); }
}

/** The Edge device (outbound HTTPS only). Identity is the device key (vd1 token); there is no user session and no motor endpoint here. */
@ApiTags("Python Lab Edge") @Controller("devices/me/python-jobs")
export class PythonLabDeviceController {
  constructor(private readonly jobs: PythonLabService) {}
  @Post("claim") @HttpCode(200) @UseGuards(DeviceAuthGuard) async claim(@Req() req: DeviceRequest) { return { job: await this.jobs.claim(req.device) }; }
  @Post(":jobId/heartbeat") @HttpCode(200) @UseGuards(DeviceAuthGuard) heartbeat(@Req() req: DeviceRequest, @Param("jobId", ParseUUIDPipe) id: string) { return this.jobs.heartbeat(req.device, id); }
  @Post(":jobId/progress") @HttpCode(200) @UseGuards(DeviceAuthGuard) progress(@Req() req: DeviceRequest, @Param("jobId", ParseUUIDPipe) id: string, @Body() dto: ProgressDto) { return this.jobs.progress(req.device, id, dto.state); }
  @Post(":jobId/result") @HttpCode(200) @UseGuards(DeviceAuthGuard) result(@Req() req: DeviceRequest, @Param("jobId", ParseUUIDPipe) id: string, @Body() body: DeviceResultBody) { return this.jobs.result(req.device, id, body); }
}
