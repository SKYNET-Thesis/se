import { NotificationsModule } from "../notifications/notifications.module";
import { Module } from "@nestjs/common";
import { DevicesModule } from "../devices/devices.module";
import { IdentityModule } from "../identity/identity.module";
import { PythonLabController, PythonLabDeviceController } from "./python-lab.controller";
import { PythonLabService } from "./python-lab.service";
import { PythonLabSubmissionService } from "./python-lab-submission.service";
import { LearningModule } from "../learning/learning.module";
import { RobotExecutionController, RobotExecutionDeviceController } from "./robot-execution.controller";
import { RobotExecutionService } from "./robot-execution.service";
import { CodingStudioController } from "./coding-studio.controller";
import { CodingStudioService } from "./coding-studio.service";

@Module({ imports: [IdentityModule, DevicesModule, LearningModule, NotificationsModule], controllers: [PythonLabController, PythonLabDeviceController, RobotExecutionController, RobotExecutionDeviceController, CodingStudioController], providers: [PythonLabService, PythonLabSubmissionService, RobotExecutionService, CodingStudioService] })
export class PythonLabModule {}
