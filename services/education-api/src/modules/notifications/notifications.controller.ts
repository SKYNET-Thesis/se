import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { CurrentUser } from "../identity/auth/current-user.decorator";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";
import { NotificationsService } from "./notifications.service";

export class ListNotificationsQuery {
  @IsOptional() @Transform(({ value }) => (value === undefined ? undefined : Number(value))) @IsInt() @Min(1) @Max(50) limit?: number;
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
  @IsOptional() @Transform(({ value }) => value === true || value === "true" || value === "1") @IsBoolean() unread?: boolean;
}

/** The signed-in person's own notifications. There is no way to name another recipient: the user id always comes from the token. */
@ApiTags("Notifications") @ApiBearerAuth() @UseGuards(SupabaseAuthGuard) @Controller("me/notifications")
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}
  @Get() list(@CurrentUser() user: AuthenticatedUser, @Query() query: ListNotificationsQuery) { return this.notifications.list(user, query); }
  @Get("unread-count") unread(@CurrentUser() user: AuthenticatedUser) { return this.notifications.unreadCount(user); }
  @Post("read-all") @HttpCode(200) readAll(@CurrentUser() user: AuthenticatedUser) { return this.notifications.markAllRead(user); }
  @Post(":id/read") @HttpCode(200) read(@CurrentUser() user: AuthenticatedUser, @Param("id", ParseUUIDPipe) id: string) { return this.notifications.markRead(user, id); }
}
