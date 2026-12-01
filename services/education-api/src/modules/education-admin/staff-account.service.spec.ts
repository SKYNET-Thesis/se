import { ConflictException, NotFoundException, BadRequestException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { StaffAccountService, describePersistenceFailure } from "./staff-account.service";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const sysAdmin = { vistaUserId: "u-sys", authUserId: "a-sys", systemPermissions: ["org.manage"], memberships: [] } as never;
const schoolAdmin = (org = ORG) => ({ vistaUserId: "u-sa", authUserId: "a-sa", systemPermissions: [], memberships: [{ organizationId: org, status: "active", roleCode: "school_admin", permissions: ["education.members.provision"] }] }) as never;
const instructor = { vistaUserId: "u-in", authUserId: "a-in", systemPermissions: [], memberships: [{ organizationId: ORG, status: "active", roleCode: "instructor", permissions: [] }] } as never;
const scope = { isSystemAdministrator: (u: { systemPermissions: string[] }) => u.systemPermissions.includes("org.manage") } as never;

function harness(options: { mail?: "sent" | "failed" | "off"; duplicateEmail?: boolean; failInsert?: boolean; failError?: Error; alreadyExisted?: boolean; orgStatus?: string; target?: Record<string, unknown>; lastSignInAt?: string | null; created?: boolean } = {}) {
  const logs: unknown[] = [];
  const writes: string[] = [];
  const tx = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => { const sql = strings.join("?"); if (sql.includes("INSERT INTO public.users")) { if (options.failInsert) throw options.failError ?? new Error("db down"); return [{ id: "new-user" }]; } if (sql.includes("RETURNING password_changed_at")) return [{ password_changed_at: new Date() }]; return []; }),
    $executeRaw: jest.fn(async (strings: TemplateStringsArray) => { writes.push(strings.join("?")); return 1; }),
  };
  const prisma = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      if (sql.includes("FROM public.organizations")) return [{ status: options.orgStatus ?? "active" }];
      if (sql.includes("lower(email)")) return options.duplicateEmail ? [{ id: "x" }] : [];
      if (sql.includes("lower(employee_code)")) return [];
      if (sql.includes("JOIN public.memberships m")) return options.target ? [options.target] : [];
      return [];
    }),
    $executeRaw: jest.fn(async (strings: TemplateStringsArray) => { writes.push(strings.join("?")); return 1; }),
    $transaction: jest.fn(async (work: (t: unknown) => unknown) => work(tx)),
  };
  const supabase = {
    createStaffIdentity: jest.fn(async () => ({ user: { id: "auth-new" }, created: options.created ?? true })),
    invite: jest.fn(async () => ({ id: "auth-invited", ...(options.alreadyExisted ? { alreadyExisted: true } : {}) })),
    deleteStudentIdentity: jest.fn(async () => undefined),
    setStudentPassword: jest.fn(async () => undefined),
    resendInvite: jest.fn(async () => undefined),
    getAuthUser: jest.fn(async () => ({ id: "auth-t", lastSignInAt: options.lastSignInAt ?? null })),
  };
  const mail = { isConfigured: () => options.mail !== "off" && options.mail !== undefined, send: jest.fn(async () => { if (options.mail === "failed") throw new Error("smtp down"); }) };
  const service = new StaffAccountService(prisma as never, scope, supabase as never, mail as never, { get: () => "https://skynex.best" } as never);
  (service as unknown as { logger: unknown }).logger = { error: (m: unknown) => logs.push(m), warn: (m: unknown) => logs.push(m), log: (m: unknown) => logs.push(m) };
  return { service, prisma, supabase, tx, logs, writes, mail };
}
const direct = { method: "direct" as const, role: "instructor" as const, fullName: "Ada Teacher", email: "Ada@School.Test", employeeCode: "E-1" };

