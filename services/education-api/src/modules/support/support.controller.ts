import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength } from "class-validator";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { CurrentUser } from "../identity/auth/current-user.decorator";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { DeviceSupportService } from "./device-support.service";
import { LearningQuestionsService } from "./learning-questions.service";

export class CreateSupportRequestDto { @IsString() @MaxLength(20) category!: string; @IsString() @MaxLength(400) title!: string; @IsString() @MaxLength(8000) description!: string }
export class MessageDto { @IsString() @MaxLength(8000) message!: string }
export class BodyDto { @IsString() @MaxLength(8000) body!: string }
export class StatusDto { @IsString() @MaxLength(20) status!: string }
export class WarrantyDto {
  @IsString() @MaxLength(20) status!: string;
  @IsOptional() @IsString() @MaxLength(400) provider?: string; @IsOptional() @IsString() @MaxLength(400) reference?: string;
  @IsOptional() @IsString() @MaxLength(10) validFrom?: string; @IsOptional() @IsString() @MaxLength(10) validUntil?: string; @IsOptional() @IsString() @MaxLength(2000) note?: string;
}
export class AskDto { @IsString() @MaxLength(400) title!: string; @IsString() @MaxLength(8000) body!: string; @IsOptional() @IsString() @MaxLength(400) lessonRef?: string }
type Paging = { page?: string; pageSize?: string; status?: string };

/** Technical support: School Admin (education.devices.manage) inside their organisation, System Administrator as support operator. Authorisation is in the service. */
@ApiTags("Device support") @ApiBearerAuth() @UseGuards(SupabaseAuthGuard) @Controller()
export class DeviceSupportController {
  constructor(private readonly support: DeviceSupportService) {}
  @Post("education/devices/:deviceId/support-requests") create(@CurrentUser() u: AuthenticatedUser, @Param("deviceId", ParseUUIDPipe) id: string, @Body() dto: CreateSupportRequestDto) { return this.support.create(u, id, dto); }
  @Get("education/devices/:deviceId/warranty") warranty(@CurrentUser() u: AuthenticatedUser, @Param("deviceId", ParseUUIDPipe) id: string) { return this.support.warranty(u, id); }
  @Put("support/devices/:deviceId/warranty") setWarranty(@CurrentUser() u: AuthenticatedUser, @Param("deviceId", ParseUUIDPipe) id: string, @Body() dto: WarrantyDto) { return this.support.setWarranty(u, id, dto); }
  @Get("education/organizations/:organizationId/support-requests") forOrg(@CurrentUser() u: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) org: string, @Query() q: Paging) { return this.support.listForOrganization(u, org, q); }
  @Get("support/requests") all(@CurrentUser() u: AuthenticatedUser, @Query() q: Paging) { return this.support.listAll(u, q); }
  @Get("support/requests/:id") get(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.support.get(u, id); }
  @Post("support/requests/:id/comments") @HttpCode(200) comment(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: MessageDto) { return this.support.comment(u, id, dto.message); }
  @Post("support/requests/:id/status") @HttpCode(200) status(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: StatusDto) { return this.support.transition(u, id, dto.status); }
  @Post("support/requests/:id/assign") @HttpCode(200) assign(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.support.assignToMe(u, id); }
}

/** Student "Ask instructor" and the instructor's answer queue. */
@ApiTags("Ask instructor") @ApiBearerAuth() @UseGuards(SupabaseAuthGuard) @Controller()
export class LearningQuestionsController {
  constructor(private readonly questions: LearningQuestionsService) {}
  @Post("me/classrooms/:classroomId/questions") ask(@CurrentUser() u: AuthenticatedUser, @Param("classroomId", ParseUUIDPipe) c: string, @Body() dto: AskDto) { return this.questions.ask(u, c, dto); }
  @Get("me/questions") mine(@CurrentUser() u: AuthenticatedUser, @Query() q: Paging) { return this.questions.listMine(u, q); }
  @Get("me/questions/:id") one(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.questions.getMine(u, id); }
  @Post("me/questions/:id/messages") @HttpCode(200) follow(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: BodyDto) { return this.questions.followUp(u, id, dto.body); }
  @Post("me/questions/:id/resolve") @HttpCode(200) resolve(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.questions.resolveMine(u, id); }
  @Get("learning/classrooms/:classroomId/questions") queue(@CurrentUser() u: AuthenticatedUser, @Param("classroomId", ParseUUIDPipe) c: string, @Query() q: Paging) { return this.questions.listForClassroom(u, c, q); }
  @Get("learning/questions/:id") instructorGet(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.questions.getForInstructor(u, id); }
  @Post("learning/questions/:id/replies") @HttpCode(200) reply(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string, @Body() dto: BodyDto) { return this.questions.reply(u, id, dto.body); }
  @Post("learning/questions/:id/resolve") @HttpCode(200) instructorResolve(@CurrentUser() u: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.questions.resolveForInstructor(u, id); }
}
