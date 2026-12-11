import { createHash } from "node:crypto";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { EducationAdminService } from "./education-admin.service";
import { ImportProvisioningError } from "./import-errors";

const baseUser = {
  authUserId: "auth-1", vistaUserId: "user-1", email: "admin@school.test", status: "active",
  systemRoleCodes: [], systemPermissions: [], memberships: [],
};

describe("EducationAdminService organization boundaries", () => {
  const queryRaw = jest.fn();
  const createClassroom = jest.fn();
  const findClassroom = jest.fn();
  const transaction = jest.fn();
  const transactionQueryRaw = jest.fn();
  const scope = { isSystemAdministrator: jest.fn() };
  const supabaseAdmin = { invite: jest.fn() };
  const studentProvisioning = { provision: jest.fn() };
  const synchronizeIfDeliverable = jest.fn().mockResolvedValue([]);
  const service = new EducationAdminService({ $queryRaw: queryRaw, $transaction: transaction, learning_classroom_robot_allocations: { findUnique: jest.fn().mockResolvedValue(null) }, learning_classrooms: { findFirst: findClassroom }, memberships: { findFirst: jest.fn() }, learning_classroom_members: { upsert: jest.fn() } } as never, scope as never, supabaseAdmin as never, studentProvisioning as never, { synchronizeIfDeliverable } as never);

  beforeEach(() => { queryRaw.mockReset(); transactionQueryRaw.mockReset().mockResolvedValue([{ id: "allocation-a", classroom_id: "class-a", robot_id: "robot-a" }]); transaction.mockReset().mockImplementation(async (callback) => callback({ $queryRaw: transactionQueryRaw, learning_classrooms: { create: createClassroom } })); createClassroom.mockReset(); findClassroom.mockReset().mockResolvedValue({ id: "class-a", organization_id: "school-a" }); scope.isSystemAdministrator.mockReset().mockReturnValue(false); });

  it("allows a school administrator to read members in the organization carrying the permission", async () => {
    queryRaw.mockResolvedValue([]);
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.members.read"] }] };
    await expect(service.members(user, "school-a")).resolves.toEqual([]);
  });

  it("does not reveal members of another school even when the permission exists elsewhere", async () => {
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.members.read"] }] };
    await expect(service.members(user, "school-b")).rejects.toBeInstanceOf(NotFoundException);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("allows only the existing system administrator authority across organizations", async () => {
    scope.isSystemAdministrator.mockReturnValue(true);
    queryRaw.mockResolvedValue([]);
    await expect(service.members(baseUser, "school-b")).resolves.toEqual([]);
  });

  it("allows classroom reads only in the school administrator's own organization", async () => {
    queryRaw.mockResolvedValue([]);
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.read"] }] };
    await expect(service.classrooms(user, "school-a")).resolves.toEqual([]);
    await expect(service.classrooms(user, "school-b")).rejects.toBeInstanceOf(NotFoundException);
  });

  it("does not allow a school administrator to read another school's classroom roster", async () => {
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.members.read"] }] };
    await expect(service.classroomMembers(user, "school-b", "class-b")).rejects.toBeInstanceOf(NotFoundException);
  });

  it("creates a classroom only in the authorized organization and only from its offering", async () => {
    transactionQueryRaw.mockResolvedValueOnce([{ id: "offering-a", course_id: "course-a", end_at: null }]);
    transactionQueryRaw.mockResolvedValueOnce([{ id: "m1", publishedActivities: 1, legacyCourse: false }]);   // F04: the course content is deliverable
    createClassroom.mockResolvedValue({ id: "class-a", organization_id: "school-a" });
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.manage"] }] };
    await expect(service.createClassroom(user, "school-a", { offeringId: "offering-a", name: "Class A", code: "A" })).resolves.toMatchObject({ id: "class-a" });
    expect(transactionQueryRaw.mock.calls[0].slice(1)).toEqual(["offering-a", "school-a"]);
    expect(transactionQueryRaw.mock.calls[0][0].join(" ")).toContain("FOR SHARE OF o");
    expect(transactionQueryRaw.mock.calls[0][0].join(" ")).toContain("o.end_at");   // F01/F04: end date and course are read to refuse ended or unready offerings
    expect(transactionQueryRaw.mock.calls[1].slice(1)).toEqual(["course-a"]);
    await expect(service.createClassroom(user, "school-b", { offeringId: "offering-a", name: "Class B", code: "B" })).rejects.toBeInstanceOf(NotFoundException);
    expect(createClassroom).toHaveBeenCalledTimes(1);
  });

  it("rejects a classroom built on an inactive or unpublished offering", async () => {
    transactionQueryRaw.mockResolvedValue([]);
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.manage"] }] };
    await expect(service.createClassroom(user, "school-a", { offeringId: "offering-a", name: "Class A", code: "A" })).rejects.toBeInstanceOf(NotFoundException);
    expect(createClassroom).not.toHaveBeenCalled();
  });

  it("rejects a whitespace-only classroom name or code", async () => {
    transactionQueryRaw.mockResolvedValue([{ id: "offering-a" }]);
    createClassroom.mockResolvedValue({ id: "class-a", organization_id: "school-a" });
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.manage"] }] };
    await expect(service.createClassroom(user, "school-a", { offeringId: "offering-a", name: "   ", code: "A" })).rejects.toBeInstanceOf(BadRequestException);
    expect(createClassroom).not.toHaveBeenCalled();
  });

  it("rejects allocation before mutating when the school administrator lacks the allocation permission", async () => {
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.manage"] }] };
    await expect(service.allocateRobot(user, "class-a", { robotId: "robot-a" })).rejects.toBeInstanceOf(NotFoundException);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("persists one allocation for an entitled robot", async () => {
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.resource.allocate"] }] };
    await expect(service.allocateRobot(user, "class-a", { robotId: "robot-a" })).resolves.toMatchObject([{ robot_id: "robot-a" }]);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transactionQueryRaw.mock.calls[0][0].join(" ")).toContain("r.status='available'");
    expect(transactionQueryRaw.mock.calls[0][0].join(" ")).toContain("e.resource_type='robot'");
    expect(transactionQueryRaw.mock.calls[0][0].join(" ")).toContain("FOR UPDATE OF r,e");
    expect(transactionQueryRaw).toHaveBeenCalledTimes(2);
  });

  it("rejects an entitlement revoked between listing and allocation without writing", async () => {
    transactionQueryRaw.mockResolvedValueOnce([]);
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.resource.allocate"] }] };
    await expect(service.allocateRobot(user, "class-a", { robotId: "robot-a" })).rejects.toBeInstanceOf(NotFoundException);
    expect(transactionQueryRaw).toHaveBeenCalledTimes(1);
  });

  it("rejects a school administrator from another organization before mutation", async () => {
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.resource.allocate"] }] };
    findClassroom.mockResolvedValue({ id: "class-b", organization_id: "school-b" });
    await expect(service.allocateRobot(user, "class-b", { robotId: "robot-a" })).rejects.toBeInstanceOf(NotFoundException);
    expect(queryRaw).not.toHaveBeenCalled(); expect(transaction).not.toHaveBeenCalled();
  });

  it.each(["instructor", "student", "teaching_assistant"])("rejects %s allocation attempts", async (roleCode) => {
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode, status: "active", permissions: [] }] };
    await expect(service.allocateRobot(user, "class-a", { robotId: "robot-a" })).rejects.toBeInstanceOf(NotFoundException);
    expect(queryRaw).not.toHaveBeenCalled(); expect(transaction).not.toHaveBeenCalled();
  });

  it("rejects a robot without a current entitlement before mutation", async () => {
    transactionQueryRaw.mockResolvedValueOnce([]);
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.resource.allocate"] }] };
    await expect(service.allocateRobot(user, "class-a", { robotId: "robot-a" })).rejects.toBeInstanceOf(NotFoundException);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transactionQueryRaw).toHaveBeenCalledTimes(1);
  });

  it("uses the single-row upsert transaction for replacement and repeated allocation", async () => {
    queryRaw.mockResolvedValue([{ id: "robot-b" }]);
    const user = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.resource.allocate"] }] };
    await service.allocateRobot(user, "class-a", { robotId: "robot-b" });
    await service.allocateRobot(user, "class-a", { robotId: "robot-b" });
    expect(transaction).toHaveBeenCalledTimes(2);
  });
});

