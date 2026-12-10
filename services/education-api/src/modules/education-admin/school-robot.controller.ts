import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { CurrentUser } from "../identity/auth/current-user.decorator";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { DisableSchoolRobotDto, RetireSchoolRobotDto } from "./dto/school-robot.dto";
import { SchoolRobotService } from "./school-robot.service";

@ApiTags("School robots (School Administrator)")
@ApiBearerAuth()
@UseGuards(SupabaseAuthGuard)
@Controller("education-admin/organizations/:organizationId/robots")
export class SchoolRobotController {
  constructor(private readonly robots: SchoolRobotService) {}
  @Get() list(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) organizationId: string) { return this.robots.list(user, organizationId); }
  @Post(":robotId/disable") @HttpCode(200) disable(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) organizationId: string, @Param("robotId", ParseUUIDPipe) robotId: string, @Body() dto: DisableSchoolRobotDto) { return this.robots.disable(user, organizationId, robotId, dto); }
  @Post(":robotId/reactivate") @HttpCode(200) reactivate(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) organizationId: string, @Param("robotId", ParseUUIDPipe) robotId: string) { return this.robots.reactivate(user, organizationId, robotId); }
  @Post(":robotId/retire") @HttpCode(200) retire(@CurrentUser() user: AuthenticatedUser, @Param("organizationId", ParseUUIDPipe) organizationId: string, @Param("robotId", ParseUUIDPipe) robotId: string, @Body() dto: RetireSchoolRobotDto) { return this.robots.retire(user, organizationId, robotId, dto); }
}
