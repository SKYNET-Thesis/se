import { ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { PrismaService } from "../../common/database/prisma.service";
import type { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { SupabaseAuthGuard } from "../identity/auth/supabase-auth.guard";

/**
 * For a route the station calls on behalf of the person at it: `Authorization` carries the DEVICE key (DeviceAuthGuard), `X-Operator-Token` the Operator's
 * Supabase access token. The token is verified exactly like any user request (same guard), and becomes `request.user`.
 */
@Injectable()
export class OperatorTokenGuard extends SupabaseAuthGuard {
  constructor(config: ConfigService, prisma: PrismaService, reflector: Reflector) { super(config, prisma, reflector); }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, unknown>; user?: AuthenticatedUser }>();
    const token = request.headers["x-operator-token"];
    if (typeof token !== "string" || !token) throw new UnauthorizedException("An Operator session is required.");
    const asUser: { headers: Record<string, string>; user?: AuthenticatedUser } = { headers: { authorization: `Bearer ${token}` } };
    await super.canActivate({ switchToHttp: () => ({ getRequest: () => asUser }), getHandler: () => context.getHandler(), getClass: () => context.getClass() } as unknown as ExecutionContext);
    request.user = asUser.user;
    return true;
  }
}
