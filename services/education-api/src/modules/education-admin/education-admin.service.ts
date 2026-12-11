import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../common/database/prisma.service";
import { staffTempPasswordEnabled } from "./staff-temp-password.feature";
import { AuthenticatedUser } from "../identity/auth/authenticated-user.interface";
import { LearningScopeService } from "../learning/learning-scope.service";
import { CreateClassroomDto } from "./dto/create-classroom.dto";
import { AllocateClassroomRobotDto } from "./dto/allocate-classroom-robot.dto";
import { UpsertClassroomMemberDto } from "./dto/upsert-classroom-member.dto";
import { ImportSchoolUsersDto, ImportSchoolUserRowDto } from "./dto/import-school-users.dto";
import { SupabaseAdminService } from "./supabase-admin.service";
import { assertOfferingNotEnded, assertOfferingSchedule } from "./offering-schedule";
import { courseReadiness } from "../learning/course-lifecycle";
import { classifyImportError, ImportProvisioningError, type ImportErrorCode } from "./import-errors";
import { StudentProvisioningService } from "./student-provisioning.service";
import { EnrollmentDeliveryService } from "../learning/enrollment-delivery.service";
import { DigitalTwinRevocationService } from "../learning/digital-twin-revocation.service";
import { LabSessionSchemaProbe } from "../learning/lab-session-schema";
import { ParseImportFileDto } from "./dto/parse-import-file.dto";
import { ImportFileError, readImportTable } from "../learning/question-import";
import { UpdateClassroomDto } from "./dto/update-classroom.dto";
import { UpdateCourseOfferingDto } from "./dto/update-course-offering.dto";
import { runCourseSyncTransaction } from "../learning/course-sync-transaction";
import { lockCourseVersion, noNewerCourseRelease } from "../learning/course-versions";
import { prerequisiteAssessmentMissingForSchool } from "../learning/course-prerequisites";
import { assertCourseVersionWritable, courseContentProblem } from "../learning/course-lifecycle";
import { ownerPermits } from "../learning/robot-ownership";

@Injectable()
export class EducationAdminService {
  private readonly logger = new Logger(EducationAdminService.name);
  constructor(private readonly prisma: PrismaService, private readonly scope: LearningScopeService, private readonly supabaseAdmin: SupabaseAdminService, private readonly studentProvisioning: StudentProvisioningService, private readonly enrollments: EnrollmentDeliveryService, private readonly twinRevocation?: DigitalTwinRevocationService, private readonly labSchema?: LabSessionSchemaProbe) {}

  async organizations(user: AuthenticatedUser) {
    if (!this.scope.isSystemAdministrator(user)) throw new NotFoundException("Organizations were not found.");
    return this.prisma.organizations.findMany({
      select: { id: true, name: true, type: true, segment: true, status: true, created_at: true, updated_at: true },
      orderBy: { name: "asc" },
    });
  }

  async members(user: AuthenticatedUser, organizationId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.members.read");
    const pending = staffTempPasswordEnabled() ? Prisma.sql`WHEN u.password_change_required THEN 'password_change_required'` : Prisma.empty;
    return this.prisma.$queryRaw`
      SELECT u.id, u.full_name, u.email, u.status, u.created_at,
             m.id AS membership_id, m.status AS membership_status, r.code AS role_code,
             p.employee_code, p.student_code, p.grade_level, p.guardian_email,
             CASE ${pending} WHEN p.account_state='account_setup_pending' OR u.auth_user_id IS NULL THEN 'account_setup_pending'
                  WHEN u.status = 'invited' THEN 'invited' ELSE 'active' END AS account_state
      FROM public.memberships m
      JOIN public.users u ON u.id = m.user_id
      JOIN public.roles r ON r.id = m.role_id
      LEFT JOIN public.education_school_user_profiles p ON p.organization_id=m.organization_id AND p.user_id=u.id
      WHERE m.organization_id = ${organizationId}::uuid
      ORDER BY r.code, u.full_name`;
  }

  async classrooms(user: AuthenticatedUser, organizationId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.read");
    return this.prisma.$queryRaw`
      SELECT c.id, c.organization_id, c.offering_id, c.name, c.code, c.description, c.capacity, c.status, c.self_enrollment_open AS "selfEnrollmentOpen",
             o.code AS offering_code, o.title AS offering_title,
             COUNT(DISTINCT cm.id) FILTER (WHERE cm.status = 'active' AND cm.classroom_role = 'student')::int AS student_count,
             COUNT(DISTINCT cm.id) FILTER (WHERE cm.status = 'active' AND cm.classroom_role IN ('teacher', 'teaching_assistant'))::int AS teaching_staff_count,
             (jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'serialNo',r.serial_no,'modelName',r.model_name)) FILTER (WHERE r.id IS NOT NULL AND r.status='available' AND EXISTS (
               SELECT 1 FROM public.org_entitlements e WHERE e.robot_id=r.id AND e.organization_id=c.organization_id AND e.resource_type='robot' AND ${ownerPermits("e")}
                 AND e.valid_from<=now() AND (e.valid_to IS NULL OR e.valid_to>now())
             )))->0 AS allocated_robot,
             COALESCE(jsonb_agg(DISTINCT jsonb_build_object('id',r.id,'name',r.name,'serialNo',r.serial_no,'modelName',r.model_name)) FILTER (WHERE r.id IS NOT NULL AND r.status='available' AND EXISTS (
               SELECT 1 FROM public.org_entitlements e WHERE e.robot_id=r.id AND e.organization_id=c.organization_id AND e.resource_type='robot' AND ${ownerPermits("e")}
                 AND e.valid_from<=now() AND (e.valid_to IS NULL OR e.valid_to>now())
             )),'[]'::jsonb) AS allocated_robots
      FROM public.learning_classrooms c
      JOIN public.learning_course_offerings o ON o.id = c.offering_id
      LEFT JOIN public.learning_classroom_members cm ON cm.classroom_id = c.id
      LEFT JOIN public.learning_classroom_robot_allocations ar ON ar.classroom_id = c.id
      LEFT JOIN public.robots r ON r.id = ar.robot_id
      WHERE c.organization_id = ${organizationId}::uuid
      GROUP BY c.id, o.code, o.title
      ORDER BY c.name`;
  }