describe("EducationAdminService role derivation and provisioning scope", () => {
  const findClassroom = jest.fn().mockResolvedValue({ id: "class-a", organization_id: "school-a" });
  const findMembership = jest.fn(); const upsert = jest.fn(); const queryRaw = jest.fn(); const invite = jest.fn();
  const findOrganization = jest.fn();
  const scope = { isSystemAdministrator: jest.fn().mockReturnValue(false) };
  const synchronizeIfDeliverable = jest.fn().mockResolvedValue([]);
  const service = new EducationAdminService({ $queryRaw: queryRaw, organizations: { findUnique: findOrganization }, learning_classrooms: { findFirst: findClassroom }, memberships: { findFirst: findMembership }, learning_classroom_members: { upsert }, $transaction: jest.fn(async (work: (tx: unknown) => unknown) => work({ learning_classroom_members: { upsert } })) } as never, scope as never, { invite } as never, { provision: jest.fn().mockResolvedValue({ status: "unchanged" }) } as never, { lockClassroomIn: jest.fn().mockResolvedValue({ id: "class-a", organization_id: "school-a", offering_id: "offering-a", status: "active" }), synchronizeIfDeliverableIn: synchronizeIfDeliverable } as never);
  const schoolAdmin = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.members.manage", "education.members.provision"] }] };

  beforeEach(() => { findMembership.mockReset(); upsert.mockReset().mockResolvedValue({ id: "cm-1" }); queryRaw.mockReset(); findOrganization.mockReset().mockResolvedValue({ school_code: "VST-SCHOOL" }); invite.mockReset(); });

  it.each([["student", "student"], ["instructor", "teacher"], ["teaching_assistant", "teaching_assistant"]])("derives %s membership as classroom role %s", async (organizationRole, classroomRole) => {
    findMembership.mockResolvedValue({ id: "membership-a", status: "active", roles: { code: organizationRole } });
    await service.upsertClassroomMember(schoolAdmin, "school-a", "class-a", { userId: "00000000-0000-4000-8000-000000000001" });
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ classroom_role: classroomRole }), update: expect.objectContaining({ classroom_role: classroomRole }) }));
  });

  describe("EducationAdminService course and classroom updates", () => {
    const findCourse = jest.fn();
    const updateCourse = jest.fn();
    const queryRaw = jest.fn();
    const findClassroom = jest.fn().mockResolvedValue({ id: "class-a" });
    const updateClassroom = jest.fn().mockResolvedValue({ id: "class-a", name: "Updated" });
    const scope = {
      isSystemAdministrator: jest.fn().mockReturnValue(false),
      canAuthorOrganization: jest.fn((user: { memberships: Array<{ organizationId: string; status: string; permissions: string[] }> }, organizationId: string) => user.memberships.some((membership) => membership.organizationId === organizationId && membership.status === "active" && membership.permissions.includes("learning.course.author"))),
    };
    const service = new EducationAdminService({
      $queryRaw: queryRaw,
      learning_courses: { findFirst: findCourse, update: updateCourse },
      learning_classrooms: { findFirst: findClassroom, update: updateClassroom },
    } as never, scope as never, {} as never, {} as never, {} as never);

    const schoolAdmin = {
      ...baseUser,
      memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.manage", "learning.course.author"] }],
    };
    const teacher = {
      ...baseUser,
      vistaUserId: "teacher-1",
      memberships: [{ id: "m-2", organizationId: "school-a", roleCode: "instructor", status: "active", permissions: ["learning.delivery.manage"] }],
    };

    beforeEach(() => {
      findCourse.mockReset();
      updateCourse.mockReset().mockResolvedValue({ id: "course-a", title: "Updated" });
      queryRaw.mockReset();
      findClassroom.mockReset().mockResolvedValue({ id: "class-a" });
      updateClassroom.mockClear();
    });

    it("updates an organization-owned course and never a course from another organization", async () => {
      findCourse.mockResolvedValueOnce({ id: "course-a" }).mockResolvedValueOnce(null);
      await expect(service.updateCourse(schoolAdmin, "school-a", "course-a", { title: " Updated ", description: " Details " }))
        .resolves.toMatchObject({ id: "course-a" });
      expect(updateCourse).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: "course-a" },
        data: expect.objectContaining({ title: "Updated", description: "Details" }),
      }));
      await expect(service.updateCourse(schoolAdmin, "school-a", "course-b", { title: "Nope" })).rejects.toBeInstanceOf(NotFoundException);
      expect(updateCourse).toHaveBeenCalledTimes(1);
    });

    it("does not treat classroom management or delivery permissions as course authoring", async () => {
      const deliveryManager = {
        ...baseUser,
        memberships: [{ id: "m-3", organizationId: "school-a", roleCode: "instructor", status: "active", permissions: ["education.classroom.manage", "learning.delivery.manage"] }],
      };
      await expect(service.courses(deliveryManager, "school-a")).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.updateCourse(deliveryManager, "school-a", "course-a", { title: "Nope" })).rejects.toBeInstanceOf(NotFoundException);
      expect(findCourse).not.toHaveBeenCalled();
    });

    it("lists current versions only for the school the author requested", async () => {
      queryRaw.mockResolvedValue([{ id: 'course-a', version_number: 2 }]);
      await expect(service.courses(schoolAdmin, 'school-b')).rejects.toBeInstanceOf(NotFoundException);
      expect(queryRaw).not.toHaveBeenCalled();
      await expect(service.courses(schoolAdmin, 'school-a')).resolves.toEqual([{ id: 'course-a', version_number: 2 }]);
      const [query, organizationId] = queryRaw.mock.calls[0];
      expect(query.join('')).toContain('c.organization_id =');
      expect(query.join('')).toContain('c.version_number');
      expect(organizationId).toBe('school-a');
    });

    it("allows an assigned teacher to update classroom metadata but not an unassigned classroom", async () => {
      queryRaw.mockResolvedValueOnce([{ id: "member-a" }]).mockResolvedValueOnce([]);
      await expect(service.updateClassroom(teacher, "school-a", "class-a", { name: "Updated" }))
        .resolves.toMatchObject({ id: "class-a" });
      await expect(service.updateClassroom(teacher, "school-a", "class-b", { name: "Nope" })).rejects.toBeInstanceOf(NotFoundException);
      expect(updateClassroom).toHaveBeenCalledTimes(1);
    });
  });

  it("enrolls an added student for the classroom course but not an instructor", async () => {
    synchronizeIfDeliverable.mockClear();
    findMembership.mockResolvedValue({ id: "membership-a", status: "active", roles: { code: "instructor" } });
    await service.upsertClassroomMember(schoolAdmin, "school-a", "class-a", { userId: "00000000-0000-4000-8000-000000000001" });
    expect(synchronizeIfDeliverable).not.toHaveBeenCalled();
    findMembership.mockResolvedValue({ id: "membership-a", status: "active", roles: { code: "student" } });
    await service.upsertClassroomMember(schoolAdmin, "school-a", "class-a", { userId: "00000000-0000-4000-8000-000000000001" });
    expect(synchronizeIfDeliverable).toHaveBeenCalledWith(expect.anything(), "class-a");
  });

  describe("EducationAdminService removeClassroomStaff", () => {
    const findMemberForStaff = jest.fn();
    const updateMember = jest.fn().mockResolvedValue({ id: "cm-staff-1" });
    const lockClassroom = jest.fn().mockResolvedValue({ id: "class-a", organization_id: "school-a", offering_id: "offering-a", status: "active" });
    const releaseIn = jest.fn();
    const staffService = new EducationAdminService(
      { $queryRaw: jest.fn(), learning_classrooms: { findFirst: jest.fn() }, memberships: { findFirst: jest.fn() }, learning_classroom_members: { findFirst: findMemberForStaff, update: updateMember }, $transaction: jest.fn(async (work: (tx: unknown) => unknown) => work({ learning_classroom_members: { findFirst: findMemberForStaff, update: updateMember } })) } as never,
      { isSystemAdministrator: jest.fn().mockReturnValue(false) } as never,
      {} as never, {} as never,
      { lockClassroomIn: lockClassroom, releaseIn } as never,
    );
    const admin = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.classroom.members.manage"] }] };
    const taOnly = { ...baseUser, memberships: [{ id: "m-2", organizationId: "school-a", roleCode: "teaching_assistant", status: "active", permissions: ["learning.delivery.manage"] }] };

    beforeEach(() => { findMemberForStaff.mockReset(); updateMember.mockReset().mockResolvedValue({ id: "cm-staff-1" }); releaseIn.mockReset(); });

    it("removes an active teacher from the classroom and returns { removed: true }", async () => {
      findMemberForStaff.mockResolvedValue({ id: "cm-staff-1" });
      await expect(staffService.removeClassroomStaff(admin, "school-a", "class-a", "00000000-0000-4000-8000-000000000002")).resolves.toEqual({ removed: true });
      expect(updateMember).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "cm-staff-1" }, data: expect.objectContaining({ status: "removed" }) }));
    });

    it("removes an active teaching assistant from the classroom", async () => {
      findMemberForStaff.mockResolvedValue({ id: "cm-staff-2" });
      await expect(staffService.removeClassroomStaff(admin, "school-a", "class-a", "00000000-0000-4000-8000-000000000003")).resolves.toEqual({ removed: true });
      expect(updateMember).toHaveBeenCalledTimes(1);
    });

    it("throws NotFoundException when the target is not an active staff member", async () => {
      findMemberForStaff.mockResolvedValue(null);
      await expect(staffService.removeClassroomStaff(admin, "school-a", "class-a", "00000000-0000-4000-8000-000000000004")).rejects.toBeInstanceOf(NotFoundException);
      expect(updateMember).not.toHaveBeenCalled();
    });

    it("rejects a caller without education.classroom.members.manage before touching the DB", async () => {
      await expect(staffService.removeClassroomStaff(taOnly, "school-a", "class-a", "00000000-0000-4000-8000-000000000002")).rejects.toBeInstanceOf(NotFoundException);
      expect(findMemberForStaff).not.toHaveBeenCalled();
      expect(updateMember).not.toHaveBeenCalled();
    });

    it("does not release enrollments when removing staff", async () => {
      findMemberForStaff.mockResolvedValue({ id: "cm-staff-1" });
      await staffService.removeClassroomStaff(admin, "school-a", "class-a", "00000000-0000-4000-8000-000000000002");
      expect(releaseIn).not.toHaveBeenCalled();
    });
  });

  it('edits only supported classroom metadata within the administrator school', async () => {
    const update = jest.fn().mockResolvedValue({ id: 'class-a', name: 'Updated' });
    const editService = new EducationAdminService(
      { learning_classrooms: { findFirst: findClassroom, update } } as never,
      scope as never, {} as never, {} as never, {} as never,
    );
    const admin = { ...schoolAdmin, memberships: [{ ...schoolAdmin.memberships[0], permissions: ['education.classroom.manage'] }] };
    await expect(editService.updateClassroom(admin, 'school-a', 'class-a', { name: 'Updated', description: 'New details', capacity: 30 }))
      .resolves.toMatchObject({ name: 'Updated' });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'class-a' }, data: expect.objectContaining({ name: 'Updated', description: 'New details', capacity: 30 }) }));
    await editService.updateClassroom(admin, 'school-a', 'class-a', { description: '', capacity: null });
    expect(update).toHaveBeenLastCalledWith({ where: { id: 'class-a' }, data: { description: null, capacity: null } });
  });

  it("rejects an unsupported organization role", async () => {
    findMembership.mockResolvedValue({ id: "membership-a", status: "active", roles: { code: "school_admin" } });
    await expect(service.upsertClassroomMember(schoolAdmin, "school-a", "class-a", { userId: "00000000-0000-4000-8000-000000000001" })).rejects.toBeInstanceOf(ConflictException);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("reports which student codes already exist in the school, comparing without regard to case or spaces", async () => {
    queryRaw.mockResolvedValue([{ code: "s1" }]);
    await expect(service.existingStudentCodes(schoolAdmin, "school-a", [" S1 ", "S2", "s1"])).resolves.toEqual({ existing: ["s1"] });
    expect(queryRaw.mock.calls[0].slice(1)).toEqual(["school-a", ["s1", "s2"]]);
  });

  it("does not disclose another school's student codes", async () => {
    await expect(service.existingStudentCodes(schoolAdmin, "school-b", ["S1"])).rejects.toBeInstanceOf(NotFoundException);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("rejects provisioning outside the authenticated organization before mutation", async () => {
    await expect(service.importUsers(schoolAdmin, "school-b", { kind: "students", rows: [{ firstName: "Bao", lastName: "Ngoc", studentCode: "S1", gradeLevel: "Grade 3" }] })).rejects.toBeInstanceOf(NotFoundException);
    expect(queryRaw).not.toHaveBeenCalled(); expect(invite).not.toHaveBeenCalled();
  });

  it.each(["instructor", "student"])("rejects %s user provisioning", async roleCode => {
    const actor = { ...baseUser, memberships: [{ id: "m-2", organizationId: "school-a", roleCode, status: "active", permissions: [] }] };
    await expect(service.importUsers(actor, "school-a", { kind: "students", rows: [{ firstName: "Bao", lastName: "Ngoc", studentCode: "S1", gradeLevel: "Grade 3" }] })).rejects.toBeInstanceOf(NotFoundException);
    expect(queryRaw).not.toHaveBeenCalled(); expect(invite).not.toHaveBeenCalled();
  });

  it("rejects invalid rows server-side without provisioning", async () => {
    const result = await service.importUsers(schoolAdmin, "school-a", { kind: "students", rows: [{ firstName: "Bao", lastName: "Ngoc" }] });
    expect(result).toMatchObject({ processed: 1, created: 0, failed: 1 });
    expect(result.results[0].message).toContain("Student code is required");
    expect(queryRaw).not.toHaveBeenCalled(); expect(invite).not.toHaveBeenCalled();
  });

  it("returns unchanged for an existing organization-scoped student code", async () => {
    queryRaw.mockResolvedValue([{ code: "vista-stu-001" }]);
    const result = await service.importUsers(schoolAdmin, "school-a", { kind: "students", rows: [{ firstName: "Bao", lastName: "Ngoc", studentCode: "VISTA-STU-001", gradeLevel: "Grade 3" }] });
    expect(result).toMatchObject({ processed: 1, created: 0, unchanged: 1, failed: 0 });
    expect(invite).not.toHaveBeenCalled();
  });
});

describe("EducationAdminService school user provisioning", () => {
  const queryRaw = jest.fn(); const transaction = jest.fn(); const invite = jest.fn(); const provision = jest.fn();
  const findOrganization = jest.fn();
  const prisma = { $queryRaw: queryRaw, $transaction: transaction, organizations: { findUnique: findOrganization } };
  const scope = { isSystemAdministrator: jest.fn().mockReturnValue(false) };
  const synchronizeIfDeliverable = jest.fn().mockResolvedValue([]);
  const service = new EducationAdminService(prisma as never, scope as never, { invite } as never, { provision } as never, { synchronizeIfDeliverable } as never);
  const actor = { ...baseUser, memberships: [{ id: "m-1", organizationId: "school-a", roleCode: "school_admin", status: "active", permissions: ["education.members.provision"] }] };

  beforeEach(() => { queryRaw.mockReset().mockResolvedValue([]); findOrganization.mockReset().mockResolvedValue({ school_code: "VST-SCHOOL" }); invite.mockReset(); provision.mockReset().mockResolvedValue({ userId: "user-new", status: "created", setupCode: "one-time-code" }); transaction.mockReset(); });

  it("provisions a no-email student and returns its one-time setup code", async () => {
    const row = { firstName: "Bao", lastName: "Ngoc", studentCode: "VISTA-STU-001", gradeLevel: "Grade 3", guardianEmail: "parent@example.com" };
    const result = await service.importUsers(actor, "school-a", { kind: "students", rows: [row] });
    expect(result).toMatchObject({ created: 1, failed: 0, schoolCode: "VST-SCHOOL", results: [{ setupCode: "one-time-code" }] });
    expect(provision).toHaveBeenCalledWith("school-a", row);
    expect(invite).not.toHaveBeenCalled();
  });

  it("issues a scoped, expiring password recovery code and stores only its hash", async () => {
    queryRaw.mockResolvedValue([{ id: "student-1" }]);
    const txQueryRaw = jest.fn().mockResolvedValue([{ locked: 1 }]);
    const txExecuteRaw = jest.fn().mockResolvedValue(1);
    transaction.mockImplementation(callback => callback({ $queryRaw: txQueryRaw, $executeRaw: txExecuteRaw }));

    const before = Date.now();
    const result = await service.issueStudentPasswordRecovery(actor, "school-a", "student-1");
    const expiresAt = new Date(result.expiresAt).getTime();

    expect(result.recoveryCode).toHaveLength(32);
    expect(expiresAt).toBeGreaterThanOrEqual(before + 30 * 60 * 1000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 30 * 60 * 1000);
    expect(txExecuteRaw).toHaveBeenCalledTimes(3);
    expect(txExecuteRaw.mock.calls[1]).toContain(createHash("sha256").update(result.recoveryCode, "utf8").digest("hex"));
    expect(txExecuteRaw.mock.calls.flat()).not.toContain(result.recoveryCode);
    expect(txExecuteRaw.mock.calls[2][0].join(" ")).toContain("student.password_recovery.issued");
    expect(queryRaw.mock.calls[0][0].join(" ")).toContain("p.account_state = 'active'");
  });

  it("does not issue a password recovery code without the school provisioning permission", async () => {
    const otherActor = { ...baseUser, memberships: [{ id: "m-2", organizationId: "school-a", roleCode: "teacher", status: "active", permissions: [] }] };

    await expect(service.issueStudentPasswordRecovery(otherActor, "school-a", "student-1")).rejects.toBeInstanceOf(NotFoundException);

    expect(queryRaw).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("keeps student contact email separate from the provider login identifier", async () => {
    const row = { firstName: "Minh", lastName: "Khoa", studentCode: "VISTA-STU-003", gradeLevel: "Grade 7", email: "minh@example.com" };
    const result = await service.importUsers(actor, "school-a", { kind: "students", rows: [row] });
    expect(provision).toHaveBeenCalledWith("school-a", row); expect(result).toMatchObject({ created: 1, failed: 0 }); expect(invite).not.toHaveBeenCalled();
  });

  it("never returns a temporary password for a student that was not created in this operation", async () => {
    provision.mockResolvedValueOnce({ status: "unchanged", temporaryPassword: "Stale-Pw1", temporaryPasswordExpiresAt: "2030-01-01T00:00:00Z" });
    provision.mockResolvedValueOnce({ status: "created", temporaryPassword: "Fresh-Pw2", temporaryPasswordExpiresAt: "2030-01-01T00:00:00Z" });
    const rows = [{ firstName: "Old", lastName: "Student", studentCode: "S-OLD", gradeLevel: "7" }, { firstName: "New", lastName: "Student", studentCode: "S-NEW", gradeLevel: "7" }];
    const result = await service.importUsers(actor, "school-a", { kind: "students", rows });
    expect(result.results[0]).toMatchObject({ status: "unchanged", temporaryPassword: undefined, temporaryPasswordExpiresAt: undefined });
    expect(result.results[1]).toMatchObject({ status: "created", temporaryPassword: "Fresh-Pw2" });
  });

  it("returns a safe classified account setup failure", async () => {
    const { ImportProvisioningError } = await import("./import-errors"); provision.mockRejectedValue(new ImportProvisioningError("ACCOUNT_PROVISIONING_FAILED", "raw Supabase provider failure"));
    const result = await service.importUsers(actor, "school-a", { kind: "students", rows: [{ firstName: "Minh", lastName: "Khoa", studentCode: "S3", gradeLevel: "7", email: "minh@example.com" }] });
    expect(result.results[0]).toMatchObject({ status: "failed", code: "ACCOUNT_PROVISIONING_FAILED", message: "We couldn't create this account. Please try again." });
    expect(JSON.stringify(result)).not.toMatch(/Supabase|SMTP|queryRaw|23514/);
  });

  it("returns a safe database failure without raw infrastructure details", async () => {
    provision.mockRejectedValue(new Error("Invalid prisma.$queryRaw ERROR 23514 users_signup_method_check"));
    const result = await service.importUsers(actor, "school-a", { kind: "students", rows: [{ firstName: "Bao", lastName: "Ngoc", studentCode: "S1", gradeLevel: "3" }] });
    expect(result.results[0]).toMatchObject({ status: "failed", code: "DATABASE_WRITE_FAILED", message: "We couldn't save this user. Please try again." });
    expect(JSON.stringify(result)).not.toMatch(/prisma|23514|constraint/i);
  });

  it("prefetches existing student codes once for an idempotent 20-row reimport", async () => {
    provision.mockResolvedValue({ userId: "user-existing", status: "unchanged" });
    const rows = Array.from({ length: 20 }, (_, index) => ({
      firstName: "Student",
      lastName: String(index + 1),
      studentCode: `VISTA-BULK-STU-${String(index + 1).padStart(3, "0")}`,
      gradeLevel: `Grade ${(index % 5) + 3}`,
    }));
    queryRaw.mockResolvedValue(rows.map(row => ({ code: row.studentCode.toLowerCase() })));

    const result = await service.importUsers(actor, "school-a", { kind: "students", rows });

    expect(result).toMatchObject({ processed: 20, created: 0, unchanged: 20, failed: 0 });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(provision).toHaveBeenCalledTimes(20);
    expect(invite).not.toHaveBeenCalled();
  });

  it("prefetches existing teacher codes once for an idempotent five-row reimport", async () => {
    const rows = Array.from({ length: 5 }, (_, index) => ({
      firstName: "Teacher",
      lastName: String(index + 1),
      employeeCode: `VISTA-BULK-TEA-${String(index + 1).padStart(3, "0")}`,
      email: `teacher${index + 1}@school.test`,
    }));
    queryRaw.mockResolvedValue(rows.map(row => ({ code: row.employeeCode.toLowerCase() })));

    const result = await service.importUsers(actor, "school-a", { kind: "teachers", rows });

    expect(result).toMatchObject({ processed: 5, created: 0, unchanged: 5, failed: 0 });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(transaction).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
  });
  it("returns what a teacher onboarding file needs for every row, and no secret", async () => {
    queryRaw.mockResolvedValue([{ code: "t-old" }]);
    transaction.mockImplementation(async (work: (tx: unknown) => unknown) => work({ $queryRaw: jest.fn().mockResolvedValue([{ id: "user-new" }]), $executeRaw: jest.fn().mockResolvedValue(1) }));
    invite
      .mockResolvedValueOnce({ id: "auth-new" })
      .mockResolvedValueOnce({ id: "auth-known", alreadyExisted: true })
      .mockRejectedValueOnce(new ImportProvisioningError("ACCOUNT_INVITE_RATE_LIMITED", "Invite HTTP 429"));
    const teacher = (code: string) => ({ firstName: "An", lastName: code, employeeCode: code, email: `${code}@School.test` });

    const result = await service.importUsers(actor, "school-a", { kind: "teachers", rows: [teacher("T-new"), teacher("T-known"), teacher("T-limit"), teacher("T-old"), { firstName: "No", lastName: "Mail", employeeCode: "T-bad" }] });

    const file = result.results.map(({ name, email, employeeCode, status, emailStatus }) => ({ name, email, employeeCode, status, emailStatus }));
    expect(file).toEqual([
      { name: "An T-new", email: "t-new@school.test", employeeCode: "T-new", status: "created", emailStatus: "sent" },
      { name: "An T-known", email: "t-known@school.test", employeeCode: "T-known", status: "created", emailStatus: "skipped" },
      { name: "An T-limit", email: "t-limit@school.test", employeeCode: "T-limit", status: "failed", emailStatus: "failed" },
      { name: "An T-old", email: "t-old@school.test", employeeCode: "T-old", status: "unchanged", emailStatus: "skipped" },
      { name: "No Mail", email: undefined, employeeCode: "T-bad", status: "failed", emailStatus: "skipped" },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/password|token|https?:|setupCode/i);
  });

});
