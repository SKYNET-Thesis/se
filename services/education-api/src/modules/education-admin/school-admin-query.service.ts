import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../common/database/prisma.service";
import { studentTempPasswordEnabled } from "./student-temp-password.feature";
import { staffTempPasswordEnabled } from "./staff-temp-password.feature";
import { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { LearningScopeService } from "../learning/learning-scope.service";
import { MemberCandidateQueryDto, SchoolPeopleQueryDto } from "./dto/school-admin-query.dto";
import { effectiveOfferingStatus } from "./offering-schedule";
import { courseReadiness } from "../learning/course-lifecycle";

interface PageRow<T> { total: number; items: T[]; }

@Injectable()
export class SchoolAdminQueryService {
  constructor(private readonly prisma: PrismaService, private readonly scope: LearningScopeService) {}

  async overview(user: AuthenticatedUser, organizationId: string) {
    this.assertOrganizationPermission(user, organizationId, "education.members.read");
    this.assertOrganizationPermission(user, organizationId, "education.classroom.read");
    const rows = await this.prisma.$queryRaw<Array<{
      studentsCount: number; teachersCount: number; classroomsCount: number;
      robotResourcesCount: number; accountSetupPendingCount: number;
    }>>`
      SELECT
        (SELECT COUNT(*)::int FROM public.memberships m JOIN public.roles r ON r.id=m.role_id WHERE m.organization_id=${organizationId}::uuid AND m.status='active' AND r.code='student') AS "studentsCount",
        (SELECT COUNT(*)::int FROM public.memberships m JOIN public.roles r ON r.id=m.role_id WHERE m.organization_id=${organizationId}::uuid AND m.status='active' AND r.code='instructor') AS "teachersCount",
        (SELECT COUNT(*)::int FROM public.learning_classrooms c WHERE c.organization_id=${organizationId}::uuid) AS "classroomsCount",
        (SELECT COUNT(DISTINCT a.robot_id)::int FROM public.learning_classroom_robot_allocations a JOIN public.learning_classrooms c ON c.id=a.classroom_id WHERE c.organization_id=${organizationId}::uuid) AS "robotResourcesCount",
        (SELECT COUNT(*)::int FROM public.education_school_user_profiles p WHERE p.organization_id=${organizationId}::uuid AND p.account_state='account_setup_pending') AS "accountSetupPendingCount"`;
    return rows[0] ?? { studentsCount: 0, teachersCount: 0, classroomsCount: 0, robotResourcesCount: 0, accountSetupPendingCount: 0 };
  }

  async people(user: AuthenticatedUser, organizationId: string, query: SchoolPeopleQueryDto) {
    this.assertOrganizationPermission(user, organizationId, "education.members.read");
    const search = query.search?.trim() || null;
    const role = query.role ?? null;
    const membershipStatus = query.status ?? "active";
    const offset = (query.page - 1) * query.pageSize;
    const temporaryColumns = studentTempPasswordEnabled()
      ? Prisma.sql`p.password_change_required AS "passwordChangeRequired", p.temporary_password_expires_at AS "temporaryPasswordExpiresAt"`
      : Prisma.sql`false AS "passwordChangeRequired", NULL::timestamptz AS "temporaryPasswordExpiresAt"`;
    // An instructor directly created by an administrator is NOT "Active" until the mandatory first-login password change is done.
    const pendingStaff = staffTempPasswordEnabled() ? Prisma.sql`WHEN r.code IN ('instructor','school_admin') AND u.password_change_required THEN 'password_change_required'` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Array<PageRow<Record<string, unknown>>>>`
      WITH filtered AS (
        SELECT u.id, u.full_name AS "displayName", r.code AS role, m.status AS "membershipStatus",
               p.student_code AS "studentCode", p.employee_code AS "employeeCode",
               p.grade_level AS "gradeLevel", u.email,
               ${temporaryColumns},
               CASE ${pendingStaff} WHEN p.account_state='account_setup_pending' OR u.auth_user_id IS NULL THEN 'account_setup_pending'
              WHEN r.code='student' AND p.person_type='student' AND p.account_state='active' AND u.status='active' THEN 'active'
                    WHEN u.status = 'invited' THEN 'invited' ELSE 'active' END AS "accountState"
        FROM public.memberships m
        JOIN public.users u ON u.id=m.user_id
        JOIN public.roles r ON r.id=m.role_id
        LEFT JOIN public.education_school_user_profiles p ON p.organization_id=m.organization_id AND p.user_id=u.id
        WHERE m.organization_id=${organizationId}::uuid AND m.status=${membershipStatus}
          AND r.code IN ('student','instructor')
          AND (${role}::text IS NULL OR r.code=${role})
          AND (${search}::text IS NULL OR u.full_name ILIKE '%' || ${search} || '%'
            OR COALESCE(u.email,'') ILIKE '%' || ${search} || '%'
            OR COALESCE(p.student_code,'') ILIKE '%' || ${search} || '%'
            OR COALESCE(p.employee_code,'') ILIKE '%' || ${search} || '%')
      ), paged AS (
        SELECT * FROM filtered ORDER BY role, lower("displayName"), id LIMIT ${query.pageSize} OFFSET ${offset}
      )
      SELECT (SELECT COUNT(*)::int FROM filtered) AS total,
             COALESCE(jsonb_agg(to_jsonb(paged) ORDER BY role, lower("displayName"), id), '[]'::jsonb) AS items
      FROM paged`;
    return { items: rows[0]?.items ?? [], page: query.page, pageSize: query.pageSize, total: rows[0]?.total ?? 0 };
  }

  async classrooms(user: AuthenticatedUser, organizationId: string) {
    this.assertOrganizationPermission(user, organizationId, "education.classroom.read");
    return this.prisma.$queryRaw`
      SELECT c.id,c.organization_id,c.offering_id,c.name,c.code,c.description,c.capacity,c.status,
             o.title AS offering_title, co.title AS course_title,
             COUNT(DISTINCT cm.id) FILTER (WHERE cm.status='active' AND cm.classroom_role='student')::int AS student_count,
             COUNT(DISTINCT cm.id) FILTER (WHERE cm.status='active' AND cm.classroom_role IN ('teacher','teaching_assistant'))::int AS teaching_staff_count,
             (jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'serialNo',r.serial_no,'modelName',r.model_name)) FILTER (WHERE r.id IS NOT NULL))->0 AS allocated_robot,
             COALESCE(jsonb_agg(DISTINCT jsonb_build_object('id',r.id,'name',r.name,'serialNo',r.serial_no,'modelName',r.model_name)) FILTER (WHERE r.id IS NOT NULL),'[]'::jsonb) AS allocated_robots
      FROM public.learning_classrooms c
      JOIN public.learning_course_offerings o ON o.id=c.offering_id
      JOIN public.learning_courses co ON co.id=o.course_id
      LEFT JOIN public.learning_classroom_members cm ON cm.classroom_id=c.id
      LEFT JOIN public.learning_classroom_robot_allocations a ON a.classroom_id=c.id
      LEFT JOIN public.robots r ON r.id=a.robot_id
      WHERE c.organization_id=${organizationId}::uuid
      GROUP BY c.id,o.title,co.title ORDER BY c.name`;
  }

  async classroomMembers(user: AuthenticatedUser, organizationId: string, classroomId: string) {
    this.assertOrganizationPermission(user, organizationId, "education.members.read");
    await this.assertClassroom(organizationId, classroomId);
    return this.prisma.$queryRaw`SELECT cm.id,cm.user_id,cm.classroom_role,cm.status,cm.joined_at,u.full_name,u.email,r.code AS membership_role FROM public.learning_classroom_members cm JOIN public.users u ON u.id=cm.user_id JOIN public.memberships m ON m.id=cm.membership_id JOIN public.roles r ON r.id=m.role_id WHERE cm.classroom_id=${classroomId}::uuid AND cm.status='active' ORDER BY cm.classroom_role,u.full_name`;
  }

  async offerings(user: AuthenticatedUser, organizationId: string): Promise<unknown> {
    this.assertOrganizationPermission(user, organizationId, "education.classroom.read");
    const rows = await this.prisma.$queryRaw<Array<Record<string, unknown> & { status: string; courseId: string; endAt: Date | string | null }>>`SELECT o.id,o.code,COALESCE(o.title,c.title) AS title,o.status,
      o.course_id AS "courseId",c.title AS "courseTitle",c.version_number AS "courseVersion",o.academic_term AS "academicTerm",o.academic_year AS "academicYear",
      o.start_at AS "startAt",o.end_at AS "endAt",
      o.enrollment_open_at AS "enrollmentOpenAt",o.enrollment_close_at AS "enrollmentCloseAt",
      o.max_students AS "maxStudents",
      (SELECT count(*)::int FROM public.learning_classrooms cl WHERE cl.offering_id=o.id) AS classrooms,
      (SELECT count(DISTINCT m.user_id)::int FROM public.learning_classroom_members m JOIN public.learning_classrooms c2 ON c2.id=m.classroom_id
        WHERE c2.offering_id=o.id AND c2.status='active' AND m.classroom_role='student' AND m.status='active') AS "enrolledStudents"
      FROM public.learning_course_offerings o JOIN public.learning_courses c ON c.id=o.course_id WHERE o.organization_id=${organizationId}::uuid ORDER BY o.created_at DESC`;
    // Additive, read-only fields (F01/F04): every row keeps its persisted `status`. `effectiveStatus` reports an expired draft/active
    // offering as "ended"; `courseReady` tells whether the course content can currently be delivered (activation requires it).
    const now = new Date();
    const readiness = new Map<string, boolean>();
    for (const courseId of new Set(rows.map((row) => row.courseId))) readiness.set(courseId, (await courseReadiness(this.prisma, courseId)).ready);
    return rows.map((row) => ({ ...row, effectiveStatus: effectiveOfferingStatus(row.status, row.endAt, now), courseReady: readiness.get(row.courseId) ?? false }));
  }

  async publishedGlobalCourses(user: AuthenticatedUser, organizationId: string) {
    this.assertOrganizationPermission(user, organizationId, 'education.classroom.read');
    return this.prisma.$queryRaw`
      SELECT c.id,c.title,c.description,c.status,c.created_at,c.updated_at,c.version_number
      FROM public.learning_courses c
      WHERE c.status='published' AND (c.organization_id IS NULL OR c.organization_id=${organizationId}::uuid)
        AND ${noNewerCourseRelease}
      ORDER BY c.title`;
  }

  async memberCandidates(user: AuthenticatedUser, organizationId: string, classroomId: string, query: MemberCandidateQueryDto) {
    this.assertOrganizationPermission(user, organizationId, "education.classroom.members.manage");
    await this.assertClassroom(organizationId, classroomId);
    const search = query.search?.trim() || null;
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<Array<PageRow<Record<string, unknown>>>>`
      WITH filtered AS (
        SELECT u.id AS "userId",u.full_name AS "displayName",r.code AS "organizationRole",
               COALESCE(p.student_code,p.employee_code) AS "schoolCode",
               CASE WHEN p.account_state='account_setup_pending' OR u.auth_user_id IS NULL THEN 'account_setup_pending'
                    WHEN u.status = 'invited' THEN 'invited' ELSE 'active' END AS "accountState",
               false AS "alreadyMember"
        FROM public.memberships m
        JOIN public.users u ON u.id=m.user_id
        JOIN public.roles r ON r.id=m.role_id
        LEFT JOIN public.education_school_user_profiles p ON p.organization_id=m.organization_id AND p.user_id=u.id
        WHERE m.organization_id=${organizationId}::uuid AND m.status='active' AND r.code IN ('student','instructor')
          AND NOT EXISTS(SELECT 1 FROM public.learning_classroom_members cm WHERE cm.classroom_id=${classroomId}::uuid AND cm.user_id=u.id AND cm.status='active')
          AND (${search}::text IS NULL OR u.full_name ILIKE '%' || ${search} || '%'
            OR COALESCE(u.email,'') ILIKE '%' || ${search} || '%'
            OR COALESCE(p.student_code,'') ILIKE '%' || ${search} || '%'
            OR COALESCE(p.employee_code,'') ILIKE '%' || ${search} || '%')
      ), paged AS (
        SELECT * FROM filtered ORDER BY lower("displayName"),"userId" LIMIT ${query.pageSize} OFFSET ${offset}
      )
      SELECT (SELECT COUNT(*)::int FROM filtered) AS total,
             COALESCE(jsonb_agg(to_jsonb(paged) ORDER BY lower("displayName"),"userId"), '[]'::jsonb) AS items
      FROM paged`;
    return { items: rows[0]?.items ?? [], page: query.page, pageSize: query.pageSize, total: rows[0]?.total ?? 0 };
  }

  private async assertClassroom(organizationId: string, classroomId: string) {
    const classroom = await this.prisma.learning_classrooms.findFirst({ where: { id: classroomId, organization_id: organizationId }, select: { id: true } });
    if (!classroom) throw new NotFoundException("Classroom was not found.");
  }

  private assertOrganizationPermission(user: AuthenticatedUser, organizationId: string, permission: string) {
    if (this.scope.isSystemAdministrator(user)) return;
    const membership = user.memberships.find(item => item.organizationId === organizationId && item.status === "active");
    if (!membership?.permissions.includes(permission)) throw new NotFoundException("Organization was not found.");
  }
}
import { noNewerCourseRelease } from '../learning/course-versions';