  async offerings(user: AuthenticatedUser, organizationId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.read");
    return this.prisma.$queryRaw`
      SELECT o.id, o.code, COALESCE(o.title, c.title) AS title, o.status,
             o.academic_term AS "academicTerm", o.academic_year AS "academicYear",
             o.start_at AS "startAt", o.end_at AS "endAt",
             o.enrollment_open_at AS "enrollmentOpenAt", o.enrollment_close_at AS "enrollmentCloseAt",
             o.max_students AS "maxStudents",
             c.id AS "courseId", c.title AS "courseTitle"
      FROM public.learning_course_offerings o
      JOIN public.learning_courses c ON c.id=o.course_id
      WHERE o.organization_id=${organizationId}::uuid
      ORDER BY o.created_at DESC`;
  }

  async classroomMembers(user: AuthenticatedUser, organizationId: string, classroomId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.members.read");
    const classroom = await this.prisma.learning_classrooms.findFirst({ where: { id: classroomId, organization_id: organizationId }, select: { id: true } });
    if (!classroom) throw new NotFoundException("Classroom was not found.");
    return this.prisma.$queryRaw`SELECT cm.id,cm.user_id,cm.classroom_role,cm.status,cm.joined_at,u.full_name,u.email,r.code AS membership_role FROM public.learning_classroom_members cm JOIN public.users u ON u.id=cm.user_id JOIN public.memberships m ON m.id=cm.membership_id JOIN public.roles r ON r.id=m.role_id WHERE cm.classroom_id=${classroomId}::uuid AND cm.status='active' ORDER BY cm.classroom_role,u.full_name`;
  }

