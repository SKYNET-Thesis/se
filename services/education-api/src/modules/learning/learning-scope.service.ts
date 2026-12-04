import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../../common/database/prisma.service";
import { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";

export const COURSE_AUTHOR_PERMISSION = "learning.course.author";
/** Publishing is narrower than authoring: owner policy gives it to Instructors only (School Admins author but do not publish). */
export const COURSE_PUBLISH_PERMISSION = "learning.course.publish";

@Injectable()
export class LearningScopeService {
  constructor(private readonly prisma: PrismaService) {}

  isSystemAdministrator(user: AuthenticatedUser) { return user.systemPermissions.includes("org.manage"); }

  /**
   * Course/question/quiz authoring is a school-scoped capability, distinct from classroom delivery
   * (`learning.delivery.manage`). Organization ids are never taken from the client: they come from the
   * caller's own active memberships whose role carries `learning.course.author`.
   */
  authoringOrganizationIds(user: AuthenticatedUser): string[] {
    if (user.status !== "active") return [];
    return [...new Set(user.memberships
      .filter((m) => m.status === "active" && m.permissions.includes(COURSE_AUTHOR_PERMISSION))
      .map((m) => m.organizationId))];
  }

  /** True when the caller may PUBLISH this school's courses (learning.course.publish in that school); global content stays System-Administrator-only. */
  canPublishOrganization(user: AuthenticatedUser, organizationId: string | null): boolean {
    if (user.status !== "active") return false;
    if (organizationId === null) return this.isSystemAdministrator(user);
    return user.memberships.some((m) => m.status === "active" && m.organizationId === organizationId && m.permissions.includes(COURSE_PUBLISH_PERMISSION));
  }

  /** True when the caller may author inside this school's content. A null organization is global content (System Administrator only). */
  canAuthorOrganization(user: AuthenticatedUser, organizationId: string | null): boolean {
    if (user.status !== "active") return false;
    if (organizationId === null) return this.isSystemAdministrator(user);
    return this.authoringOrganizationIds(user).includes(organizationId);
  }

  async classroomIds(user: AuthenticatedUser): Promise<string[]> {
    if (this.isSystemAdministrator(user)) return [];
    const rows = await this.prisma.$queryRaw<{ classroom_id: string }[]>`
      SELECT DISTINCT c.id AS classroom_id FROM public.learning_classrooms c
      WHERE EXISTS (
        SELECT 1 FROM public.learning_classroom_members cm
        JOIN public.memberships m ON m.id=cm.membership_id
        WHERE cm.classroom_id=c.id AND cm.user_id=${user.vistaUserId}::uuid
          AND cm.status='active' AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND m.organization_id=c.organization_id
      ) OR EXISTS (
        -- Organization-wide access is reserved for school administrators; instructors need a classroom relationship.
        SELECT 1 FROM public.memberships m
        JOIN public.roles r ON r.id=m.role_id AND r.code='school_admin'
        JOIN public.role_permissions rp ON rp.role_id=m.role_id
        JOIN public.permissions p ON p.id=rp.permission_id
        WHERE m.user_id=${user.vistaUserId}::uuid AND m.organization_id=c.organization_id
          AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND p.code='learning.delivery.manage'
      )
    `;
    return rows.map((row) => row.classroom_id);
  }

  async assertClassroomAccess(user: AuthenticatedUser, classroomId: string): Promise<void> {
    if (this.isSystemAdministrator(user)) return;
    const ids = await this.classroomIds(user);
    if (!ids.includes(classroomId)) throw new NotFoundException("Classroom was not found.");
  }

  async assertTeacherClassroomAccess(user: AuthenticatedUser, classroomId: string): Promise<void> {
    return this.assertTeacherClassroomPermission(user, classroomId, ["learning.delivery.manage"]);
  }

  /**
   * A classroom teacher/TA may inspect unpublished delivery configuration.
   * A learner may only ever receive published work.  This is deliberately a
   * resource-scope check rather than a role-name check.
   */
  async canManageClassroom(user: AuthenticatedUser, classroomId: string): Promise<boolean> {
    if (this.isSystemAdministrator(user)) return true;
    const rows = await this.prisma.$queryRaw<{ classroom_id: string }[]>`
      SELECT c.id AS classroom_id FROM public.learning_classrooms c WHERE c.id=${classroomId}::uuid AND (
        EXISTS (SELECT 1 FROM public.learning_classroom_members cm JOIN public.memberships m ON m.id=cm.membership_id
          WHERE cm.classroom_id=c.id AND cm.user_id=${user.vistaUserId}::uuid AND cm.classroom_role IN ('teacher','teaching_assistant')
            AND cm.status='active' AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND m.organization_id=c.organization_id
            AND EXISTS (SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE rp.role_id=m.role_id AND p.code='learning.delivery.manage'))
        OR EXISTS (SELECT 1 FROM public.memberships m JOIN public.roles r ON r.id=m.role_id AND r.code='school_admin' JOIN public.role_permissions rp ON rp.role_id=m.role_id
          JOIN public.permissions p ON p.id=rp.permission_id WHERE m.user_id=${user.vistaUserId}::uuid
            AND m.organization_id=c.organization_id AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND p.code='learning.delivery.manage')
      )`;
    return rows.length > 0;
  }

  async assertTeacherClassroomPermission(user: AuthenticatedUser, classroomId: string, permissions: string[]): Promise<void> {
    if (this.isSystemAdministrator(user)) return;
    const rows = await this.prisma.$queryRaw<{ classroom_id: string }[]>`
      SELECT c.id AS classroom_id FROM public.learning_classrooms c WHERE c.id=${classroomId}::uuid AND (
        EXISTS (SELECT 1 FROM public.learning_classroom_members cm JOIN public.memberships m ON m.id=cm.membership_id
          WHERE cm.classroom_id=c.id AND cm.user_id=${user.vistaUserId}::uuid AND cm.status='active' AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())
            AND m.organization_id=c.organization_id AND cm.classroom_role IN ('teacher','teaching_assistant')
            AND NOT EXISTS (SELECT 1 FROM unnest(${permissions}::text[]) required(code) WHERE NOT EXISTS (
              SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE rp.role_id=m.role_id AND p.code=required.code)))
        OR EXISTS (SELECT 1 FROM public.memberships m JOIN public.roles r ON r.id=m.role_id AND r.code='school_admin' WHERE m.user_id=${user.vistaUserId}::uuid AND m.organization_id=c.organization_id
          AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now()) AND NOT EXISTS (SELECT 1 FROM unnest(${permissions}::text[]) required(code) WHERE NOT EXISTS (
            SELECT 1 FROM public.role_permissions rp JOIN public.permissions p ON p.id=rp.permission_id WHERE rp.role_id=m.role_id AND p.code=required.code)))
      )`;
    if (!rows.length) throw new NotFoundException("Classroom was not found.");
  }

  /**
   * Student membership guard. Reads of the learner's own history use the default (membership only) so
   * revocation never hides preserved evidence. Anything that creates or advances learning work must pass
   * `requireActiveEnrollment`, which additionally requires an active classroom, an active offering and an
   * `active` enrollment for exactly that classroom/offering/course, so revoked or archived access cannot act.
   */
  async assertStudentClassroomAccess(
    user: AuthenticatedUser,
    classroomId: string,
    options: { requireActiveEnrollment?: boolean } = {},
  ): Promise<void> {
    if (this.isSystemAdministrator(user)) return;
    if (!user.memberships.some((m) => m.status === "active" && m.permissions.includes("learning.work.write"))) {
      throw new NotFoundException("Assignment was not found.");
    }
    const requireEnrollment = options.requireActiveEnrollment === true;
    const rows = await this.prisma.$queryRaw<{ classroom_id: string }[]>`
      SELECT cm.classroom_id
      FROM public.learning_classroom_members cm
      JOIN public.memberships m ON m.id = cm.membership_id
      JOIN public.learning_classrooms c ON c.id = cm.classroom_id
      WHERE cm.classroom_id=${classroomId}::uuid AND cm.user_id=${user.vistaUserId}::uuid
        AND cm.classroom_role='student' AND cm.status='active' AND m.status='active' AND m.starts_at <= now() AND (m.ends_at IS NULL OR m.ends_at > now())
        AND m.organization_id=c.organization_id
        AND (NOT ${requireEnrollment}::boolean OR (
          c.status='active' AND EXISTS (
            SELECT 1 FROM public.learning_course_offerings o
            JOIN public.learning_enrollments e ON e.offering_id=o.id AND e.course_id=o.course_id
              AND e.classroom_id=c.id AND e.learner_user_id=cm.user_id AND e.status='active'
            WHERE o.id=c.offering_id AND o.status='active'
          )))`;
    if (!rows.length) throw new NotFoundException("Assignment was not found.");
  }
}
