import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { CurrentUser } from "../identity/auth/current-user.decorator";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { DeclareModelTasksDto, DesktopModelVerificationDto, DisableSchoolAiModelDto, ImportHuggingFaceModelDto, ProposeVlaDto, RegisterSchoolAiModelDto, ValidateSchoolAiModelDto } from "./dto/school-ai-model.dto";
import { SchoolAiModelService } from "./school-ai-model.service";

@ApiTags("School AI models")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("education-admin")
export class SchoolAiModelController {
  constructor(private readonly models: SchoolAiModelService) {}
  @Get("ai-model-catalog") catalog(@CurrentUser() user: AuthenticatedUser) { return this.models.catalog(user); }
  @Get("ai-models/capability") capability(@CurrentUser() user: AuthenticatedUser) { return this.models.capability(user); }
  @Get("organizations/:organizationId/ai-models") list(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string) { return this.models.list(user, o); }
  @Post("organizations/:organizationId/ai-models") register(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string, @Body() dto: RegisterSchoolAiModelDto) { return this.models.register(user, o, dto); }
  @Get("organizations/:organizationId/ai-models/sync") sync(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string) { return this.models.sync(user, o); }
  @Post("organizations/:organizationId/ai-models/huggingface/resolve") @HttpCode(200) resolve(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string, @Body() dto: ImportHuggingFaceModelDto) { return this.models.resolve(user, o, dto); }
  @Post("organizations/:organizationId/ai-models/huggingface") registerHuggingFace(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string, @Body() dto: ImportHuggingFaceModelDto) { return this.models.registerFromHuggingFace(user, o, dto); }
  @Post("organizations/:organizationId/ai-models/:id/validate") @HttpCode(200) validate(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string, @Param("id", ParseUUIDPipe) id: string, @Body() dto: ValidateSchoolAiModelDto) { return this.models.validate(user, o, id, dto); }
  @Post("organizations/:organizationId/ai-models/:id/verifications") @HttpCode(200) verification(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string, @Param("id", ParseUUIDPipe) id: string, @Body() dto: DesktopModelVerificationDto) { return this.models.reportVerification(user, o, id, dto); }
  @Put("organizations/:organizationId/ai-models/:id/tasks") declareTasks(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string, @Param("id", ParseUUIDPipe) id: string, @Body() dto: DeclareModelTasksDto) { return this.models.declareTasks(user, o, id, dto); }
  @Post("organizations/:organizationId/ai-models/:id/activate") @HttpCode(200) activate(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string, @Param("id", ParseUUIDPipe) id: string) { return this.models.activate(user, o, id); }
  @Post("organizations/:organizationId/ai-models/:id/disable") @HttpCode(200) disable(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string, @Param("id", ParseUUIDPipe) id: string, @Body() dto: DisableSchoolAiModelDto) { return this.models.disable(user, o, id, dto); }
  @Post("organizations/:organizationId/ai-models/:id/proposals") @HttpCode(200) propose(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) o: string, @Param("id", ParseUUIDPipe) id: string, @Body() dto: ProposeVlaDto) { return this.models.propose(user, o, id, dto); }
}