  async createClassroom(user: AuthenticatedUser, organizationId: string, dto: CreateClassroomDto) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.manage");
    try {
      return await this.prisma.$transaction(async (tx) => {
        const offering = await this.lockActiveOfferingForAssignment(tx, organizationId, dto.offeringId);
        assertOfferingNotEnded(offering.end_at, "Choose an offering that has not ended to create a classroom.");
        if (!dto.name.trim() || !dto.code.trim()) throw new BadRequestException("Classroom name and code cannot be empty.");
        // F04: readiness is re-checked here, before the classroom is written.
        await this.assertCourseDeliverable(tx, offering.course_id, "create a classroom");
        return tx.learning_classrooms.create({ data: {
          organization_id: organizationId, offering_id: dto.offeringId, name: dto.name.trim(), code: dto.code.trim(),
          description: dto.description?.trim(), capacity: dto.capacity, created_by: user.vistaUserId,
        } });
      });
    } catch (error: unknown) {
      if (this.isUniqueViolation(error)) throw new ConflictException("A classroom with this code already exists in the organization.");
      throw error;
    }
  }

  async updateClassroom(user: AuthenticatedUser, organizationId: string, classroomId: string, dto: UpdateClassroomDto) {
    await this.assertClassroomUpdatePermission(user, organizationId, classroomId);
    const classroom = await this.prisma.learning_classrooms.findFirst({ where: { id: classroomId, organization_id: organizationId }, select: { id: true } });
    if (!classroom) throw new NotFoundException("Classroom was not found.");
    if (dto.name !== undefined && !dto.name.trim()) throw new BadRequestException("Classroom name cannot be empty.");
    if (dto.code !== undefined && !dto.code.trim()) throw new BadRequestException("Classroom code cannot be empty.");
    try {
      return await this.prisma.learning_classrooms.update({
        where: { id: classroom.id },
        data: {
          ...(dto.name === undefined ? {} : { name: dto.name.trim() }),
          ...(dto.code === undefined ? {} : { code: dto.code.trim() }),
          ...(dto.description === undefined ? {} : { description: dto.description.trim() || null }),
          ...(dto.capacity === undefined ? {} : { capacity: dto.capacity }),
          ...(dto.selfEnrollmentOpen === undefined ? {} : { self_enrollment_open: dto.selfEnrollmentOpen }),
        },
      });
    } catch (error: unknown) {
      if (this.isUniqueViolation(error)) throw new ConflictException("A classroom with this code already exists in the organization.");
      throw error;
    }
  }

  async updateCourse(user: AuthenticatedUser, organizationId: string, courseId: string, dto: { title?: string; description?: string }) {
    await this.assertOrganizationCourseAuthor(user, organizationId);
    const course = await this.prisma.learning_courses.findFirst({
      where: { id: courseId, organization_id: organizationId },
      select: { id: true, status: true, curriculum_locked: true },
    });
    if (!course) throw new NotFoundException("Course was not found.");
    assertCourseVersionWritable(course, 'Changing course details');
    if (dto.title !== undefined && !dto.title.trim()) throw new BadRequestException("Course title cannot be empty.");
    return this.prisma.learning_courses.update({
      where: { id: course.id },
      data: {
        ...(dto.title === undefined ? {} : { title: dto.title.trim() }),
        ...(dto.description === undefined ? {} : { description: dto.description.trim() || null }),
        updated_at: new Date(),
      },
    });
  }

  async courses(user: AuthenticatedUser, organizationId: string) {
    await this.assertOrganizationCourseAuthor(user, organizationId);
    return this.prisma.$queryRaw`
      SELECT c.id,c.title,c.description,c.status,c.version_number,c.created_at,c.updated_at
      FROM public.learning_courses c
      WHERE c.organization_id = ${organizationId}::uuid AND ${noNewerCourseRelease}
      ORDER BY c.updated_at DESC, c.id`;
  }

  async createCourseOffering(user: AuthenticatedUser, organizationId: string, dto: {
    courseId: string;
    code: string;
    title?: string;
    academicTerm?: string;
    academicYear?: number;
    startAt?: string;
    endAt?: string;
    enrollmentOpenAt?: string;
    enrollmentCloseAt?: string;
    maxStudents?: number;
  }) {
    await this.assertOrganizationPermission(user, organizationId, 'education.classroom.manage');
    assertOfferingSchedule({ startAt: dto.startAt, endAt: dto.endAt, enrollmentOpenAt: dto.enrollmentOpenAt, enrollmentCloseAt: dto.enrollmentCloseAt });
    try {
      return await this.prisma.$transaction(async (tx) => {
        const version = await lockCourseVersion(tx, dto.courseId);
        if (!version || version.status !== 'published' || (version.organization_id !== null && version.organization_id !== organizationId)) {
          throw new NotFoundException('Published course was not found.');
        }
        if (version.has_prerequisites && await prerequisiteAssessmentMissingForSchool(tx, version.id, organizationId)) {
          throw new ConflictException('Open enrollment and publish the replacement assessment at this school first.');
        }
        const [course] = await tx.$queryRaw<Array<{ id: string; title: string }>>`
          SELECT c.id, c.title FROM public.learning_courses c WHERE c.id=${version.id}::uuid AND ${noNewerCourseRelease}`;
        if (!course) throw new ConflictException({
          code: 'COURSE_VERSION_SUPERSEDED',
          message: 'A newer course version has been released. Choose the latest release.',
        });
        const contentProblem = await courseContentProblem(tx, course.id);
        if (contentProblem) throw new ConflictException({
          code: 'COURSE_CONTENT_INCOMPLETE',
          message: `An offering cannot be created for this course yet. ${contentProblem}`,
        });
        if (!version.curriculum_locked) {
          await tx.learning_courses.update({ where: { id: course.id }, data: { curriculum_locked: true } });
        }
        return tx.learning_course_offerings.create({ data: {
          organization_id: organizationId, course_id: course.id, code: dto.code.trim(), title: dto.title?.trim() || course.title,
          academic_term: dto.academicTerm?.trim() || null, academic_year: dto.academicYear ?? null,
          start_at: dto.startAt ? new Date(dto.startAt) : null,
          end_at: dto.endAt ? new Date(dto.endAt) : null,
          enrollment_open_at: dto.enrollmentOpenAt ? new Date(dto.enrollmentOpenAt) : null,
          enrollment_close_at: dto.enrollmentCloseAt ? new Date(dto.enrollmentCloseAt) : null,
          max_students: dto.maxStudents ?? null,
          status: 'draft', created_by: user.vistaUserId,
        } });
      });
    } catch (error: unknown) {
      if (this.isUniqueViolation(error)) throw new ConflictException('An offering with this code already exists in the organization.');
      throw error;
    }
  }

  async updateCourseOffering(user: AuthenticatedUser, organizationId: string, offeringId: string, dto: UpdateCourseOfferingDto) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.manage");
    try {
      return await this.prisma.$transaction(async (tx) => {
        const [offering] = await tx.$queryRaw<Array<Pick<Prisma.learning_course_offeringsGetPayload<{}>,
          "id" | "status" | "start_at" | "end_at" | "enrollment_open_at" | "enrollment_close_at">>>`
          SELECT o.id, o.status, o.start_at, o.end_at, o.enrollment_open_at, o.enrollment_close_at
          FROM public.learning_course_offerings o JOIN public.learning_courses c ON c.id=o.course_id
          WHERE o.id=${offeringId}::uuid AND o.organization_id=${organizationId}::uuid
            AND c.status='published' AND (c.organization_id IS NULL OR c.organization_id=o.organization_id)
          FOR NO KEY UPDATE OF o`;
        if (!offering) throw new NotFoundException("Course offering was not found.");
        if (!["draft", "active"].includes(offering.status)) throw new ConflictException("Only draft and active course offerings can be updated.");
        const pick = (next: string | null | undefined, current: Date | null) => next === undefined ? current : next;
        assertOfferingSchedule({
          startAt: pick(dto.startAt, offering.start_at), endAt: pick(dto.endAt, offering.end_at),
          enrollmentOpenAt: pick(dto.enrollmentOpenAt, offering.enrollment_open_at), enrollmentCloseAt: pick(dto.enrollmentCloseAt, offering.enrollment_close_at),
        });
        return tx.learning_course_offerings.update({
          where: { id: offering.id },
          data: {
            ...(dto.code === undefined ? {} : { code: dto.code.trim() }),
            ...(dto.title === undefined ? {} : { title: dto.title.trim() || null }),
            ...(dto.academicTerm === undefined ? {} : { academic_term: dto.academicTerm.trim() || null }),
            ...(dto.academicYear === undefined ? {} : { academic_year: dto.academicYear }),
            ...(dto.startAt !== undefined ? { start_at: dto.startAt ? new Date(dto.startAt) : null } : {}),
            ...(dto.endAt !== undefined ? { end_at: dto.endAt ? new Date(dto.endAt) : null } : {}),
            ...(dto.enrollmentOpenAt !== undefined ? { enrollment_open_at: dto.enrollmentOpenAt ? new Date(dto.enrollmentOpenAt) : null } : {}),
            ...(dto.enrollmentCloseAt !== undefined ? { enrollment_close_at: dto.enrollmentCloseAt ? new Date(dto.enrollmentCloseAt) : null } : {}),
            ...(dto.maxStudents !== undefined ? { max_students: dto.maxStudents } : {}),
            updated_at: new Date(),
          },
        });
      });
    } catch (error: unknown) {
      if (this.isUniqueViolation(error)) throw new ConflictException("An offering with this code already exists in the organization.");
      throw error;
    }
  }

  async activateCourseOffering(user: AuthenticatedUser, organizationId: string, offeringId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.manage");
    return runCourseSyncTransaction(this.prisma, async (tx) => {
      const offering = await tx.learning_course_offerings.findFirst({
        where: { id: offeringId, organization_id: organizationId, learning_courses: { is: { status: "published", OR: [{ organization_id: null }, { organization_id: organizationId }] } } },
        select: { id: true, course_id: true, status: true, end_at: true },
      });
      if (!offering) throw new NotFoundException("Course offering was not found.");
      if (offering.status !== "draft") throw new ConflictException("Only draft course offerings can be activated.");
      const version = await lockCourseVersion(tx, offering.course_id);
      if (version?.status !== 'published') throw new ConflictException('The course version is no longer published.');
      // F01: an offering whose end date has passed cannot start delivery. F04: neither can one whose course content is not deliverable
      // (course versions that predate delivery locking may have changed since publication). Both checks run before any write, so a
      // refusal leaves the offering and every enrollment untouched.
      assertOfferingNotEnded(offering.end_at, "Change its end date before activating it.");
      await this.assertCourseDeliverable(tx, offering.course_id, "activate the offering");
      if (version.has_prerequisites && await prerequisiteAssessmentMissingForSchool(tx, version.id, organizationId)) {
        throw new ConflictException('Open enrollment and publish the replacement assessment at this school first.');
      }
      const activated = await tx.learning_course_offerings.update({
        where: { id: offering.id, status: "draft" },
        data: { status: "active", updated_at: new Date() },
      }).catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
          throw new ConflictException("This offering is no longer a draft. Refresh the page and try again.");
        }
        throw error;
      });
      const sync = await this.enrollments.synchronizeCourseIn(tx, offering.course_id);
      return { ...activated, enrollmentSync: sync };
    });
  }

  async deactivateCourseOffering(user: AuthenticatedUser, organizationId: string, offeringId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.manage");
    return runCourseSyncTransaction(this.prisma, async (tx) => {
      const result = await tx.learning_course_offerings.updateMany({
        where: { id: offeringId, organization_id: organizationId, status: "active" },
        data: { status: "draft", updated_at: new Date() },
      });
      if (!result.count) {
        const offering = await tx.learning_course_offerings.findFirst({
          where: { id: offeringId, organization_id: organizationId },
          select: { status: true },
        });
        if (!offering) throw new NotFoundException("Course offering was not found.");
        if (offering.status === "draft") return { id: offeringId, status: "draft" };
        throw new ConflictException("Only active course offerings can be deactivated. Refresh the page and try again.");
      }
      const classrooms = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM public.learning_classrooms
        WHERE offering_id=${offeringId}::uuid AND organization_id=${organizationId}::uuid
        ORDER BY id FOR NO KEY UPDATE`;
      for (const classroom of classrooms) await this.enrollments.releaseIn(tx, classroom.id);
      return { id: offeringId, status: "draft" };
    });
  }

  async upsertClassroomMember(user: AuthenticatedUser, organizationId: string, classroomId: string, dto: UpsertClassroomMemberDto) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.members.manage");
    const membership = await this.prisma.memberships.findFirst({ where: { user_id: dto.userId, organization_id: organizationId }, select: { id: true, status: true, roles: { select: { code: true } } } });
    if (!membership || membership.status !== "active") throw new NotFoundException("An active organization membership was not found.");
    const classroomRole =
      membership.roles.code === "student" ? "student"
      : membership.roles.code === "instructor" ? "teacher"
      : membership.roles.code === "teaching_assistant" ? "teaching_assistant"
      : null;
    if (!classroomRole) throw new ConflictException("This organization role is not eligible for classroom membership.");
    // Membership and enrollment change together under the classroom lock: a synchronization failure must not
    // leave a half-added student, and a concurrent archive/removal cannot be overtaken by this enrollment.
    return this.prisma.$transaction(async (tx) => {
      const classroom = await this.lockedClassroom(tx, organizationId, classroomId);
      const member = await tx.learning_classroom_members.upsert({
        where: { classroom_id_user_id: { classroom_id: classroom.id, user_id: dto.userId } },
        update: { membership_id: membership.id, classroom_role: classroomRole, status: "active", left_at: null },
        create: { classroom_id: classroom.id, user_id: dto.userId, membership_id: membership.id, classroom_role: classroomRole, status: "active", joined_at: new Date() },
      });
      // Course access is enrollment-scoped. A classroom whose course is not deliverable yet simply enrolls nobody.
      if (classroomRole === "student") await this.enrollments.synchronizeIfDeliverableIn(tx, classroom.id);
      return member;
    });
  }

  /**
   * Locks the classroom (see EnrollmentDeliveryService.lockClassroomIn) and reads it under the lock. Lookups are always
   * scoped to the organization in the URL, so another school's ids are indistinguishable from missing ones.
   */
  private async lockedClassroom(tx: Prisma.TransactionClient, organizationId: string, classroomId: string) {
    const classroom = await this.enrollments.lockClassroomIn(tx, classroomId);
    if (!classroom || classroom.organization_id !== organizationId) throw new NotFoundException("Classroom was not found.");
    return classroom;
  }

  private async lockActiveOfferingForAssignment(tx: Prisma.TransactionClient, organizationId: string, offeringId: string) {
    // Lock the offering before the classroom so deactivation sees every classroom assigned to it.
    const rows = await tx.$queryRaw<Array<{ id: string; course_id: string; end_at: Date | null }>>`
      SELECT o.id,o.course_id,o.end_at FROM public.learning_course_offerings o
      JOIN public.learning_courses c ON c.id=o.course_id
      WHERE o.id=${offeringId}::uuid AND o.organization_id=${organizationId}::uuid AND o.status='active'
        AND c.status='published' AND (c.organization_id IS NULL OR c.organization_id=o.organization_id)
      FOR SHARE OF o`;
    if (!rows.length) throw new NotFoundException("An active offering for a published course was not found.");
    return rows[0];
  }

  async changeClassroomOffering(user: AuthenticatedUser, organizationId: string, classroomId: string, offeringId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.manage");
    return this.prisma.$transaction(async (tx) => {
      const offering = await this.lockActiveOfferingForAssignment(tx, organizationId, offeringId);
      const classroom = await this.lockedClassroom(tx, organizationId, classroomId);
      if (classroom.status === "archived") throw new ConflictException("Reactivate the classroom before changing its course offering.");
      // F01/F04: an ended offering, or one whose course content is not deliverable, is not a valid new target.
      // Re-saving the classroom's current offering keeps its previous behaviour.
      if (classroom.offering_id !== offeringId) {
        assertOfferingNotEnded(offering.end_at, "Choose an offering that has not ended.");
        await this.assertCourseDeliverable(tx, offering.course_id, "move a classroom to this offering");
        await tx.learning_classrooms.update({ where: { id: classroom.id }, data: { offering_id: offeringId, updated_at: new Date() } });
        // Access granted through the previous offering ends; progress and attempts stay in place.
        await this.enrollments.releaseIn(tx, classroom.id);
      }
      await this.enrollments.synchronizeIfDeliverableIn(tx, classroom.id);
      return { id: classroom.id, offeringId, status: classroom.status };
    });
  }

  async archiveClassroom(user: AuthenticatedUser, organizationId: string, classroomId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.manage");
    const result = await this.prisma.$transaction(async (tx) => {
      const classroom = await this.lockedClassroom(tx, organizationId, classroomId);
      if (classroom.status !== "archived") await tx.learning_classrooms.update({ where: { id: classroom.id }, data: { status: "archived", updated_at: new Date() } });
      // Membership, progress, attempts and results are retained; only new learning access ends.
      const released = await this.enrollments.releaseIn(tx, classroom.id);
      return { id: classroom.id, status: "archived", releasedEnrollments: released.length };
    });
    void this.twinRevocation?.revoke({ classroomId });      // an archived classroom no longer allows live robot viewing
    return result;
  }

  async reactivateClassroom(user: AuthenticatedUser, organizationId: string, classroomId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.manage");
    return this.prisma.$transaction(async (tx) => {
      const classroom = await this.lockedClassroom(tx, organizationId, classroomId);
      if (!["archived", "completed", "active"].includes(classroom.status)) throw new ConflictException("Only archived or completed classrooms can be reactivated.");
      if (classroom.status !== "active") await tx.learning_classrooms.update({ where: { id: classroom.id }, data: { status: "active", updated_at: new Date() } });
      const restored = await this.enrollments.synchronizeIfDeliverableIn(tx, classroom.id);
      return { id: classroom.id, status: "active", restoredEnrollments: restored?.length ?? 0 };
    });
  }

  async removeClassroomStudent(user: AuthenticatedUser, organizationId: string, classroomId: string, studentId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.members.manage");
    const outcome = await this.prisma.$transaction(async (tx) => {
      const classroom = await this.lockedClassroom(tx, organizationId, classroomId);
      const member = await tx.learning_classroom_members.findFirst({ where: { classroom_id: classroom.id, user_id: studentId, classroom_role: "student", status: "active" }, select: { id: true } });
      if (!member) throw new NotFoundException("Classroom student was not found.");
      await tx.learning_classroom_members.update({ where: { id: member.id }, data: { status: "removed", left_at: new Date() } });
      // Only this classroom's enrollment is released; other classrooms of the same course keep their own rows.
      const released = await this.enrollments.releaseIn(tx, classroom.id, studentId);
      return { removed: true, enrollment: released[0] ?? null };
    });
    void this.twinRevocation?.revoke({ classroomId, userId: studentId });   // a removed student stops watching immediately
    return outcome;
  }

  async removeClassroomStaff(user: AuthenticatedUser, organizationId: string, classroomId: string, staffUserId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.classroom.members.manage");
    return this.prisma.$transaction(async (tx) => {
      const classroom = await this.lockedClassroom(tx, organizationId, classroomId);
      // Teachers and TAs hold no learning_enrollments, so no enrollment release is needed.
      const member = await tx.learning_classroom_members.findFirst({
        where: { classroom_id: classroom.id, user_id: staffUserId, classroom_role: { in: ["teacher", "teaching_assistant"] }, status: "active" },
        select: { id: true },
      });
      if (!member) throw new NotFoundException("Classroom staff member was not found.");
      await tx.learning_classroom_members.update({ where: { id: member.id }, data: { status: "removed", left_at: new Date() } });
      return { removed: true };
    });
  }

  /**
   * Turns an uploaded .xlsx/.csv into the CSV text the school import UI already validates. Nothing is created: this only reads. XLSX is read with the
   * bounded reader (no formula evaluation, no macros, no external references; a workbook that contains formulas is rejected) and every value is kept as
   * text, so Vietnamese names and leading zeros survive. Authorization is the same as the import itself (organization-scoped `education.members.provision`).
   */
  async parseImportFile(user: AuthenticatedUser, organizationId: string, dto: ParseImportFileDto) {
    await this.assertOrganizationPermission(user, organizationId, "education.members.provision");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(dto.contentBase64) || dto.contentBase64.length % 4 !== 0) throw new BadRequestException({ code: "IMPORT_FILE_INVALID", message: "The file content is not valid." });
    let table: string[][];
    try { table = readImportTable(dto.fileName, Buffer.from(dto.contentBase64, "base64"), { rejectFormulas: true }); }
    catch (error) {
      if (error instanceof ImportFileError) throw new BadRequestException({ code: "IMPORT_FILE_INVALID", message: error.message });
      throw error;
    }
    if (table.length < 2) throw new BadRequestException({ code: "IMPORT_FILE_EMPTY", message: "The file has a header but no records." });
    if (table.length > 501) throw new BadRequestException({ code: "IMPORT_FILE_TOO_LARGE", message: "At most 500 records can be imported at once." });
    // Cells that begin with a formula trigger are refused outright (spreadsheet injection), whatever the file type.
    for (const row of table) for (const cell of row) if (/^[=@\t\r]/.test(cell) || /^[+-][A-Za-z(]/.test(cell)) throw new BadRequestException({ code: "IMPORT_FILE_INVALID", message: "A cell starts with a formula character (= + - @). Remove it and upload again." });
    const quote = (cell: string) => (/[",\n\r]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
    return { rows: table.length - 1, csv: table.map((row) => row.map(quote).join(",")).join("\n") + "\n" };
  }

  /**
   * Read-only help for the import preview: which of these student codes the school already has. Same matching and the
   * same authorization as the import itself, so the preview cannot report "Ready" for a student the import leaves unchanged.
   */
  async existingStudentCodes(user: AuthenticatedUser, organizationId: string, codes: string[]) {
    await this.assertOrganizationPermission(user, organizationId, "education.members.provision");
    const requested = [...new Set(codes.map((code) => code.trim().toLowerCase()).filter(Boolean))];
    if (!requested.length) return { existing: [] as string[] };
    const rows = await this.prisma.$queryRaw<Array<{ code: string }>>`SELECT lower(student_code) AS code FROM public.education_school_user_profiles WHERE organization_id=${organizationId}::uuid AND person_type='student' AND student_code IS NOT NULL AND lower(student_code)=ANY(${requested}::text[])`;
    return { existing: rows.map((row) => row.code) };
  }

  async importUsers(user: AuthenticatedUser, organizationId: string, dto: ImportSchoolUsersDto) {
    await this.assertOrganizationPermission(user, organizationId, "education.members.provision");
    const seenEmails = new Set<string>(); const seenCodes = new Set<string>();
    const prepared = dto.rows.map((row, index) => ({
      row,
      index,
      code: (dto.kind === "teachers" ? row.employeeCode : row.studentCode)?.trim().toLowerCase() ?? "",
      errors: this.validateImportRow(dto.kind, row, seenEmails, seenCodes),
    }));
    const requestedCodes = [...new Set(prepared.filter(item => item.errors.length === 0 && item.code).map(item => item.code))];
    const existingRows = requestedCodes.length === 0 ? [] : dto.kind === "teachers"
      ? await this.prisma.$queryRaw<Array<{ code: string }>>`SELECT lower(employee_code) AS code FROM public.education_school_user_profiles WHERE organization_id=${organizationId}::uuid AND employee_code IS NOT NULL AND lower(employee_code)=ANY(${requestedCodes}::text[])`
      : await this.prisma.$queryRaw<Array<{ code: string }>>`SELECT lower(student_code) AS code FROM public.education_school_user_profiles WHERE organization_id=${organizationId}::uuid AND student_code IS NOT NULL AND lower(student_code)=ANY(${requestedCodes}::text[])`;
    const schoolCode = dto.kind === "students" && requestedCodes.length ? await this.ensureSchoolCode(organizationId) : undefined;
    const existingCodes = new Set(existingRows.map(item => item.code));
    const results = [] as Array<{ row: number; status: "created" | "unchanged" | "failed"; invitationSent?: boolean; code?: ImportErrorCode; message?: string; name?: string; schoolCode?: string; studentCode?: string; setupCode?: string; temporaryPassword?: string; temporaryPasswordExpiresAt?: string; credentialProvisioningPending?: boolean; email?: string; employeeCode?: string; emailStatus?: "sent" | "skipped" | "failed" }>;
    for (const { index, row, code, errors } of prepared) {
      // Additive, teacher rows only: what the one-time onboarding file lists. Never a password, link or token.
      const teacher = (emailStatus: "sent" | "skipped" | "failed") => dto.kind === "teachers" ? { email: row.email?.trim().toLowerCase() || undefined, employeeCode: row.employeeCode?.trim(), emailStatus } : {};
      if (errors.length) { results.push({ row: index + 2, status: "failed", code: "VALIDATION_ERROR", message: errors.join(" "), name: `${row.firstName} ${row.lastName}`.trim(), ...(dto.kind === "teachers" ? { schoolCode: row.employeeCode } : { studentCode: row.studentCode }), ...teacher("skipped") }); continue; }
      if (existingCodes.has(code) && dto.kind === "teachers") { results.push({ row: index + 2, status: "unchanged", name: `${row.firstName} ${row.lastName}`.trim(), schoolCode: row.employeeCode, ...teacher("skipped") }); continue; }
      try {
        const saved = await this.provisionImportRow(organizationId, dto.kind, row);
        results.push({ row: index + 2, ...saved, ...(dto.kind === "teachers" ? { name: `${row.firstName.trim()} ${row.lastName.trim()}`, ...teacher("invitationSent" in saved && saved.invitationSent ? "sent" : "skipped") } : {}) });
      }
      catch (error) { const safe = classifyImportError(error); const identifier = dto.kind === "teachers" ? row.employeeCode : row.studentCode; this.logger.error({ event: "school_user_import_failed", kind: dto.kind, row: index + 2, organizationId, identifier, code: safe.code, error: error instanceof ImportProvisioningError ? error.internalDetail : error instanceof Error ? error.message : String(error) }); results.push({ row: index + 2, status: "failed", ...safe, name: `${row.firstName} ${row.lastName}`.trim(), ...(dto.kind === "teachers" ? { schoolCode: identifier } : { studentCode: identifier }), ...teacher(safe.code.startsWith("ACCOUNT_INVITE_") ? "failed" : "skipped") }); }
    }
    return { processed: results.length, created: results.filter(item => item.status === "created").length, unchanged: results.filter(item => item.status === "unchanged").length, failed: results.filter(item => item.status === "failed").length, schoolCode, results };
  }

  async reissueStudentTemporaryPassword(user: AuthenticatedUser, organizationId: string, studentId: string, confirmed: boolean) {
    await this.assertOrganizationPermission(user, organizationId, "education.members.provision");
    if (!confirmed) throw new NotFoundException("Temporary password reissue was not confirmed.");
    const issued = await this.studentProvisioning.reissueTemporaryPassword(organizationId, studentId, user.vistaUserId);
    const rows = await this.prisma.$queryRaw<Array<{ school_code: string | null }>>`SELECT school_code FROM public.organizations WHERE id=${organizationId}::uuid LIMIT 1`;
    return { ...issued, schoolCode: rows[0]?.school_code };
  }

  async issueStudentPasswordRecovery(user: AuthenticatedUser, organizationId: string, studentId: string) {
    await this.assertOrganizationPermission(user, organizationId, "education.members.provision");
    const students = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT u.id
      FROM public.organizations o
      JOIN public.memberships m ON m.organization_id = o.id AND m.user_id = ${studentId}::uuid
      JOIN public.roles r ON r.id = m.role_id
      JOIN public.users u ON u.id = m.user_id
      JOIN public.education_school_user_profiles p ON p.organization_id = o.id AND p.user_id = u.id
      WHERE o.id = ${organizationId}::uuid
        AND o.status = 'active'
        AND m.status = 'active'
        AND r.code = 'student'
        AND p.person_type = 'student'
        AND p.account_state = 'active'
        AND u.status = 'active'
        AND u.auth_user_id IS NOT NULL
      LIMIT 1`;
    if (!students[0]) throw new NotFoundException("An active student account was not found.");

    const recoveryCode = randomBytes(24).toString("base64url");
    const tokenHash = createHash("sha256").update(recoveryCode, "utf8").digest("hex");
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtext(${studentId}), hashtext('student-password-reset'))`;
      await tx.$executeRaw`
        UPDATE public.auth_tokens
        SET used_at = now()
        WHERE user_id = ${studentId}::uuid AND purpose = 'password_reset' AND used_at IS NULL`;
      await tx.$executeRaw`
        INSERT INTO public.auth_tokens(user_id, purpose, token_hash, expires_at)
        VALUES(${studentId}::uuid, 'password_reset', ${tokenHash}, ${expiresAt})`;
      await tx.$executeRaw`
        INSERT INTO public.audit_logs(actor_user_id, organization_id, action, target_type, target_id, details)
        VALUES(${user.vistaUserId}::uuid, ${organizationId}::uuid, 'student.password_recovery.issued', 'student', ${studentId}::uuid, jsonb_build_object('expiresAt', ${expiresAt}))`;
    });
    return { recoveryCode, expiresAt: expiresAt.toISOString() };
  }

  private validateImportRow(kind: "teachers" | "students", row: ImportSchoolUserRowDto, emails: Set<string>, codes: Set<string>) {
    const errors: string[] = []; const email = row.email?.trim().toLowerCase(); const code = (kind === "teachers" ? row.employeeCode : row.studentCode)?.trim().toLowerCase();
    if (!row.firstName?.trim()) errors.push("First name is required."); if (!row.lastName?.trim()) errors.push("Last name is required.");
    if (kind === "teachers" && !email) errors.push("Teacher email is required."); if (kind === "teachers" && !row.employeeCode?.trim()) errors.push("Employee code is required.");
    if (kind === "students" && !row.studentCode?.trim()) errors.push("Student code is required."); if (kind === "students" && !row.gradeLevel?.trim()) errors.push("Grade level is required.");
    if (email && emails.has(email)) errors.push("Duplicate email in upload."); if (code && codes.has(code)) errors.push(`Duplicate ${kind === "teachers" ? "employee" : "student"} code in upload.`); if (email) emails.add(email); if (code) codes.add(code); return errors;
  }

  private async provisionImportRow(organizationId: string, kind: "teachers" | "students", row: ImportSchoolUserRowDto) {
    if (kind === "students") {
      const student = await this.studentProvisioning.provision(organizationId, row);
      return { status: student.status, setupCode: student.setupCode, temporaryPassword: student.status === "created" ? student.temporaryPassword : undefined, temporaryPasswordExpiresAt: student.status === "created" ? student.temporaryPasswordExpiresAt : undefined, credentialProvisioningPending: student.credentialProvisioningPending, name: `${row.firstName.trim()} ${row.lastName.trim()}`, studentCode: row.studentCode?.trim() };
    }
    const email = row.email?.trim().toLowerCase() || null; const code = (kind === "teachers" ? row.employeeCode : row.studentCode)!.trim(); const fullName = `${row.firstName.trim()} ${row.lastName.trim()}`;
    let authUserId: string | null = null;
    const roleCode = "instructor" as const; const accountState = "invited";
    let invitationSent = false;
    if (email) { const identity = await this.supabaseAdmin.invite(email, fullName, roleCode); authUserId = identity.id; invitationSent = !identity.alreadyExisted; }
    await this.prisma.$transaction(async tx => {
      const rows = await tx.$queryRaw<{ id: string }[]>`INSERT INTO public.users(auth_user_id,email,full_name,status,signup_method) VALUES(${authUserId}::uuid,${email},${fullName},'invited','admin_created') ON CONFLICT (auth_user_id) DO UPDATE SET full_name=EXCLUDED.full_name RETURNING id`;
      const userId = rows[0]?.id; if (!userId) throw new ImportProvisioningError("ACCOUNT_PROVISIONING_FAILED", "Domain user insert returned no row.");
      await tx.$executeRaw`INSERT INTO public.memberships(user_id,organization_id,role_id,status) SELECT ${userId}::uuid,${organizationId}::uuid,r.id,'active' FROM public.roles r WHERE r.code=${roleCode} ON CONFLICT(user_id,organization_id) DO UPDATE SET role_id=EXCLUDED.role_id,status='active'`;
      await tx.$executeRaw`INSERT INTO public.education_school_user_profiles(organization_id,user_id,person_type,employee_code,student_code,grade_level,guardian_email,account_state) VALUES(${organizationId}::uuid,${userId}::uuid,'teacher',${code},NULL,NULL,NULL,${accountState}) ON CONFLICT(organization_id,user_id) DO UPDATE SET employee_code=EXCLUDED.employee_code,account_state=EXCLUDED.account_state,updated_at=now()`;
    });
    return { status: "created" as const, invitationSent };
  }

  private async ensureSchoolCode(organizationId: string): Promise<string> {
    const current = await this.prisma.organizations.findUnique({ where: { id: organizationId }, select: { school_code: true } });
    if (!current) throw new NotFoundException("Organization was not found.");
    if (current.school_code) return current.school_code;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const candidate = `VST-${randomBytes(5).toString("hex").toUpperCase()}`;
      const updated = await this.prisma.$queryRaw<Array<{ school_code: string }>>`
        UPDATE public.organizations
        SET school_code=${candidate}
        WHERE id=${organizationId}::uuid AND school_code IS NULL
        RETURNING school_code`;
      if (updated[0]) return updated[0].school_code;
      const winner = await this.prisma.organizations.findUnique({ where: { id: organizationId }, select: { school_code: true } });
      if (winner?.school_code) return winner.school_code;
    }
    throw new ConflictException("A school code could not be allocated. Please retry the import.");
  }

  async eligibleRobots(user: AuthenticatedUser, classroomId: string) {
    const classroom = await this.classroomForAllocation(user, classroomId);
    return this.prisma.$queryRaw`SELECT DISTINCT r.id,r.name,r.serial_no AS "serialNo",r.model_name AS "modelName",r.status,EXISTS (SELECT 1 FROM public.learning_classroom_robot_allocations a WHERE a.classroom_id=${classroomId}::uuid AND a.robot_id=r.id) AS allocated FROM public.robots r JOIN public.org_entitlements e ON e.robot_id=r.id WHERE e.organization_id=${classroom.organization_id}::uuid AND e.resource_type='robot' AND e.valid_from<=now() AND (e.valid_to IS NULL OR e.valid_to>now()) AND r.status='available' AND ${ownerPermits("e")} ORDER BY r.name`;
  }

  /**
   * Adds a robot to a classroom. Allocation is many-to-many (a robot may serve several classrooms, a classroom may hold several robots) and grants
   * ELIGIBILITY only: exclusive use comes from a Classroom Lab Session. A repeated request for the same pair is refused as a duplicate.
   */
  async allocateRobot(user: AuthenticatedUser, classroomId: string, dto: AllocateClassroomRobotDto) {
    const classroom = await this.classroomForAllocation(user, classroomId);
    return this.prisma.$transaction(async (tx) => {
      // Recheck and lock both the resource and the entitlement in the same transaction as the insert.
      // Entitlement expiry/revocation or a status change before allocation must fail closed.
      const eligible = await tx.$queryRaw<{ id: string }[]>`SELECT r.id FROM public.robots r
        JOIN public.org_entitlements e ON e.robot_id=r.id
        WHERE r.id=${dto.robotId}::uuid AND r.status='available' AND e.organization_id=${classroom.organization_id}::uuid
          AND e.resource_type='robot' AND e.valid_from<=now() AND (e.valid_to IS NULL OR e.valid_to>now()) AND ${ownerPermits("e")}
        ORDER BY e.valid_from DESC LIMIT 1 FOR UPDATE OF r,e`;
      if (!eligible[0]) throw new NotFoundException("Robot was not eligible for this classroom.");
      const rows = await tx.$queryRaw<Array<{ id: string; classroom_id: string; robot_id: string; created_at: Date }>>`
        INSERT INTO public.learning_classroom_robot_allocations(classroom_id,robot_id,created_by_user_id)
        VALUES(${classroomId}::uuid,${dto.robotId}::uuid,${user.vistaUserId}::uuid)
        ON CONFLICT DO NOTHING RETURNING id,classroom_id,robot_id,created_at`;
      if (!rows[0]) {
        // A target-less ON CONFLICT works on both schemas (release compatibility with migration S): the pair already exists, or the pre-S
        // one-robot-per-classroom constraint still applies and a second robot cannot be added yet.
        const pair = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public.learning_classroom_robot_allocations WHERE classroom_id=${classroomId}::uuid AND robot_id=${dto.robotId}::uuid`;
        if (pair[0]) throw new ConflictException({ code: "ROBOT_ALREADY_ALLOCATED", message: "This robot is already allocated to this classroom." });
        throw new ConflictException({ code: "MULTI_ROBOT_ALLOCATION_NOT_ENABLED", message: "This classroom already has a robot. Several robots per classroom become available after the database migration." });
      }
      return rows;
    });
  }

  /**
   * Removes one robot from a classroom. Refused while that classroom holds an open Lab Session for the robot (active, ending or quarantined), so an
   * allocation change can never silently invalidate a supervised session or hand control to another classroom. End the Lab Session first.
   */
  async removeRobotAllocation(user: AuthenticatedUser, classroomId: string, robotId: string) {
    await this.classroomForAllocation(user, classroomId);
    const revoke = await this.twinRevocation?.prepare({ classroomId });   // resolved BEFORE the allocation changes
    const removed = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${robotId}::text, 0))`;
      const open = (await this.labSchema?.isReady() ?? true)
        ? await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public.classroom_lab_sessions WHERE classroom_id=${classroomId}::uuid AND robot_id=${robotId}::uuid AND state IN ('active','terminating','quarantined') LIMIT 1`
        : [];
      if (open[0]) throw new ConflictException({ code: "LAB_SESSION_OPEN", message: "End this classroom's Lab Session for the robot before removing its allocation." });
      return tx.$executeRaw`DELETE FROM public.learning_classroom_robot_allocations WHERE classroom_id=${classroomId}::uuid AND robot_id=${robotId}::uuid`;
    });
    if (!removed) throw new NotFoundException("Robot allocation was not found.");
    if (revoke) void revoke();
    return { removed: true };
  }

  private async classroomForAllocation(user: AuthenticatedUser, classroomId: string) {
    const classroom = await this.prisma.learning_classrooms.findFirst({ where: { id: classroomId }, select: { id: true, organization_id: true } });
    if (!classroom) throw new NotFoundException("Classroom was not found.");
    await this.assertOrganizationPermission(user, classroom.organization_id, "education.classroom.resource.allocate");
    return classroom;
  }

  private async assertOrganizationPermission(user: AuthenticatedUser, organizationId: string, permission: string) {
    if (this.scope.isSystemAdministrator(user)) return;
    const membership = user.memberships.find((item) => item.organizationId === organizationId && item.status === "active");
    if (!membership || !membership.permissions.includes(permission)) throw new NotFoundException("Organization was not found.");
  }

  private async assertOrganizationCourseAuthor(user: AuthenticatedUser, organizationId: string) {
    if (this.scope.canAuthorOrganization(user, organizationId)) return;
    const membership = user.memberships.find((item) => item.organizationId === organizationId && item.status === "active");
    if (!membership) throw new NotFoundException("Organization was not found.");
    throw new NotFoundException("Course was not found.");
  }

  private async assertClassroomUpdatePermission(user: AuthenticatedUser, organizationId: string, classroomId: string) {
    if (this.scope.isSystemAdministrator(user)) return;
    const membership = user.memberships.find((item) => item.organizationId === organizationId && item.status === "active");
    if (membership?.permissions.includes("education.classroom.manage")) return;
    if (!membership?.permissions.includes("learning.delivery.manage")) throw new NotFoundException("Organization was not found.");
    const teacherMembership = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT cm.id
      FROM public.learning_classroom_members cm
      WHERE cm.classroom_id=${classroomId}::uuid
        AND cm.user_id=${user.vistaUserId}::uuid
        AND cm.classroom_role IN ('teacher', 'teaching_assistant')
        AND cm.status='active'
        AND EXISTS (
          SELECT 1 FROM public.memberships m
          WHERE m.id=cm.membership_id AND m.organization_id=${organizationId}::uuid AND m.status='active'
        )
      LIMIT 1`;
    if (!teacherMembership.length) throw new NotFoundException("Classroom was not found.");
  }

  /** F04: the course's current content must be deliverable (same rule as publishing) before new delivery starts. Read-only. */
  private async assertCourseDeliverable(db: Parameters<typeof courseReadiness>[0], courseId: string, action: string) {
    const readiness = await courseReadiness(db, courseId);
    if (readiness.ready) return;
    throw new ConflictException({
      code: "COURSE_NOT_READY",
      message: readiness.modules === 0
        ? `This course has no modules yet. Offered course versions are locked, so publish a new version with content in the Course Builder and offer that version before you ${action}.`
        : `This course is not ready to deliver: ${readiness.notReadyModules} of ${readiness.modules} module(s) have no published lesson with a published activity. Offered course versions are locked, so publish a complete new version in the Course Builder and offer that version before you ${action}.`,
    });
  }

  private isUniqueViolation(error: unknown): error is { code: string } {
    return typeof error === "object" && error !== null && "code" in error && (error as { code: string }).code === "P2002";
  }
}
