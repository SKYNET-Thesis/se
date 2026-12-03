import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { LearningModule } from "../learning/learning.module";
import { DeviceSupportService } from "./device-support.service";
import { LearningQuestionsService } from "./learning-questions.service";
import { DeviceSupportController, LearningQuestionsController } from "./support.controller";

@Module({ imports: [IdentityModule, LearningModule], controllers: [DeviceSupportController, LearningQuestionsController], providers: [DeviceSupportService, LearningQuestionsService] })
export class SupportModule {}
