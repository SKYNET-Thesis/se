import { ConflictException, NotFoundException } from "@nestjs/common";
import { EducationAdminService } from "./education-admin.service";
import { SchoolAdminQueryService } from "./school-admin-query.service";

/** Course offerings: one course can be delivered by many offerings (across and within schools); creation and listing stay tenant-scoped. */
describe("Course offerings", () => {
  const queryRaw = jest.fn();
  const createOffering = jest.fn();
  const scope = { isSystemAdministrator: jest.fn().mockReturnValue(false) };
  const tx = { $queryRaw: queryRaw, learning_course_offerings: { create: createOffering } };
  const prisma = { ...tx, $transaction: (work: (client: typeof tx) => unknown) => work(tx) };
  const service = new EducationAdminService(prisma as never, scope as never, {} as never, {} as never, {} as never);
  const queries = new SchoolAdminQueryService(prisma as never, scope as never);
  const admin = (organizationId: string, permissions: string[]) => ({
    authUserId: "a", vistaUserId: "user-1", email: "admin@school.test", status: "active", systemRoleCodes: [], systemPermissions: [],
    memberships: [{ id: "m", organizationId, roleCode: "school_admin", status: "active", permissions }],
  }) as never;
  beforeEach(() => { queryRaw.mockReset(); createOffering.mockReset(); scope.isSystemAdministrator.mockReturnValue(false); });

  describe("listing", () => {
    it("returns the school's offerings with the course, term, year and classroom count, scoped to that school", async () => {
      queryRaw.mockResolvedValue([{ id: "o1", code: "A", title: "Course", status: "draft", courseId: "c1", academicTerm: null, academicYear: null, classrooms: 0 }]);
      await expect(queries.offerings(admin("school-a", ["education.classroom.read"]), "school-a")).resolves.toEqual([expect.objectContaining({ courseId: "c1", classrooms: 0 })]);
      const sql = (queryRaw.mock.calls[0][0] as TemplateStringsArray).join("?");
      expect(sql).toContain('o.course_id AS "courseId"');
      expect(sql).toContain("o.organization_id=");
      expect(queryRaw.mock.calls[0][1]).toBe("school-a");                             // the organization id is the bound filter
    });
    it("adds effectiveStatus and courseReady without changing the persisted status, and keeps ended offerings listed (F01/F04)", async () => {
      queryRaw
        .mockResolvedValueOnce([
          { id: "ended", code: "E", status: "active", courseId: "c-ready", endAt: new Date("2020-06-30T00:00:00.000Z") },
          { id: "current", code: "C", status: "active", courseId: "c-ready", endAt: new Date("2099-06-30T00:00:00.000Z") },
          { id: "draft", code: "D", status: "draft", courseId: "c-empty", endAt: null },
          { id: "old", code: "O", status: "archived", courseId: "c-ready", endAt: new Date("2020-06-30T00:00:00.000Z") },
        ])
        .mockResolvedValueOnce([{ id: "m1", publishedActivities: 1, legacyCourse: false }])   // c-ready
        .mockResolvedValueOnce([]);                                                         // c-empty: no modules
      const rows = await queries.offerings(admin("school-a", ["education.classroom.read"]), "school-a") as Array<Record<string, unknown>>;
      expect(rows.map((row) => [row.id, row.status, row.effectiveStatus, row.courseReady])).toEqual([
        ["ended", "active", "ended", true],
        ["current", "active", "active", true],
        ["draft", "draft", "draft", false],
        ["old", "archived", "archived", true],
      ]);
      expect(queryRaw).toHaveBeenCalledTimes(3);   // one readiness read per distinct course
    });
    it("refuses another school's administrator and a member without the read permission (404, no data)", async () => {
      await expect(Promise.resolve().then(() => queries.offerings(admin("school-b", ["education.classroom.read"]), "school-a"))).rejects.toBeInstanceOf(NotFoundException);
      await expect(Promise.resolve().then(() => queries.offerings(admin("school-a", ["education.members.read"]), "school-a"))).rejects.toBeInstanceOf(NotFoundException);
      expect(queryRaw).not.toHaveBeenCalled();
    });
    it("lets a system administrator read any school's offerings", async () => {
      scope.isSystemAdministrator.mockReturnValue(true); queryRaw.mockResolvedValue([]);
      await expect(queries.offerings({ ...(admin("x", []) as object), systemRoleCodes: ["system_admin"] } as never, "school-a")).resolves.toEqual([]);
    });
  });

  describe("creation", () => {
    const dto = { courseId: "course-1", code: " FALL-1 ", title: " Fall class ", academicTerm: "Fall", academicYear: 2026 };
    const version = { id: "course-1", status: "published", organization_id: null, curriculum_locked: true };
    const mockOfferableCourse = () => queryRaw.mockResolvedValueOnce([version])
      .mockResolvedValueOnce([{ id: version.id, title: "SO-101" }])
      .mockResolvedValueOnce([{ id: "lesson-1", publishedActivities: 1, legacyCourse: false }]);
    it("creates a DRAFT offering of a published course for the caller's school, trimming input and never copying content", async () => {
      mockOfferableCourse(); createOffering.mockResolvedValue({ id: "o1" });
      await service.createCourseOffering(admin("school-a", ["education.classroom.manage"]), "school-a", dto);
      expect(createOffering).toHaveBeenCalledWith({ data: expect.objectContaining({ organization_id: "school-a", course_id: "course-1", code: "FALL-1", title: "Fall class", status: "draft" }) });
      expect(Object.keys(createOffering.mock.calls[0][0].data)).not.toEqual(expect.arrayContaining(["lessons", "sections", "content"]));   // a reference to the course, not a copy
    });
    it("supports several offerings of one course: a second code for the same course and school is accepted", async () => {
      mockOfferableCourse(); mockOfferableCourse(); createOffering.mockResolvedValue({ id: "o2" });
      const caller = admin("school-a", ["education.classroom.manage"]);
      await service.createCourseOffering(caller, "school-a", { ...dto, code: "FALL-1" });
      await service.createCourseOffering(caller, "school-a", { ...dto, code: "SPRING-1" });
      expect(createOffering).toHaveBeenCalledTimes(2);
    });
    it("rejects a course that is unpublished or belongs to another school (the lookup finds nothing)", async () => {
      queryRaw.mockResolvedValue([ { ...version, organization_id: "school-b" } ]);
      await expect(service.createCourseOffering(admin("school-a", ["education.classroom.manage"]), "school-a", dto)).rejects.toBeInstanceOf(NotFoundException);
      expect(createOffering).not.toHaveBeenCalled();
    });
    it("refuses a caller who is not a manager of that school: other school, or read-only permission", async () => {
      await expect(service.createCourseOffering(admin("school-b", ["education.classroom.manage"]), "school-a", dto)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.createCourseOffering(admin("school-a", ["education.classroom.read"]), "school-a", dto)).rejects.toBeInstanceOf(NotFoundException);
      expect(queryRaw).not.toHaveBeenCalled(); expect(createOffering).not.toHaveBeenCalled();
    });
    it("reports a duplicate code in the same school as a conflict", async () => {
      mockOfferableCourse(); createOffering.mockRejectedValue({ code: "P2002" });
      await expect(service.createCourseOffering(admin("school-a", ["education.classroom.manage"]), "school-a", dto)).rejects.toBeInstanceOf(ConflictException);
    });
    it("rejects stale course selections after a new release", async () => {
      queryRaw.mockResolvedValueOnce([version]).mockResolvedValueOnce([]);
      await expect(service.createCourseOffering(admin("school-a", ["education.classroom.manage"]), "school-a", dto))
        .rejects.toThrow(/newer course version/);
      expect(createOffering).not.toHaveBeenCalled();
    });
  });
});