describe("StaffAccountService", () => {
  const previous = process.env.STAFF_TEMP_PASSWORD_ENABLED;
  beforeEach(() => { process.env.STAFF_TEMP_PASSWORD_ENABLED = "true"; });
  afterAll(() => { if (previous === undefined) delete process.env.STAFF_TEMP_PASSWORD_ENABLED; else process.env.STAFF_TEMP_PASSWORD_ENABLED = previous; });

  it("creates a direct account and returns a strong, unique temporary password exactly once, never writing it to the database or logs", async () => {
    const a = harness(); const b = harness();
    const first = await a.service.create(schoolAdmin(), ORG, direct);
    const second = await b.service.create(schoolAdmin(), ORG, direct);
    expect(first.accountState).toBe("password_change_required");
    expect(first.temporaryPassword).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(first.temporaryPassword).not.toBe(second.temporaryPassword);
    expect(first.email).toBe("ada@school.test");
    expect(new Date(first.temporaryPasswordExpiresAt!).getTime()).toBeGreaterThan(Date.now());
    const persisted = JSON.stringify([a.tx.$queryRaw.mock.calls, a.tx.$executeRaw.mock.calls, a.logs]);
    expect(persisted).not.toContain(first.temporaryPassword!);
    expect(a.writes.join("\n")).toContain("account.created");
    expect(a.supabase.createStaffIdentity).toHaveBeenCalledWith("ada@school.test", first.temporaryPassword);
  });

  it("refuses cross-school provisioning, instructors provisioning anyone, and school admins creating school admins (no escalation)", async () => {
    await expect(harness().service.create(schoolAdmin(OTHER), ORG, direct)).rejects.toBeInstanceOf(NotFoundException);
    await expect(harness().service.create(instructor, ORG, direct)).rejects.toBeInstanceOf(NotFoundException);
    await expect(harness().service.create(schoolAdmin(), ORG, { ...direct, role: "school_admin", employeeCode: undefined })).rejects.toBeInstanceOf(NotFoundException);
    const ok = await harness().service.create(sysAdmin, ORG, { ...direct, role: "school_admin", employeeCode: undefined });
    expect(ok.role).toBe("school_admin");
  });

  it("rejects a duplicate e-mail and an identity that already exists without changing anything", async () => {
    const dup = harness({ duplicateEmail: true });
    await expect(dup.service.create(schoolAdmin(), ORG, direct)).rejects.toBeInstanceOf(ConflictException);
    expect(dup.supabase.createStaffIdentity).not.toHaveBeenCalled();
    const raced = harness({ created: false });
    await expect(raced.service.create(schoolAdmin(), ORG, direct)).rejects.toBeInstanceOf(ConflictException);
    expect(raced.supabase.deleteStudentIdentity).not.toHaveBeenCalled(); // an existing identity is never deleted
    expect(raced.prisma.$transaction).not.toHaveBeenCalled();
  });

  it("removes the Auth identity and reports failure when persistence fails (no half-created account, no false success)", async () => {
    const h = harness({ failInsert: true });
    await expect(h.service.create(schoolAdmin(), ORG, direct)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.supabase.deleteStudentIdentity).toHaveBeenCalledWith("auth-new");
    expect(JSON.stringify(h.logs)).not.toMatch(/[A-Za-z0-9_-]{32}/);
  });

  it("requires an employee code for instructors, rejects one for school admins, and closed/suspended schools", async () => {
    await expect(harness().service.create(schoolAdmin(), ORG, { ...direct, employeeCode: undefined })).rejects.toBeInstanceOf(BadRequestException);
    await expect(harness().service.create(sysAdmin, ORG, { ...direct, role: "school_admin" })).rejects.toBeInstanceOf(BadRequestException);
    await expect(harness({ orgStatus: "suspended" }).service.create(schoolAdmin(), ORG, direct)).rejects.toBeInstanceOf(ConflictException);
  });

  it("direct creation is refused while the staff flag (and so the server-side gate) is off; invitation does not depend on it", async () => {
    process.env.STAFF_TEMP_PASSWORD_ENABLED = "false";
    const h = harness();
    await expect(h.service.create(schoolAdmin(), ORG, direct)).rejects.toBeInstanceOf(ConflictException);
    expect(h.supabase.createStaffIdentity).not.toHaveBeenCalled();
    const invited = await h.service.create(schoolAdmin(), ORG, { ...direct, method: "invite" });
    expect(invited.accountState).toBe("invited");
    expect(invited.temporaryPassword).toBeUndefined();
    expect(h.supabase.invite).toHaveBeenCalledWith("ada@school.test", "Ada Teacher", "instructor");
  });

  it("cleans up an invitation whose application rows could not be saved", async () => {
    const h = harness({ failInsert: true });
    await expect(h.service.create(schoolAdmin(), ORG, { ...direct, method: "invite" })).rejects.toBeInstanceOf(BadRequestException);
    expect(h.supabase.deleteStudentIdentity).toHaveBeenCalledWith("auth-invited");
  });

  describe("recovery of existing accounts", () => {
    const pending = { id: "t1", auth_user_id: "auth-t", email: "p@school.test", full_name: "Pending", status: "invited", password_change_required: false, role_code: "instructor" };
    it("recovers a never-signed-in invited account in place (same auth id) and issues one-time credentials", async () => {
      const h = harness({ target: pending });
      const result = await h.service.recoverPending(schoolAdmin(), ORG, "t1");
      expect(h.supabase.setStudentPassword).toHaveBeenCalledWith("auth-t", result.temporaryPassword);
      expect(h.supabase.deleteStudentIdentity).not.toHaveBeenCalled();
      expect(h.supabase.createStaffIdentity).not.toHaveBeenCalled();
      expect(h.tx.$queryRaw.mock.calls.map((c) => (c[0] as unknown as string[]).join("?")).join("\n")).toContain("password_change_required=true");
    });
    it("never overwrites the password of an account that is active, has signed in, or is already restricted", async () => {
      await expect(harness({ target: { ...pending, status: "active" } }).service.recoverPending(schoolAdmin(), ORG, "t1")).rejects.toBeInstanceOf(ConflictException);
      const signedIn = harness({ target: pending, lastSignInAt: "2026-11-01T00:00:00Z" });
      await expect(signedIn.service.recoverPending(schoolAdmin(), ORG, "t1")).rejects.toBeInstanceOf(ConflictException);
      expect(signedIn.supabase.setStudentPassword).not.toHaveBeenCalled();
      const permanent = harness({ target: { ...pending, status: "active", password_change_required: false } });
      await expect(permanent.service.resetTemporary(schoolAdmin(), ORG, "t1")).rejects.toBeInstanceOf(ConflictException);
      expect(permanent.supabase.setStudentPassword).not.toHaveBeenCalled();
    });
    it("a School Admin cannot recover or reset a School Admin, nor an account of another school", async () => {
      const admin = { ...pending, role_code: "school_admin" };
      await expect(harness({ target: admin }).service.recoverPending(schoolAdmin(), ORG, "t1")).rejects.toBeInstanceOf(NotFoundException);
      await expect(harness({ target: pending }).service.recoverPending(schoolAdmin(OTHER), ORG, "t1")).rejects.toBeInstanceOf(NotFoundException);
      await expect(harness({}).service.recoverPending(schoolAdmin(), ORG, "missing")).rejects.toBeInstanceOf(NotFoundException);
    });
    it("re-issues credentials only while the first-login change is still pending, and rotates sessions", async () => {
      const h = harness({ target: { ...pending, status: "active", password_change_required: true } });
      const result = await h.service.resetTemporary(schoolAdmin(), ORG, "t1");
      expect(result.temporaryPassword).toBeTruthy();
      expect(h.tx.$queryRaw.mock.calls.map((c) => (c[0] as unknown as string[]).join("?")).join("\n")).toContain("password_changed_at=clock_timestamp()");
      expect(h.tx.$executeRaw.mock.calls.flat()).toContain("account.credentials_reset");
    });
  });

  describe("resend invitation", () => {
    const pending = { id: "t1", auth_user_id: "auth-t", email: "p@school.test", full_name: "Pending", status: "invited", password_change_required: false, role_code: "instructor" };
    it("re-sends the invitation of a pending account and audits it, without touching credentials", async () => {
      const h = harness({ target: pending });
      const result = await h.service.resendInvitation(schoolAdmin(), ORG, "t1");
      expect(h.supabase.resendInvite).toHaveBeenCalledWith("p@school.test", "Pending", "instructor");
      expect(result.accountState).toBe("invited");
      expect(h.supabase.setStudentPassword).not.toHaveBeenCalled();
    });
    it("refuses an account that is not pending, another school's account, and a school admin target for a school admin", async () => {
      await expect(harness({ target: { ...pending, status: "active" } }).service.resendInvitation(schoolAdmin(), ORG, "t1")).rejects.toBeInstanceOf(ConflictException);
      await expect(harness({ target: pending }).service.resendInvitation(schoolAdmin(OTHER), ORG, "t1")).rejects.toBeInstanceOf(NotFoundException);
      await expect(harness({ target: { ...pending, role_code: "school_admin" } }).service.resendInvitation(schoolAdmin(), ORG, "t1")).rejects.toBeInstanceOf(NotFoundException);
    });
    it("reports delivery failure without claiming success", async () => {
      const h = harness({ target: pending }); h.supabase.resendInvite.mockRejectedValueOnce(new Error("smtp down"));
      await expect(h.service.resendInvitation(schoolAdmin(), ORG, "t1")).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe("e-mailing the login details", () => {
    it("sends the credentials to the new account's own address and reports sent; the password is not logged", async () => {
      const h = harness({ mail: "sent" });
      const r = await h.service.create(schoolAdmin(), ORG, direct);
      expect(r.emailStatus).toBe("sent");
      const [message] = h.mail.send.mock.calls[0] as unknown as [{ to: string; text: string; subject: string }];
      expect(message.to).toBe("ada@school.test");
      expect(message.text).toContain(r.temporaryPassword!); expect(message.text).toContain("https://skynex.best/login");
      expect(JSON.stringify(h.logs)).not.toContain(r.temporaryPassword!);
    });
    it("a delivery failure never undoes the account: emailStatus failed and the administrator still receives the credentials once", async () => {
      const h = harness({ mail: "failed" });
      const r = await h.service.create(schoolAdmin(), ORG, direct);
      expect(r.emailStatus).toBe("failed"); expect(r.temporaryPassword).toBeTruthy();
      expect(h.supabase.deleteStudentIdentity).not.toHaveBeenCalled();
    });
    it("without mail configuration the account is created and the status says not_configured; sendEmail=false is skipped", async () => {
      expect((await harness({ mail: "off" }).service.create(schoolAdmin(), ORG, direct)).emailStatus).toBe("not_configured");
      const h = harness({ mail: "sent" });
      expect((await h.service.create(schoolAdmin(), ORG, { ...direct, sendEmail: false })).emailStatus).toBe("skipped");
      expect(h.mail.send).not.toHaveBeenCalled();
    });
    it("re-issued credentials (reset and recover) are e-mailed too, and an invitation never carries a password", async () => {
      const row = { id: "t1", auth_user_id: "auth-t", email: "p@school.test", full_name: "Pending", status: "active", password_change_required: true, role_code: "instructor" };
      const h = harness({ mail: "sent", target: row });
      expect((await h.service.resetTemporary(schoolAdmin(), ORG, "t1")).emailStatus).toBe("sent");
      const invited = await harness({ mail: "sent" }).service.create(schoolAdmin(), ORG, { ...direct, method: "invite" });
      expect(invited.temporaryPassword).toBeUndefined(); expect(invited.emailStatus).toBeUndefined();
    });
    it("the capability reports whether mail is configured", () => {
      expect(harness({ mail: "sent" }).service.capabilities().mailConfigured).toBe(true);
      expect(harness({ mail: "off" }).service.capabilities().mailConfigured).toBe(false);
    });
  });

  describe("persistence failure diagnostics and compensation", () => {
    const prismaError = () => new Prisma.PrismaClientKnownRequestError("Raw query failed. Code: `23505`. Message: `duplicate key value violates unique constraint \"users_auth_user_id_key\"` Key (auth_user_id)=(secret-looking-value) already exists", { code: "P2010", clientVersion: "test", meta: { code: "23505", message: "duplicate key value violates unique constraint \"users_auth_user_id_key\"" } });

    it("describePersistenceFailure keeps only the stage, Prisma code, SQLSTATE and constraint name (never values)", () => {
      const out = describePersistenceFailure(prismaError(), "users", "abc123");
      expect(out).toEqual({ correlationId: "abc123", stage: "users", reason: "PrismaClientKnownRequestError", prismaCode: "P2010", pgCode: "23505", constraint: "users_auth_user_id_key" });
      expect(JSON.stringify(out)).not.toMatch(/secret-looking-value|auth_user_id\)=/);
      expect(describePersistenceFailure(new Error("db down with ada@school.test"), "audit", "x")).toEqual({ correlationId: "x", stage: "audit", reason: "Error" });
    });

    it("a failed direct creation logs the sanitized diagnostics, returns a correlation id and removes the Auth identity and any unused application row", async () => {
      const h = harness({ failInsert: true, failError: prismaError() });
      const error = await h.service.create(schoolAdmin(), ORG, direct).then(() => null, (e: BadRequestException) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      const body = (error as BadRequestException).getResponse() as { message: string; correlationId: string };
      expect(body.message).toBe("The account could not be created. Nothing was saved.");
      expect(body.correlationId).toMatch(/^[0-9a-f]{12}$/);
      const entry = h.logs.find((l) => (l as { event?: string }).event === "staff_account_create_failed") as Record<string, unknown>;
      expect(entry).toMatchObject({ stage: "users", prismaCode: "P2010", pgCode: "23505", constraint: "users_auth_user_id_key", correlationId: body.correlationId });
      expect(h.supabase.deleteStudentIdentity).toHaveBeenCalledWith("auth-new");
      expect(h.writes.some((w) => w.includes("DELETE FROM public.users"))).toBe(true);
      expect(JSON.stringify(h.logs)).not.toMatch(/ada@school\.test|secret-looking-value/);
    });

    it("the user insert reclaims a row an Auth-side hook pre-created for the new identity, but only while it has no membership", async () => {
      const h = harness();
      await h.service.create(schoolAdmin(), ORG, direct);
      const sql = h.tx.$queryRaw.mock.calls.map((c) => (c[0] as unknown as string[]).join("?")).find((q) => q.includes("INSERT INTO public.users")) ?? "";
      expect(sql).toContain("ON CONFLICT (auth_user_id) DO UPDATE");
      expect(sql).toContain("WHERE NOT EXISTS (SELECT 1 FROM public.memberships");
    });

    it("a failed invitation never deletes a sign-in identity that already existed before the invitation", async () => {
      const h = harness({ failInsert: true, alreadyExisted: true });
      await expect(h.service.create(schoolAdmin(), ORG, { ...direct, method: "invite" })).rejects.toBeInstanceOf(BadRequestException);
      expect(h.supabase.deleteStudentIdentity).not.toHaveBeenCalled();
    });
  });
});
