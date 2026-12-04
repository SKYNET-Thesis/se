import { Module } from "@nestjs/common";
import { DevicesModule } from "../devices/devices.module";
import { IdentityModule } from "../identity/identity.module";
import { PythonLabController, PythonLabDeviceController } from "./python-lab.controller";
import { PythonLabService } from "./python-lab.service";
import { PythonLabSubmissionService } from "./python-lab-submission.service";
import { LearningModule } from "../learning/learning.module";

@Module({ imports: [IdentityModule, DevicesModule, LearningModule], controllers: [PythonLabController, PythonLabDeviceController], providers: [PythonLabService, PythonLabSubmissionService] })
export class PythonLabModule {}
