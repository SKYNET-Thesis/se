import { NotificationsModule } from "../notifications/notifications.module";
import { StaffAccountController } from "./staff-account.controller";
import { StaffAccountService } from "./staff-account.service";
import { MailService } from "./mail.service";
import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { LearningModule } from "../learning/learning.module";
import { EducationAdminController } from "./education-admin.controller";
import { EducationAdminService } from "./education-admin.service";
import { SchoolProfileService } from "./school-profile.service";
import { OrganizationManagementService } from "./organization-management.service";
import { SupabaseAdminService } from "./supabase-admin.service";
import { SchoolAdminQueryService } from "./school-admin-query.service";
import { ClassroomStudentImportService } from "./classroom-student-import.service";
import { StudentProvisioningService } from "./student-provisioning.service";
import { RobotResourceController } from "./robot-resource.controller";
import { RobotResourceService } from "./robot-resource.service";
import { SchoolAiModelController } from "./school-ai-model.controller";
import { SchoolAiModelService } from "./school-ai-model.service";
import { SchoolRobotController } from "./school-robot.controller";
import { SchoolRobotService } from "./school-robot.service";
import { StudentAuthController } from "./student-auth.controller";
import { StudentAuthService } from "./student-auth.service";
import { StudentAuthHttpsGuard } from "./student-auth-https.guard";
import { StudentAuthRateLimitGuard } from "./student-auth-rate-limit.guard";

@Module({ imports: [IdentityModule, LearningModule, NotificationsModule], controllers: [EducationAdminController, RobotResourceController, SchoolRobotController, SchoolAiModelController, StudentAuthController, StaffAccountController], providers: [MailService, StaffAccountService, RobotResourceService, SchoolRobotService, SchoolAiModelService, SchoolProfileService, OrganizationManagementService, EducationAdminService, SchoolAdminQueryService, SupabaseAdminService, StudentProvisioningService, ClassroomStudentImportService, StudentAuthService, StudentAuthHttpsGuard, StudentAuthRateLimitGuard] })
export class EducationAdminModule {}
