import { Module } from "@nestjs/common";
import { IdentityModule } from "../identity/identity.module";
import { NotificationSweeper } from "./notification-sweeper.service";
import { NotificationEvents } from "./notification-events.service";
import { NotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";

@Module({ imports: [IdentityModule], controllers: [NotificationsController], providers: [NotificationsService, NotificationEvents, NotificationSweeper], exports: [NotificationsService, NotificationEvents] })
export class NotificationsModule {}
