import { PrismaService } from "../../common/database/prisma.service";
import { AuthenticatedUser } from "./auth/authenticated-user.interface";
import { IdentityService } from "./identity.service";

const currentUser: AuthenticatedUser = {
  authUserId: "auth-1",
  vistaUserId: "user-1",
  email: "login@example.test",
  status: "active",
  systemRoleCodes: [],
  systemPermissions: [],
  memberships: [],
};

const persistedUser = {
  id: "user-1",
  email: "student@example.test" as string | null,
  full_name: "Student One",
  status: "active",
  signup_method: "invited",
  email_verified_at: null,
  created_at: new Date("2026-10-01T00:00:00.000Z"),
  updated_at: new Date("2026-10-02T00:00:00.000Z"),
};

describe("IdentityService profile mapping", () => {
  const findUnique = jest.fn();
  const service = new IdentityService({ users: { findUnique } } as unknown as PrismaService);

  beforeEach(() => findUnique.mockReset());

  it("preserves a null email for a provisioned student profile", async () => {
    findUnique.mockResolvedValue({ ...persistedUser, email: null });

    await expect(service.getMe(currentUser)).resolves.toMatchObject({
      id: "user-1",
      email: null,
      fullName: "Student One",
    });
  });

  it("preserves the email for an email-backed profile", async () => {
    findUnique.mockResolvedValue(persistedUser);

    await expect(service.getMe(currentUser)).resolves.toMatchObject({
      id: "user-1",
      email: "student@example.test",
    });
  });
});

describe("IdentityService role context", () => {
  const service = new IdentityService({} as unknown as PrismaService);

  it("returns each membership's own permissions, never merged across schools", () => {
    const roles = service.getMyRoles({
      ...currentUser,
      memberships: [
        { id: "m1", organizationId: "o1", roleCode: "instructor", status: "active", permissions: ["learning.course.author"] },
        { id: "m2", organizationId: "o2", roleCode: "student", status: "active", permissions: ["learning.work.write"] },
      ],
    });
    expect(roles.memberships.map((m) => [m.organizationId, m.permissionCodes])).toEqual([
      ["o1", ["learning.course.author"]],
      ["o2", ["learning.work.write"]],
    ]);
  });
});
